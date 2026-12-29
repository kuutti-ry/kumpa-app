import type { Queryable } from "@kuutti/db";
import { CONSENT_VERSIONS } from "@kuutti/i18n";
import {
  CONSENT_KINDS,
  type ConsentKind,
  type ConsentVersions,
  type WithdrawableConsentKind,
} from "@kuutti/schema";
import { matchingConfigNumber } from "../lib/matching-config.ts";

// Which versions of the legal texts count (#46, #911, ADR-010 §4, §25).

function currentVersions(): ConsentVersions {
  const out: Partial<Record<ConsentKind, string>> = {};
  for (const kind of CONSENT_KINDS) {
    const version = CONSENT_VERSIONS[kind];
    if (!version)
      throw new Error(`messages.yaml has no legal.${kind}.* wording with a consent_version`);
    out[kind] = version;
  }
  return out as ConsentVersions;
}

/** The consent_version of each wording as built: what a person who has agreed to nothing yet is asked for. */
export const CURRENT_CONSENT_VERSIONS: ConsentVersions = currentVersions();

/** How many days a version of the terms or the privacy notice counts after the next one's (ADR-010 §25). */
export const EARLIER_CONSENT_DAYS_KEY = "earlier_consent_days";

/** The texts nothing may start without. The sensitive answers' consent is explicit, and counts in its current wording alone. */
type TextKind = Exclude<ConsentKind, WithdrawableConsentKind>;

/** A version and the day the next one came, as the site's versions.json dates it (`dated`). */
type EarlierVersion = { version: string; replacedOn: string };

/**
 * The versions that go on counting for `earlier_consent_days` after they were
 * replaced, the newest first, so that nobody is asked for a text the app on
 * their phone cannot get yet (#911). A new version adds the one it replaces,
 * on the maintainer's word; one left out, as for a change that cannot wait,
 * stops counting with the deploy.
 */
export const EARLIER_CONSENT_VERSIONS: Readonly<Record<TextKind, readonly EarlierVersion[]>> = {
  terms: [{ version: "2026-11-1", replacedOn: "2026-12-29" }],
  privacy: [
    { version: "2026-12-2", replacedOn: "2026-12-29" },
    { version: "2026-12-1", replacedOn: "2026-12-28" },
  ],
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** The versions of each kind that count, the newest first. */
export type CountingVersions = Readonly<Record<ConsentKind, readonly string[]>>;

/** Pure: the current version of each kind, and the earlier ones whose days are not over. */
export function countingVersions(
  days: number,
  at: Date,
  earlier = EARLIER_CONSENT_VERSIONS,
  current = CURRENT_CONSENT_VERSIONS,
): CountingVersions {
  const text = (kind: TextKind) => [
    current[kind],
    ...earlier[kind]
      .filter(({ replacedOn }) => at.getTime() < Date.parse(replacedOn) + days * DAY_MS)
      .map(({ version }) => version),
  ];
  return {
    terms: text("terms"),
    privacy: text("privacy"),
    special_category: [current.special_category],
  };
}

export async function versionsThatCount(db: Queryable, at: Date): Promise<CountingVersions> {
  return countingVersions(await matchingConfigNumber(db, EARLIER_CONSENT_DAYS_KEY), at);
}
