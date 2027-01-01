import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DealBreakerField, ProfileFields } from "@kuutti/schema";
import { describe, expect, it } from "vitest";
import { migrate } from "./migrate.ts";
import { createPool, type Pool } from "./pool.ts";
import { withTemporaryDatabase } from "./test/temporary-database.ts";

// Migration 0041 (ADR-019 History 2027-01-01, the maintainer's word of that day):
// vaping is no deal-breaker. The filters on other nicotine go, and with them what a
// day's queue remembers of one relaxed. The file is run here as it is, over rows
// written as the API of before wrote them, on a database the whole chain made.

const MIGRATIONS = resolve(import.meta.dirname, "..", "drizzle");
const MIGRATION = readFileSync(resolve(MIGRATIONS, "0041_no_vaping_deal_breaker.sql"), "utf8");

async function withMigrated(fn: (pool: Pool) => Promise<void>): Promise<void> {
  await withTemporaryDatabase(async (url) => {
    const pool = createPool({ connectionString: url, max: 1 });
    try {
      await migrate(pool, MIGRATIONS);
      await fn(pool);
    } finally {
      await pool.end();
    }
  });
}

/** Somebody who says what other nicotine they use, and hides it. */
async function person(pool: Pool, who: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `WITH i AS (INSERT INTO identity (hetu_hmac) VALUES ($1) RETURNING id),
          a AS (INSERT INTO account (identity_id) SELECT id FROM i RETURNING id)
     INSERT INTO profile (account_id, display_name, fields, hidden_fields)
     SELECT id, $2, '{"nicotine": ["vaping", "snus"], "smoking": "never"}', '{nicotine}' FROM a
     RETURNING account_id AS id`,
    [who.padEnd(64, "0"), who],
  );
  return rows[0]?.id as string;
}

