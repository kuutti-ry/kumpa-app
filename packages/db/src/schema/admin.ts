import { sql } from "drizzle-orm";
import { check, date, index, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { identity } from "./identity.ts";

/**
 * Staff (#49, rules/admin.md): a role on an identity row, so the allowlist is
 * by hetu_hmac through the identity table and needs no second copy of it.
 * One role per person; the role is checked server-side on every admin route.
 * Rows are written by the maintainer (packages/db moderator CLI), never by a
 * route.
 */
export const moderatorRole = pgEnum("moderator_role", ["moderator", "admin"]);

export const moderatorRoles = pgTable("moderator_roles", {
  identityId: uuid("identity_id")
    .primaryKey()
    .references(() => identity.id),
  role: moderatorRole("role").notNull(),
  grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
  // Who granted it, as a name for the audit trail; not an identity reference.
  grantedBy: text("granted_by").notNull(),
});

/**
 * What staff call one of their own in the panel (#929, ADR-006 §5). A table of
 * its own and not a column of the role, so that no code of the API ever writes
 * `moderator_roles` (app.test.ts holds it). It hangs on the role, so a role
 * taken away takes it along; erasure takes it while the role stays.
 */
export const staffNickname = pgTable(
  "staff_nickname",
  {
    identityId: uuid("identity_id")
      .primaryKey()
      .references(() => moderatorRoles.identityId, { onDelete: "cascade" }),
    nickname: text("nickname").notNull(),
  },
  // STAFF_NICKNAME_MAX of packages/schema, which a test keeps equal.
  (table) => [
    check("staff_nickname_length_check", sql`length(${table.nickname}) BETWEEN 1 AND 40`),
  ],
);

/**
 * Where a member of staff gets the panel's mail (#929, ADR-089): the
 * morning's summary and a word of a new report. The address is given with the
 * role by the same command and goes with it, so this hangs on the role too;
 * erasure takes it while the role stays. The two marks are written before a
 * mail leaves, so two copies of the API never send one twice.
 */
export const staffMail = pgTable(
  "staff_mail",
  {
    identityId: uuid("identity_id")
      .primaryKey()
      .references(() => moderatorRoles.identityId, { onDelete: "cascade" }),
    address: text("address").notNull(),
    // When the address was given: a report from before it is the summary's to tell.
    givenAt: timestamp("given_at", { withTimezone: true }).notNull().defaultNow(),
    // The Finnish day of the last summary, also of one with nothing to say.
    summaryOn: date("summary_on", { mode: "string" }),
    // Up to when this person has been told of new reports.
    reportsToldAt: timestamp("reports_told_at", { withTimezone: true }),
  },
  // EMAIL_MAX of packages/schema, as account.email is held.
  (table) => [check("staff_mail_address_check", sql`length(${table.address}) BETWEEN 3 AND 254`)],
);

/**
 * A staff session (#49, rules/api.md Identity): a bank login by an identity
 * with a role, eight hours, no refresh token; the bearer token is kept as a
 * hash. Separate from the product's session table so that a product session
 * never opens an admin route and an admin token never answers as an account.
 */
export const adminSession = pgTable(
  "admin_session",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    identityId: uuid("identity_id")
      .notNull()
      .references(() => identity.id),
    role: moderatorRole("role").notNull(),
    accessHash: text("access_hash").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [index("admin_session_identity_idx").on(table.identityId)],
);
