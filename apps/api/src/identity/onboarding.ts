import { type Queryable, transaction } from "@kuutti/db";
import { CONSENT_TEXT_LOCALES } from "@kuutti/i18n";
import {
  ACTIVATION_STEPS,
  type CompletenessItem,
  type ConsentKind,
  type ConsentRecord,
  type ConsentRequest,
  type ConsentsResponse,
  type Gender,
  type HomeSummary,
  ONBOARDING_STEPS,
  type OnboardingStatus,
  type OnboardingStep,
  PHOTOS_FOR_COMPLETENESS,
  type PreferencesResponse,
  type WithdrawableConsentKind,
} from "@kuutti/schema";
import { AppError, noLiveAccount } from "../lib/errors.ts";
import type { Logger } from "../lib/logger.ts";
import { matchingConfigNumber } from "../lib/matching-config.ts";
import {
  CHANGE_CADENCE_KEY,
  deleteSeeksOfAccount,
  nextChangeFrom,
  readPreferences,
} from "../matching/index.ts";
import { listPhotos } from "../media/index.ts";
import {
  ageInYears,
  clearIdentityLabel,
  readProfile,
  withdrawSpecialCategoryAnswers,
} from "../profile/index.ts";
import {
  type CountingVersions,
  CURRENT_CONSENT_VERSIONS,
  versionsThatCount,
} from "./consent-versions.ts";
import * as repo from "./repo.ts";
import { visibleState } from "./standing.ts";

// Onboarding and consents (#46, #146, ADR-010). The binding texts live under
// legal.<kind>.* in messages.yaml with a consent_version; the build emits the
// current version per kind, and a consent counts for that version, or for a
// while for the one before it (consent-versions.ts). The status lists the
// steps in the order the app asks them;
// the account becomes active when the four answers matching cannot start
// without and the two consents are there: a rule computed from the rows on
// every status read, never a flag a route sets.

export type OnboardingDeps = { db: Queryable; logger: Logger; now: () => Date };

export type OnboardingAnswers = {
  gender: Gender | null;
  preferences: PreferencesResponse;
  /** A home the list knows: one that left it reads as none, which opens the step again (ADR-061 §2). */
  home: HomeSummary | null;
  terms: string | null;
  privacy: string | null;
  /** The special-category consent's version when it counts: the seek answer counts only with it (ADR-019 §4). */
  specialCategory: string | null;
  /** What the profile already has of the steps asked here (#146). */
  profile: Record<
    "name" | "height" | "education" | "languages" | "intent" | "photos" | "prompts",
    boolean
  >;
};

/** Pure: the steps still open, in the order the app asks them. */
export function missingSteps(input: OnboardingAnswers): OnboardingStep[] {
  const done: Record<OnboardingStep, boolean> = {
    ...input.profile,
    terms: input.terms !== null,
    privacy: input.privacy !== null,
    gender: input.gender !== null,
    seeks: input.preferences.seeks !== null && input.specialCategory !== null,
    age_window: input.preferences.ageWindow !== null,
    home: input.home !== null,
  };
  return ONBOARDING_STEPS.filter((step) => !done[step]);
}

/** Pure: what the account's state waits for, the activation steps among the missing (ADR-010 §6). */
export function activationWaitsFor(missing: readonly OnboardingStep[]): OnboardingStep[] {
  return missing.filter((step) => ACTIVATION_STEPS.includes(step));
}

const toRecord = (row: repo.ConsentRow): ConsentRecord => ({
  kind: row.kind as ConsentKind,
  version: row.version,
  locale: row.locale as ConsentRecord["locale"],
  givenAt: row.givenAt.toISOString(),
  withdrawnAt: row.withdrawnAt?.toISOString() ?? null,
});

/**
 * The active consent among `rows` for the first of `versions` that has one, or
 * null: any other version reads as none. The version decides, not the time: two
 * phones at once can leave the older version's row the later one (§25).
 */
function accepted(
  rows: repo.ConsentRow[],
  kind: ConsentKind,
  versions: readonly string[],
): repo.ConsentRow | null {
  const active = rows.filter((r) => r.kind === kind && r.withdrawnAt === null);
  for (const version of versions) {
    const row = active.find((r) => r.version === version);
    if (row) return row;
  }
  return null;
}

/**
 * The active consent for the sensitive answers in its current wording, as the
 * consent rows hold it, or null (ADR-019 §4, #204): what the profile slice asks
 * before it stores a politics or religion answer, and what the profile document
 * echoes. The terms and the privacy notice, whose version before may still
 * count, are `agreedToTexts`.
 */
