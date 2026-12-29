import type { Queryable } from "@kuutti/db";
import type {
  ExportedVoice,
  VoiceAnswer,
  VoiceQuestionKey,
  VoiceUrlResponse,
} from "@kuutti/schema";
import { AppError, noLiveAccount } from "../lib/errors.ts";
import type { Logger } from "../lib/logger.ts";
import type { MediaDeps } from "./photos.ts";
import { type MediaStore, voiceObjectKey, WAV } from "./store.ts";
import { URL_TTL_MS, type UrlSigner } from "./urls.ts";
import type { VoiceChecks } from "./voice-check.ts";
import { processVoice, VoiceFileError } from "./voice-file.ts";
import * as repo from "./voice-repo.ts";

// The voice answer (ADR-086): recorded once, replaced or removed by its owner,
// heard by others once it is approved, by a link asked for on a press.

export type VoiceServiceDeps = Pick<MediaDeps, "store" | "signer"> & {
  db: Queryable;
  logger: Logger;
  now: () => Date;
};

const noSuchVoice = () => new AppError(404, "not_found", "No such recording for this account");

export const toVoiceAnswer = ({
  key: _key,
  accountId: _account,
  decidedBy: _by,
  decidedAt: _at,
  ...voice
}: repo.VoiceRow): VoiceAnswer => voice;

export async function readVoice(db: Queryable, accountId: string): Promise<VoiceAnswer | null> {
  const row = await repo.findOwnVoice(db, accountId);
  return row && toVoiceAnswer(row);
}

/** The file goes once no row names it. Best effort: the night's sweep takes what this leaves (#636). */
async function dropFile(
  deps: { db: Queryable; store: MediaStore; logger: Logger },
  key: string,
): Promise<void> {
  try {
    if (!(await repo.voiceFileHeld(deps.db, key))) await deps.store.delete([voiceObjectKey(key)]);
  } catch (err) {
    deps.logger.error({ err, key }, "voice file cleanup failed");
  }
}

const REFUSALS = {
  unsupported: () => new AppError(415, "voice_unsupported", "Not a WAV of 16-bit mono at 16 kHz"),
  too_short: () => new AppError(422, "voice_too_short", "Shorter than a second"),
  too_long: () => new AppError(422, "voice_too_long", "Longer than thirty seconds"),
};

/**
 * One recording taken: made Kuutti's own file (rule 4), stored, put in the
 * place of the one before it, and handed to the check, which nobody waits for:
 * it takes as long as the recording. Until it says yes only the owner hears it.
 */
export async function saveVoice(
  deps: VoiceServiceDeps & { checks: VoiceChecks },
  input: { accountId: string; question: VoiceQuestionKey; bytes: Uint8Array },
): Promise<VoiceAnswer> {
  const file = (() => {
    try {
      return processVoice(input.bytes);
    } catch (error) {
      if (error instanceof VoiceFileError) throw REFUSALS[error.reason]();
      throw error;
    }
  })();
  let saved: Awaited<ReturnType<typeof repo.replaceVoice>> = null;
  try {
    // The file first and then the row that owns it, as a photo's.
    await deps.store.put(voiceObjectKey(file.key), file.bytes, WAV);
    saved = await repo.replaceVoice(deps.db, {
      accountId: input.accountId,
      question: input.question,
      key: file.key,
      durationMs: file.durationMs,
      at: deps.now(),
    });
  } finally {
    if (!saved) await dropFile(deps, file.key);
  }
  if (!saved) throw noLiveAccount();
  if (saved.replaced) await dropFile(deps, saved.replaced);
  deps.logger.info(
    { accountId: input.accountId, voiceId: saved.voice.id, durationMs: file.durationMs },
    "voice stored",
  );
  deps.checks.start(saved.voice);
  return toVoiceAnswer(saved.voice);
}

export async function removeVoice(deps: VoiceServiceDeps, accountId: string): Promise<void> {
  const key = await repo.deleteOwnVoice(deps.db, accountId);
  if (!key) throw noSuchVoice();
  await dropFile(deps, key);
  deps.logger.info({ accountId }, "voice removed");
}

/** A recording signed for fifteen minutes from `at`; what counts and logs it is the caller's. */
export async function signedVoiceUrl(
  signer: UrlSigner,
  key: string,
  at: Date,
): Promise<VoiceUrlResponse> {
  const expiresAt = new Date(at.getTime() + URL_TTL_MS);
  return {
    url: await signer.sign(voiceObjectKey(key), expiresAt),
    expiresAt: expiresAt.toISOString(),
  };
}

/**
 * A link to a recording the caller may hear, with its row in the log. Every
 * refusal is the one 404, whatever the reason, and one line that says a
 * recording was asked for that was not this account's to hear.
 */
export async function issueVoiceUrl(
  deps: VoiceServiceDeps,
  input: { accountId: string; voiceId: string },
): Promise<VoiceUrlResponse> {
  const refused = () => {
    deps.logger.warn({ ...input, reason: "not_audible" }, "voice refused");
    return noSuchVoice();
  };
  const row = await repo.findAudibleVoice(deps.db, input);
  if (!row) throw refused();
  const at = deps.now();
  // Signed before the row, which is written only for a link that exists; it leaves only with the row.
  const answer = await signedVoiceUrl(deps.signer, row.key, at);
  if (!(await repo.logVoiceAccess(deps.db, { ...input, at }))) throw refused();
  deps.logger.info({ ...input, at }, "voice url issued");
  return answer;
}

/** Erasure's half (TD-7): the recording and the person's own log, in its transaction; the file's key for after the commit. */
export async function eraseVoiceOfAccount(
  tx: Queryable,
  accountId: string,
): Promise<{ key: string | null; accessRows: number }> {
  const key = await repo.deleteOwnVoice(tx, accountId);
  return { key, accessRows: await repo.deleteVoiceAccessOfAccount(tx, accountId) };
}

/** After the erasure's commit: the file, unless somebody else's row names the same one. */
export async function deleteErasedVoice(
  deps: { db: Queryable; store: MediaStore; logger: Logger },
  key: string | null,
): Promise<void> {
  if (key) await dropFile(deps, key);
}

const EXPORT_LOG_LIMIT = 1000;

/** The recording for the export (ADR-007), its file as `voice/<id>.wav` when Kuutti still has it, the read in the log it returns. */
export async function exportVoice(
  deps: { db: Queryable; now: () => Date; store?: MediaStore },
  accountId: string,
): Promise<{
  voice: Omit<ExportedVoice, "questionInWords" | "stateInWords"> | null;
  file: { path: string; bytes: Uint8Array } | null;
  accessLog: Array<{ voiceId: string; at: string }>;
}> {
  const row = await repo.findOwnVoice(deps.db, accountId);
  const bytes = row && deps.store ? await deps.store.get(voiceObjectKey(row.key)) : null;
  const file = row && bytes ? { path: `voice/${row.id}.wav`, bytes } : null;
  if (row && file) {
    await repo.logVoiceAccess(deps.db, { accountId, voiceId: row.id, at: deps.now() });
  }
  return {
    voice: row && {
      ...toVoiceAnswer(row),
      decidedByStaff: row.decidedBy !== null,
      decidedAt: row.decidedAt?.toISOString() ?? null,
      file: file?.path ?? null,
    },
    file,
    accessLog: await repo.listVoiceAccessOfAccount(deps.db, accountId, EXPORT_LOG_LIMIT),
  };
}
