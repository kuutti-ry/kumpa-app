import { isDeepStrictEqual } from "node:util";
import { type Queryable, transaction } from "@kuutti/db";
import { CONSENT_VERSIONS } from "@kuutti/i18n";
import {
  contactDetailsIn,
  PROFILE_FIELD_KEYS,
  PROFILE_FIELDS,
  PROMPTS_FOR_COMPLETENESS,
  type ProfileDocument,
  type ProfileResponse,
  type ProfileUpdate,
  SPECIAL_CATEGORY_FIELDS,
} from "@kuutti/schema";
import { AppError, noLiveAccount } from "../lib/errors.ts";
import { listApprovedPhotos } from "../media/index.ts";
import { readHome } from "../pond/index.ts";
import {
  type CardDeps,
  completenessOf,
  noConsentYet,
  type SpecialCategoryConsent,
} from "./card.ts";
import * as repo from "./repo.ts";

/**
 * The consent_version of the special-category wording as built
 * (legal.special_category.* in messages.yaml, ADR-010 §4): a politics or
 * religion answer counts only with the consent of this version (ADR-019 §4).
 */
function specialCategoryVersion(): string {
  const version = CONSENT_VERSIONS.special_category;
  if (!version) {
    throw new Error("messages.yaml has no legal.special_category.* wording with a consent_version");
  }
  return version;
}
export const SPECIAL_CATEGORY_CONSENT_VERSION: string = specialCategoryVersion();

/**
 * Which fields of the update need the explicit consent, given a registry of
 * special-category fields and whether the current wording's consent is on
 * record (#47, ADR-009 §2, ADR-019 §4, #204): a value for one of them without
 * it is refused before anything is written, unless it is the stored one sent
 * back (#960). Whoever has not accepted a newer wording can then still change
 * the rest of the profile, and take one sensitive answer back while another
 * stands. Pure, so the gate is tested with any registry.
 */
export function consentMissingFor(
  fields: ProfileUpdate["fields"],
  consented: boolean,
  stored: ProfileUpdate["fields"] = {},
  specialFields: readonly string[] = SPECIAL_CATEGORY_FIELDS,
): string[] {
  if (consented) return [];
  const sent = fields as Record<string, unknown>;
  const kept = stored as Record<string, unknown>;
  return specialFields.filter(
    (key) => sent[key] !== undefined && !isDeepStrictEqual(sent[key], kept[key]),
  );
}

/** The first field whose text carries a way to reach the person, or null. */
export function contactDetailsInUpdate(
  update: ProfileUpdate,
): { field: string; kind: string } | null {
  const fields = update.fields as Record<string, unknown>;
  const texts: [string, string | null | undefined][] = [
    ["displayName", update.displayName],
    ["bio", update.bio],
    // Every text field of the registry, so a new one is under the rule by construction.
    ...PROFILE_FIELD_KEYS.filter((key) => PROFILE_FIELDS[key].kind === "text").map(
      (key): [string, string | undefined] => [
        `fields.${key}`,
        typeof fields[key] === "string" ? (fields[key] as string) : undefined,
      ],
    ),
    ...update.prompts.map((p, i): [string, string] => [`prompts.${i}.answer`, p.answer]),
  ];
  for (const [field, text] of texts) {
    if (!text) continue;
    const kind = contactDetailsIn(text);
    if (kind) return { field, kind };
  }
  return null;
}

/** The document the owner reads back: the row, and the consent as the consent rows hold it (ADR-019 §4). */
const toDocument = (
  { accountId: _accountId, dropped: _dropped, ...document }: repo.ProfileRow,
  consent: SpecialCategoryConsent,
): ProfileDocument => ({
  ...document,
  specialCategoryConsent: consent
    ? { version: consent.version, at: consent.givenAt.toISOString() }
    : null,
});

const readConsent = (deps: CardDeps, accountId: string): Promise<SpecialCategoryConsent> =>
  (deps.specialCategoryConsent ?? noConsentYet)(deps.db, accountId);

/** A stored value the registry no longer knows: the key goes to the log (never the value) so a backfill can follow. */
function noteDropped(deps: CardDeps, row: repo.ProfileRow | null): void {
  if (row && row.dropped.length > 0) {
    deps.logger.warn({ accountId: row.accountId, dropped: row.dropped }, "profile values dropped");
  }
}

