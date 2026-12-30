import { type Queryable, transaction } from "@kuutti/db";
import type {
  AdminAccountVoice,
  CardVoice,
  ModeratorVoiceReason,
  VoiceAnswer,
  VoiceDoubt,
  VoiceId,
  VoiceQuestionKey,
  VoiceRejectionReason,
  VoiceReviewItem,
  VoiceState,
} from "@kuutti/schema";
import { advisoryLock, holdAccount } from "../lib/db.ts";
import {
  type Marks,
  marksOf,
  type Waiting,
  type WaitingRow,
  waitingColumns,
  waitingOf,
} from "../lib/waiting.ts";
import { ACCESS_RETENTION_DAYS } from "./repo.ts";

// The voice answer's SQL (ADR-086), as media/repo.ts keeps the photos': what a
// person reads or changes is scoped by their account in the statement (rule 6);
// staff's reads and the night's sweeps are named as such.

type Row = Record<string, unknown>;

export type VoiceRow = VoiceAnswer & {
  key: string;
  accountId: string;
  decidedBy: string | null;
  decidedAt: Date | null;
};

const voiceFrom = (r: Row): VoiceRow => ({
  id: r.id as VoiceId,
  accountId: r.account_id as string,
  question: r.question as VoiceQuestionKey,
  key: r.key as string,
  durationMs: r.duration_ms as number,
  state: r.state as VoiceState,
  rejectionReason: r.rejection_reason as VoiceRejectionReason | null,
  createdAt: (r.created_at as Date).toISOString(),
  decidedBy: r.decided_by as string | null,
  decidedAt: r.decided_at as Date | null,
});

const COLUMNS =
  "id, account_id, question, key, duration_ms, state, rejection_reason, created_at, decided_by, decided_at";

export async function findOwnVoice(db: Queryable, accountId: string): Promise<VoiceRow | null> {
  const { rows } = await db.query<Row>(
    `SELECT ${COLUMNS} FROM voice_answer WHERE account_id = $1`,
    [accountId],
  );
  return rows[0] ? voiceFrom(rows[0]) : null;
}

/** The recording a card of this person carries: the approved one, or none. */
export async function findCardVoice(db: Queryable, accountId: string): Promise<CardVoice | null> {
  const { rows } = await db.query<Row>(
    `SELECT ${COLUMNS} FROM voice_answer WHERE account_id = $1 AND state = 'approved'`,
    [accountId],
  );
  if (!rows[0]) return null;
  const { id, question, durationMs } = voiceFrom(rows[0]);
  return { id, question, durationMs };
}

/**
 * A recording in the place of the one before it, in one transaction: the
 * row that was there and the key of its file, or null for an account erased
 * meanwhile (#51). Two uploads of one person take turns, and the account's row
 * is held so that an erasure lands wholly before or after.
 */
export async function replaceVoice(
  db: Queryable,
  input: {
    accountId: string;
    question: VoiceQuestionKey;
    key: string;
    durationMs: number;
    at: Date;
  },
): Promise<{ voice: VoiceRow; replaced: string | null } | null> {
  return transaction(db, async (tx) => {
    await advisoryLock(tx, `voice_answer:${input.accountId}`);
    if (!(await holdAccount(tx, input.accountId))) return null;
    const replaced = await deleteOwnVoice(tx, input.accountId);
    const { rows } = await tx.query<Row>(
      `INSERT INTO voice_answer (account_id, question, key, duration_ms, created_at)
       VALUES ($1, $2, $3, $4, $5) RETURNING ${COLUMNS}`,
      [input.accountId, input.question, input.key, input.durationMs, input.at],
    );
    if (!rows[0]) throw new Error("voice_answer insert returned no row");
    return { voice: voiceFrom(rows[0]), replaced };
  });
}

/** The person's recording deleted; the key of its file, or null where there was none. Erasure's too. */
export async function deleteOwnVoice(db: Queryable, accountId: string): Promise<string | null> {
  const { rows } = await db.query<{ key: string }>(
    "DELETE FROM voice_answer WHERE account_id = $1 RETURNING key",
    [accountId],
  );
  return rows[0]?.key ?? null;
}

/**
 * The recording the caller may hear: their own in any state, or an approved
 * one of somebody whose card they were shown, while that person is active and
 * no block stands between the two: a photo's rule (`findVisiblePhoto`). The card
 * shown is asked for through its photos, since a card has two at least.
 */
