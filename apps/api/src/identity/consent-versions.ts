import type { Queryable } from "@kuutti/db";
import type { ConsentVersions } from "@kuutti/schema";
import { SPECIAL_CATEGORY_CONSENT_VERSION } from "../profile/index.ts";

/**
 * The version of each text in force (#46, #911, ADR-010 §26). The terms and
 * the privacy notice are the website's, and theirs are the last ones read
 * there (legal-versions.ts); the migration wrote the first two, so there is
 * always one. The sensitive answers' consent is worded in the app, and its
 * version is this build's.
 */
export async function versionsInForce(db: Queryable): Promise<ConsentVersions> {
  const { rows } = await db.query<{ kind: string; version: string }>(
    "SELECT DISTINCT ON (kind) kind, version FROM legal_text ORDER BY kind, seen_at DESC",
  );
  const of = (kind: "terms" | "privacy") => {
    const version = rows.find((row) => row.kind === kind)?.version;
    if (!version) throw new Error(`legal_text has no version of the ${kind}`);
    return version;
  };
  return {
    terms: of("terms"),
    privacy: of("privacy"),
    special_category: SPECIAL_CATEGORY_CONSENT_VERSION,
  };
}