export async function currentConsent(
  db: Queryable,
  accountId: string,
  kind: WithdrawableConsentKind,
): Promise<{ version: string; givenAt: Date } | null> {
  const row = accepted(await repo.listConsents(db, accountId), kind, [
    CURRENT_CONSENT_VERSIONS[kind],
  ]);
  return row ? { version: row.version, givenAt: row.givenAt } : null;
}

/** The versions of the terms and the privacy notice a person agreed to, each null unless it counts. */
const textsAgreed = (rows: repo.ConsentRow[], counting: CountingVersions) => ({
  terms: accepted(rows, "terms", counting.terms)?.version ?? null,
  privacy: accepted(rows, "privacy", counting.privacy)?.version ?? null,
});

/** Whether a person agreed to the terms and to the privacy notice, each in a version that counts at `at` (§25). */
export async function agreedToTexts(db: Queryable, accountId: string, at: Date): Promise<boolean> {
  // One after the other: inside a transaction `db` is one connection.
  const counting = await versionsThatCount(db, at);
  const { terms, privacy } = textsAgreed(await repo.activeConsents(db, accountId), counting);
  return terms !== null && privacy !== null;
}

export async function onboardingStatus(
  deps: OnboardingDeps,
  accountId: string,
): Promise<OnboardingStatus> {
  const account = await repo.findAccountById(deps.db, accountId);
  if (
    !account ||
    account.state === "deleted" ||
    account.birthYear === null ||
    account.birthMonth === null
  ) {
    throw noLiveAccount();
  }
  const now = deps.now();
  const [preferences, consents, profile, photos, cadence, counting] = await Promise.all([
    readPreferences(deps.db, accountId),
    // The active rows alone, however long the history (#65 review).
    repo.activeConsents(deps.db, accountId),
    readProfile({ ...deps, readPreferences }, accountId),
    listPhotos(deps.db, accountId),
    matchingConfigNumber(deps.db, CHANGE_CADENCE_KEY),
    versionsThatCount(deps.db, now),
  ]);
  const { home } = profile;
  const has = (item: CompletenessItem) => !profile.completeness.missing.includes(item);
  const { terms, privacy } = textsAgreed(consents, counting);
  const specialCategory =
    accepted(consents, "special_category", counting.special_category)?.version ?? null;
  const missing = missingSteps({
    gender: account.gender,
    preferences,
    home,
    terms,
    privacy,
    specialCategory,
    profile: {
      name: has("display_name"),
      height: has("height"),
      education: has("education"),
      languages: has("languages"),
      prompts: has("prompts"),
      intent: profile.profile?.fields.intent !== undefined,
      // Uploaded, not refused and not kept back: a photo still with the moderator counts here, on the card only once approved (ADR-006).
      photos:
        photos.filter((p) => p.state !== "rejected" && !p.hidden).length >= PHOTOS_FOR_COMPLETENESS,
    },
  });
  let state = account.state;
  if (activationWaitsFor(missing).length === 0 && state === "registered") {
    if (await repo.activateAccount(deps.db, accountId, deps.now())) {
      state = "active";
      deps.logger.info({ accountId }, "account activated");
    } else {
      // A parallel read won the update: answer with what is now stored.
      const stored = await repo.findAccountById(deps.db, accountId);
      if (stored && stored.state !== "deleted") state = stored.state;
    }
  }
  return {
    // A shadow ban reads as active here: the app routes by the state. A
    // moderator's is told by its notice and its mail, a rule's never (ADR-073).
    state: visibleState(state),
    age: ageInYears(account.birthYear, account.birthMonth, now),
    gender: account.gender,
    home,
    preferences,
    consents: {
      terms,
      privacy,
      specialCategory,
    },
    // The versions this person is held to (§25). An installed app saves what it
    // held before the bank only where these are the ones agreed to, and where a
    // text is still to be agreed to it compares its own with them, so the
    // newest are named then.
    currentVersions:
      terms !== null && privacy !== null
        ? { ...CURRENT_CONSENT_VERSIONS, terms, privacy }
        : CURRENT_CONSENT_VERSIONS,
    nextChange: {
      gender: nextChangeFrom(account.genderChangedAt, cadence, now)?.toISOString() ?? null,
    },
    missing,
    complete: missing.length === 0,
  };
}

export async function consentsOf(
  deps: OnboardingDeps,
  accountId: string,
): Promise<ConsentsResponse> {
  const rows = await repo.listConsents(deps.db, accountId, repo.CONSENTS_LISTED);
  return { consents: rows.map(toRecord), currentVersions: CURRENT_CONSENT_VERSIONS };
}

/**
 * The language the wording was actually shown in: a phone set to a language
 * the text does not exist in read the English fallback, and the row must say
 * so, never a language nobody wrote (#46 review).
 * shortcut: the current wording's languages stand for an earlier version's too
 * (§25); languages per version once a new one is written in one more of them.
 */