export async function findAudibleVoice(
  db: Queryable,
  input: { accountId: string; voiceId: string },
): Promise<VoiceRow | null> {
  const { rows } = await db.query<Row>(
    `SELECT ${COLUMNS} FROM voice_answer v
     WHERE v.id = $2
       AND (v.account_id = $1
         OR (v.state = 'approved'
           AND EXISTS (SELECT 1 FROM card_shown c JOIN photo p ON p.id = c.photo_id
                       WHERE c.account_id = $1 AND p.account_id = v.account_id)
           AND EXISTS (SELECT 1 FROM account owner WHERE owner.id = v.account_id AND owner.state = 'active')
           AND NOT blocked_between($1, v.account_id)))`,
    [input.accountId, input.voiceId],
  );
  return rows[0] ? voiceFrom(rows[0]) : null;
}

/**
 * The link's row in the log, written only for a live account and with no block
 * between the two, asked in this statement so that a block or an erasure since
 * the look above still refuses the link; false when nothing was written.
 */
export async function logVoiceAccess(
  db: Queryable,
  input: { accountId: string; voiceId: string; at: Date },
): Promise<boolean> {
  const result = await db.query(
    `WITH live AS (SELECT 1 FROM account WHERE id = $1 AND state <> 'deleted' FOR SHARE)
     INSERT INTO voice_access (account_id, voice_id, at)
     SELECT $1, v.id, $3 FROM voice_answer v, live
      WHERE v.id = $2 AND (v.account_id = $1 OR NOT blocked_between($1, v.account_id))`,
    [input.accountId, input.voiceId, input.at],
  );
  return result.rowCount === 1;
}

/**
 * Whether this recording is that person's and was on a card the reporter was
 * shown, held until the report is written: a report's pointer (ADR-086 §6).
 */
