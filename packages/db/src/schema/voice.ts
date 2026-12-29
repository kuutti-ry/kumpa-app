import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { account, identity } from "./identity.ts";

/** How far a voice answer is (ADR-086); only an approved one is heard by anybody but its owner. */
export const voiceState = pgEnum("voice_state", ["pending", "approved", "queued", "rejected"]);

/** Why a voice answer was not accepted: a moderator's choice, or the night's `not_reviewed`. The check rejects nothing. */
export const voiceRejectionReason = pgEnum("voice_rejection_reason", [
  "contact_details",
  "hateful",
  "sexual",
  "threatening",
  "someone_else",
  "nothing_heard",
  "other",
  "not_reviewed",
]);

/**
 * The voice answer (ADR-086): one question a person answered aloud, at most
 * one a person. The object behind it is the file the API wrote from what was
 * sent, `media/<key>/voice.wav`, addressed by its own SHA-256 as a photo's is
 * and removed when the last row goes. Another recording is another row, with an
 * id of its own, so a like or a report that named the one before names nothing
 * of the new one. What was said is written down nowhere: `doubts` are words of
 * a closed list, for the moderator who listens. The row goes at erasure.
 */
export const voiceAnswer = pgTable(
  "voice_answer",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => account.id),
    // A key of VOICE_QUESTION_KEYS (packages/schema); the words are the client's.
    question: text("question").notNull(),
    key: text("key").notNull(),
    durationMs: integer("duration_ms").notNull(),
    state: voiceState("state").notNull().default("pending"),
    // What the check was not sure of, keys of VoiceDoubt; empty until it ran and when it was sure.
    doubts: text("doubts").array().notNull().default(sql`'{}'::text[]`),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    // A person's decision: who (identity, never account) and when. The night's leaves decided_by null.
    decidedBy: uuid("decided_by").references(() => identity.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    rejectionReason: voiceRejectionReason("rejection_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("voice_answer_account_idx").on(table.accountId),
    index("voice_answer_key_idx").on(table.key),
    // The panel's queue and the night's sweeps: what waits, oldest first.
    index("voice_answer_waiting_idx")
      .on(table.state, table.createdAt)
      .where(sql`${table.state} IN ('pending', 'queued')`),
    check("voice_answer_duration_check", sql`${table.durationMs} BETWEEN 1000 AND 30000`),
    check(
      "voice_answer_reason_check",
      sql`(${table.state} = 'rejected') = (${table.rejectionReason} IS NOT NULL)`,
    ),
  ],
);

/**
 * One row per link issued to a voice answer (ADR-086), as `photo_access` is for
 * a photo: who may have heard it and when, so that a leak has a person behind
 * it. `voice_id` has no foreign key on purpose, since the log outlives the
 * recording. Kept a year, then the night deletes it.
 */
export const voiceAccess = pgTable(
  "voice_access",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => account.id),
    voiceId: uuid("voice_id").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("voice_access_account_at_idx").on(table.accountId, table.at),
    index("voice_access_at_idx").on(table.at),
  ],
);