export function shownLocale(
  kind: ConsentKind,
  requested: ConsentRequest["locale"],
): ConsentRequest["locale"] {
  const available = CONSENT_TEXT_LOCALES[kind] ?? [];
  return available.includes(requested) ? requested : "en";
}

/**
 * A consent for a version that counts, recorded once; any other is refused,
 * said in words. Of two versions the newer stands: an app that carries the one
 * before, on a second phone, writes nothing over it (§25).
 */
export async function giveConsent(
  deps: OnboardingDeps,
  accountId: string,
  request: ConsentRequest,
): Promise<ConsentsResponse> {
  const at = deps.now();
  const counting = (await versionsThatCount(deps.db, at))[request.kind];
  const place = counting.indexOf(request.version);
  if (place === -1) {
    throw new AppError(409, "agreement_outdated", "The wording has a newer version", {
      kind: request.kind,
    });
  }
  const locale = shownLocale(request.kind, request.locale);
  const outcome = await repo.recordConsent(
    deps.db,
    accountId,
    {
      kind: request.kind,
      version: request.version,
      unlessHeld: counting.slice(0, place + 1),
      locale,
    },
    at,
  );
  if (outcome === "no_account") throw noLiveAccount();
  if (outcome === "too_many") {
    throw new AppError(429, "too_many_changes", "The consent changed too often today", {
      kind: request.kind,
    });
  }
  if (outcome === "recorded") {
    deps.logger.info(
      { accountId, kind: request.kind, version: request.version, locale },
      "consent given",
    );
  }
  return consentsOf(deps, accountId);
}

/**
 * The one consent a person withdraws; terms and privacy end with the
 * account. The special-category consent takes the article 9 answers with it
 * (ADR-019 §4): whom one seeks, so onboarding asks again, and the politics
 * and religion of the profile. The rows stay as the record of what was agreed
 * and when.
 */
export async function withdrawConsentOf(
  deps: OnboardingDeps,
  accountId: string,
  kind: WithdrawableConsentKind,
): Promise<ConsentsResponse> {
  const outcome = await transaction(deps.db, async (tx) => {
    const withdrawn = await repo.withdrawConsent(tx, accountId, kind, deps.now());
    if (!withdrawn.live) return withdrawn;
    if (withdrawn.withdrawn > 0) {
      // Only a consent that was there takes the answers with it: a request
      // without one changes nothing.
      await deleteSeeksOfAccount(tx, accountId);
      await withdrawSpecialCategoryAnswers(
        { db: tx, logger: deps.logger, now: deps.now },
        accountId,
      );
    }
    return withdrawn;
  });
  if (!outcome.live) throw noLiveAccount();
  if (outcome.withdrawn > 0) deps.logger.info({ accountId, kind }, "consent withdrawn");
  return consentsOf(deps, accountId);
}

export async function declareGender(
  deps: OnboardingDeps,
  accountId: string,
  gender: Gender,
): Promise<void> {
  const at = deps.now();
  const declared = await transaction(deps.db, async (tx) => {
    const before = await repo.lockGender(tx, accountId);
    if (before === undefined) return false;
    // A change from an earlier answer is possible once in the cadence (#147,
    // ADR-060 §9), said without a wall: the date, never a reason. A brake, not
    // a lock: reading a pool again after a change of one's own gender says who
    // seeks that gender, so the route needs a limit however it is reached,
    // until #502 looks at the class.
    const change = before.gender !== null && before.gender !== gender;
    if (change) {
      const cadence = await matchingConfigNumber(tx, CHANGE_CADENCE_KEY);
      const from = nextChangeFrom(before.changedAt, cadence, at);
      if (from) {
        throw new AppError(429, "change_too_soon", "The gender was changed recently", {
          from: from.toISOString(),
        });
      }
    }
    // In this transaction, so that no card says the new gender with the old
    // word (#552). No log line of its own: it would say what was left.
    // shortcut: a save from a second phone that read the profile before this
    // commit and lands after it brings the word back, since saveProfile does
    // not ask the gender; asking it there, under the same lock, would lift it.
    if (change && before.gender === "non_binary") await clearIdentityLabel(tx, accountId, at);
    return repo.setGender(tx, accountId, gender, change ? at : null);
  });
  if (!declared) throw noLiveAccount();
  // The value stays out of the log: self-declared, and nobody's business there.
  deps.logger.info({ accountId }, "gender declared");
}

/** The export (#51): every consent ever given, withdrawn ones included, none left out (ADR-010). */
export async function exportConsents(db: Queryable, accountId: string): Promise<ConsentRecord[]> {
  return (await repo.listConsents(db, accountId)).map(toRecord);
}