export async function holdShownVoice(
  db: Queryable,
  input: { viewerAccountId: string; subjectAccountId: string; voiceId: string },
): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM voice_answer v
     WHERE v.id = $3 AND v.account_id = $2
       AND EXISTS (SELECT 1 FROM card_shown c JOIN photo p ON p.id = c.photo_id
                   WHERE c.account_id = $1 AND p.account_id = v.account_id)
     FOR KEY SHARE OF v`,
    [input.viewerAccountId, input.subjectAccountId, input.voiceId],
  );
  return rows.length > 0;
}

export type PendingVoice = Pick<VoiceRow, "id" | "accountId" | "key">;

/** The night's: every recording still pending from before `before`, oldest first. */
export async function listPendingVoices(db: Queryable, before: Date): Promise<PendingVoice[]> {
  const { rows } = await db.query<Row>(
    `SELECT ${COLUMNS} FROM voice_answer WHERE state = 'pending' AND created_at < $1
     ORDER BY created_at`,
    [before],
  );
  return rows.map(voiceFrom);
}

/** The check's outcome on a recording that still waits for it; null when it is gone. */
export async function recordVoiceCheck(
  db: Queryable,
  input: { id: string; doubts: readonly VoiceDoubt[]; at: Date },
): Promise<"approved" | "queued" | null> {
  const { rows } = await db.query<{ state: "approved" | "queued" }>(
    `UPDATE voice_answer
     SET state = CASE WHEN cardinality($2::text[]) = 0 THEN 'approved' ELSE 'queued' END::voice_state,
         doubts = $2, checked_at = $3
     WHERE id = $1 AND state = 'pending' RETURNING state`,
    [input.id, input.doubts, input.at],
  );
  return rows[0]?.state ?? null;
}

/** The night's limit on the queue: what waited since before `waitingSince` is rejected as not reviewed. */
export async function rejectQueuedVoicesSince(
  db: Queryable,
  input: { waitingSince: Date; at: Date },
): Promise<number> {
  const result = await db.query(
    `UPDATE voice_answer SET state = 'rejected', rejection_reason = 'not_reviewed', decided_at = $2
     WHERE state = 'queued' AND created_at < $1`,
    [input.waitingSince, input.at],
  );
  return result.rowCount ?? 0;
}

/** The panel's queue, oldest first, and how many wait beyond the page. */
export async function listVoiceQueue(
  db: Queryable,
  limit: number,
): Promise<{ items: VoiceReviewItem[]; total: number }> {
  const { rows } = await db.query<Row>(
    `SELECT ${COLUMNS}, doubts, count(*) OVER ()::int AS total FROM voice_answer
     WHERE state = 'queued' ORDER BY created_at, id LIMIT $1`,
    [limit],
  );
  return {
    items: rows.map((r) => {
      const { id, accountId, question, durationMs, createdAt } = voiceFrom(r);
      const doubts = r.doubts as VoiceDoubt[];
      return { voiceId: id, accountId, question, durationMs, createdAt, doubts };
    }),
    total: (rows[0]?.total as number | undefined) ?? 0,
  };
}

/** The front page's line: how many wait, and since when the oldest. */
export async function voiceQueueSummary(db: Queryable, marks: Marks): Promise<Waiting> {
  const { rows } = await db.query<WaitingRow>(
    `SELECT ${waitingColumns("created_at", "greatest(created_at, checked_at)", "$1", "$2", "$3", "$4")} FROM voice_answer WHERE state = 'queued'`,
    marksOf(marks),
  );
  return waitingOf(rows);
}

/** One recording as staff reads it, any account's. */
export async function findVoiceForStaff(db: Queryable, voiceId: string): Promise<VoiceRow | null> {
  const { rows } = await db.query<Row>(`SELECT ${COLUMNS} FROM voice_answer WHERE id = $1`, [
    voiceId,
  ]);
  return rows[0] ? voiceFrom(rows[0]) : null;
}

/** A person's recording on their page in the panel (#306), or null. */
export async function findAccountVoiceForStaff(
  db: Queryable,
  accountId: string,
): Promise<AdminAccountVoice | null> {
  const row = await findOwnVoice(db, accountId);
  if (!row) return null;
  const { id, question, durationMs, state, rejectionReason, createdAt } = row;
  return { id, question, durationMs, state, rejectionReason, createdAt };
}

/** A moderator's decision on the state it is for; null when the recording is in another by now, or gone. */
export async function decideVoice(
  db: Queryable,
  input: {
    voiceId: string;
    from: "queued" | "approved";
    decision: "approved" | "rejected";
    reason: ModeratorVoiceReason | null;
    decidedBy: string;
    at: Date;
  },
): Promise<VoiceRow | null> {
  const { rows } = await db.query<Row>(
    `UPDATE voice_answer
     SET state = $2, rejection_reason = $3, decided_by = $5, decided_at = $6
     WHERE id = $1 AND state = $4 RETURNING ${COLUMNS}`,
    [input.voiceId, input.decision, input.reason, input.from, input.decidedBy, input.at],
  );
  return rows[0] ? voiceFrom(rows[0]) : null;
}

/** Whether a row still names this file: the same recording sent by two people is one object. */
export async function voiceFileHeld(db: Queryable, key: string): Promise<boolean> {
  const { rows } = await db.query("SELECT 1 FROM voice_answer WHERE key = $1 LIMIT 1", [key]);
  return rows.length > 0;
}

/** Erasure's: the person's own rows of the log. */
export async function deleteVoiceAccessOfAccount(
  db: Queryable,
  accountId: string,
): Promise<number> {
  const result = await db.query("DELETE FROM voice_access WHERE account_id = $1", [accountId]);
  return result.rowCount ?? 0;
}

/** The export's: the links the person was given, newest first. */
export async function listVoiceAccessOfAccount(
  db: Queryable,
  accountId: string,
  limit: number,
): Promise<Array<{ voiceId: string; at: string }>> {
  const { rows } = await db.query<{ voice_id: string; at: Date }>(
    "SELECT voice_id, at FROM voice_access WHERE account_id = $1 ORDER BY at DESC LIMIT $2",
    [accountId, limit],
  );
  return rows.map((r) => ({ voiceId: r.voice_id, at: r.at.toISOString() }));
}

/** The night's prune: the log is kept as long as the photos' is, and for the same reason. */
export async function pruneVoiceAccess(db: Queryable, now: Date): Promise<number> {
  const before = new Date(now.getTime() - ACCESS_RETENTION_DAYS * 86_400_000);
  const result = await db.query("DELETE FROM voice_access WHERE at < $1", [before]);
  return result.rowCount ?? 0;
}
