import { index, pgEnum, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { account } from "./identity.ts";

/**
 * Proof of consent (#46, ADR-010, GDPR art. 7): one row per consent given,
 * naming the kind, the consent_version of the wording the person read and
 * the language it was shown in. The special-category consent is withdrawn
 * (withdrawn_at); terms and privacy end with the account. The rows are never
 * rewritten while the account lives and go with it at erasure (ADR-010 §14):
 * what they covered goes in the same transaction. The research kind went with
 * research itself (ADR-071).
 */
// special_category: the explicit consent of article 9 for whom one seeks, politics
// and religion, one wording (ADR-019 §4, #146).
export const consentKind = pgEnum("consent_kind", ["terms", "privacy", "special_category"]);

export const consent = pgTable(
  "consent",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => account.id),
    kind: consentKind("kind").notNull(),
    version: text("version").notNull(),
    localeShown: text("locale_shown").notNull(),
    givenAt: timestamp("given_at", { withTimezone: true }).notNull().defaultNow(),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
  },
  (table) => [index("consent_account_kind_idx").on(table.accountId, table.kind)],
);

/**
 * The versions of the terms and the privacy notice the API has read on the
 * website (#911, ADR-010 §26). The one seen last is in force: an agreement
 * records it, and one to any other asks again. Kept here, so that agreeing
 * and signing in never wait for the website. It names nobody, and its key is
 * the version itself, so that reading it again writes nothing.
 */
export const legalText = pgTable(
  "legal_text",
  {
    kind: consentKind("kind").notNull(),
    version: text("version").notNull(),
    seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.kind, table.version] })],
);