export async function readProfile(deps: CardDeps, accountId: string): Promise<ProfileResponse> {
  const [row, consent, approved, home] = await Promise.all([
    repo.findProfile(deps.db, accountId),
    readConsent(deps, accountId),
    listApprovedPhotos(deps.db, accountId),
    readHome(deps, accountId),
  ]);
  noteDropped(deps, row);
  return {
    profile: row ? toDocument(row, consent) : null,
    completeness: await completenessOf(deps, accountId, row, approved.length),
    home,
  };
}

export async function saveProfile(
  deps: CardDeps,
  accountId: string,
  update: ProfileUpdate,
): Promise<ProfileResponse> {
  const contact = contactDetailsInUpdate(update);
  if (contact) {
    throw new AppError(
      400,
      "text_contact_details",
      "Contact details are not for the card",
      contact,
    );
  }
  // The consent is the identity slice's row, given at the seeks step and
  // withdrawn in Settings (ADR-019 §4, #204): a politics or religion answer
  // is refused without the current wording's; an older wording reads as none.
  // The read, the gate and the write share one transaction under the account
  // row's lock, the lock a withdrawal takes: a save either lands before the
  // withdrawal, whose clear then removes the answer, or waits, reads the
  // withdrawn row and is refused. Without the lock a save that read the
  // consent a moment before the withdrawal could leave an answer behind with
  // no consent on record (the security review of 10/10/2026).
  const { row, consent } = await transaction(deps.db, async (tx) => {
    const live = await tx.query(
      "SELECT id FROM account WHERE id = $1 AND state <> 'deleted' FOR UPDATE",
      [accountId],
    );
    // No row, no profile: the account was erased meanwhile (#51).
    if (live.rows.length === 0) throw noLiveAccount();
    const consent = await (deps.specialCategoryConsent ?? noConsentYet)(tx, accountId);
    const stored = await repo.findProfile(tx, accountId);
    const missing = consentMissingFor(update.fields, consent !== null, stored?.fields);
    if (missing.length > 0) {
      throw new AppError(403, "consent_required", "These fields need the explicit consent first", {
        fields: missing,
        currentVersion: SPECIAL_CATEGORY_CONSENT_VERSION,
      });
    }
    // Whoever has the three answers a profile needs keeps three (#891): fewer
    // would take them out of matching by a tap on Remove. Read under the same
    // lock, so a save that began before another gave the third answer is held
    // to it too.
    // A profile may be saved before it has a name (#922), and a name once
    // saved stays: without one a card is shown to nobody.
    if (stored !== null && stored.displayName.trim() !== "" && update.displayName === "") {
      throw new AppError(400, "validation_failed", "A name once saved stays");
    }
    if (
      stored !== null &&
      stored.prompts.length >= PROMPTS_FOR_COMPLETENESS &&
      update.prompts.length < PROMPTS_FOR_COMPLETENESS
    ) {
      throw new AppError(409, "prompts_too_few", "Three answered prompts stay", {
        least: PROMPTS_FOR_COMPLETENESS,
      });
    }
    const row = await repo.upsertProfile(tx, accountId, update, deps.now());
    if (!row) throw noLiveAccount();
    return { row, consent };
  });
  const approved = await listApprovedPhotos(deps.db, accountId);
  deps.logger.info({ accountId, prompts: update.prompts.length }, "profile saved");
  return {
    profile: toDocument(row, consent),
    completeness: await completenessOf(deps, accountId, row, approved.length),
    home: await readHome(deps, accountId),
  };
}

/** Erasure (#51): the profile row, inside the caller's transaction. */
export async function eraseProfileOfAccount(tx: Queryable, accountId: string): Promise<number> {
  return repo.deleteProfileOfAccount(tx, accountId);
}

/** The export (#51): the profile as written, or null. */
export async function exportProfile(
  db: Queryable,
  accountId: string,
  consent: SpecialCategoryConsent = null,
): Promise<ProfileDocument | null> {
  const row = await repo.findProfile(db, accountId);
  return row ? toDocument(row, consent) : null;
}

/** The identity slice calls this when the special-category consent is withdrawn (#146). */
export async function withdrawSpecialCategoryAnswers(
  deps: Pick<CardDeps, "db" | "logger" | "now">,
  accountId: string,
): Promise<void> {
  if (await repo.clearSpecialCategoryAnswers(deps.db, accountId, deps.now())) {
    deps.logger.info({ accountId }, "special-category answers cleared");
  }
}