describe("migration 0041: vaping is no deal-breaker (the maintainer, 01/01/2027)", () => {
  it("deletes every filter on other nicotine, and keeps the others and everybody's answer", async () => {
    await withMigrated(async (pool) => {
      // Who holds one on other nicotine, of every shape a row can have, and what else they hold.
      const filters: readonly [who: string, field: string, value: unknown, silent: boolean][] = [
        ["as the app set it", "nicotine", ["not_vaping"], true],
        ["as the app set it", "smoking", ["never"], false],
        ["as the app set it", "age_window", { min: 25, max: 40 }, false],
        ["without the unanswered", "nicotine", ["not_vaping"], false],
        ["an answer of the question", "nicotine", ["none", "snus"], true],
        ["nothing accepted", "nicotine", [], true],
        ["no list", "nicotine", "not_vaping", true],
        ["another field's", "languages", ["fi"], true],
      ];
      const ids = new Map<string, string>();
      for (const [who, field, value, silent] of filters) {
        const id = ids.get(who) ?? (await person(pool, who));
        ids.set(who, id);
        await pool.query(
          `INSERT INTO preferences (account_id, field, value, mode, include_unknown)
           VALUES ($1, $2, $3::jsonb, 'hard', $4)`,
          [id, field, JSON.stringify(value), silent],
        );
      }
      const profiles = async () =>
        (await pool.query("SELECT * FROM profile ORDER BY account_id")).rows;
      const before = await profiles();

      // A second run finds nothing.
      for (let run = 0; run < 2; run++) {
        await pool.query(MIGRATION);
        const { rows } = await pool.query(
          `SELECT display_name AS who, field, value, include_unknown AS silent
             FROM preferences JOIN profile USING (account_id) ORDER BY who DESC, field`,
        );
        expect(rows).toEqual([
          {
            who: "as the app set it",
            field: "age_window",
            value: { min: 25, max: 40 },
            silent: false,
          },
          { who: "as the app set it", field: "smoking", value: ["never"], silent: false },
          { who: "another field's", field: "languages", value: ["fi"], silent: true },
        ]);
        expect(await profiles()).toEqual(before);
      }
      expect(ProfileFields.parse(before[0]?.fields).nicotine).toEqual(["vaping", "snus"]);
    });
  });

  it("takes it out of every day's queue, whose cards stay and name only what they still needed", async () => {
    await withMigrated(async (pool) => {
      const owner = await person(pool, "owner");
      const day = async (on: string, relaxed: readonly string[]) => {
        const { rows } = await pool.query<{ id: string }>(
          "INSERT INTO queue_day (account_id, day) VALUES ($1, $2) RETURNING id",
          [owner, on],
        );
        for (const [n, field] of relaxed.entries()) {
          await pool.query(
            "INSERT INTO queue_relaxation (queue_day_id, field, kind) VALUES ($1, $2, $3)",
            [rows[0]?.id, field, n % 2 === 0 ? "aside" : "unanswered"],
          );
        }
        return rows[0]?.id as string;
      };
      const today = await day("2027-01-01", ["nicotine", "smoking", "hasKids"]);
      await day("2026-12-31", ["nicotine"]);
      await day("2026-12-30", []);

      type Card = {
        reason: string;
        field: string | null;
        needs: string[];
        decision: string | null;
      };
      const relaxed = (needs: string[], decision: string | null = null): Card => ({
        reason: "relaxed",
        field: needs[0] ?? null,
        needs,
        decision,
      });
      const plain = (reason: string, decision: string | null = null): Card => ({
        reason,
        field: null,
        needs: [],
        decision,
      });
      const cards: readonly [who: string, before: Card, after: Card][] = [
        ["undecided", relaxed(["nicotine"]), plain("matches_filters")],
        ["liked", relaxed(["nicotine"], "like"), plain("matches_filters", "like")],
        ["first of two", relaxed(["nicotine", "smoking"], "like"), relaxed(["smoking"], "like")],
        ["second of two", relaxed(["smoking", "nicotine"]), relaxed(["smoking"])],
        [
          "first of three",
          relaxed(["nicotine", "hasKids", "smoking"], "pass"),
          relaxed(["hasKids", "smoking"], "pass"),
        ],
        ["another's", relaxed(["smoking"]), relaxed(["smoking"])],
        ["in the pool", plain("matches_filters"), plain("matches_filters")],
        ["seen before", plain("seen_before", "skip"), plain("seen_before", "skip")],
        // No API wrote one so, and the table would take it: the like's own reason stands.
        ["a like's", { ...plain("liked_you"), needs: ["nicotine"] }, plain("liked_you")],
      ];
      for (const [n, [who, card]] of cards.entries()) {
        await pool.query(
          `INSERT INTO queue_entry
             (queue_day_id, position, candidate_id, reason, relaxed_field, relaxed_with, decision, decided_at)
           VALUES ($1, $2, $3, $4::queue_reason, $5, $6::text[], $7::queue_decision,
                   CASE WHEN $7 IS NULL THEN NULL ELSE '2027-01-01T12:00:00Z'::timestamptz END)`,
          [
            today,
            n + 1,
            await person(pool, who),
            card.reason,
            card.field,
            card.needs,
            card.decision,
          ],
        );
      }

      // A second run finds nothing.
      for (let run = 0; run < 2; run++) {
        await pool.query(MIGRATION);
        const entries = await pool.query(
          `SELECT position, reason, relaxed_field AS field, relaxed_with AS needs, decision
             FROM queue_entry ORDER BY position`,
        );
        expect(entries.rows).toEqual(
          cards.map(([, , after], n) => ({ position: n + 1, ...after })),
        );
        const relaxations = await pool.query<{ day: string; field: string; kind: string }>(
          `SELECT day::text, field, kind FROM queue_relaxation
             JOIN queue_day ON queue_day.id = queue_day_id ORDER BY field`,
        );
        expect(relaxations.rows).toEqual([
          { day: "2027-01-01", field: "hasKids", kind: "aside" },
          { day: "2027-01-01", field: "smoking", kind: "unanswered" },
        ]);
        // Each is a field the contract knows, so that no read of a queue or an export fails on one.
        for (const { field } of [...entries.rows, ...relaxations.rows]) {
          if (field !== null) expect(DealBreakerField.options).toContain(field);
        }
        expect((await pool.query("SELECT 1 FROM queue_day")).rowCount).toBe(3);
      }
    });
  });
});
