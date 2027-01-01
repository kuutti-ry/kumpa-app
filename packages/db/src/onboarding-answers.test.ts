import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AGE_MAX, AGE_MIN, dealBreakerOptions, HiddenField, ProfileFields } from "@kuutti/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "./migrate.ts";
import { createPool, type Pool } from "./pool.ts";
import { withTemporaryDatabase } from "./test/temporary-database.ts";

// Migration 0033 (#958, ADR-019 History 2027-01-01): one's gender in more detail
// as a list, vaping as other nicotine and no answer on smoking, the education off
// every card, and the whole age range for whoever had chosen none. Its statements
// are run here as the file has them, on a database the whole chain made.

const MIGRATIONS = resolve(import.meta.dirname, "..", "drizzle");
const STATEMENTS = readFileSync(resolve(MIGRATIONS, "0033_onboarding_answers.sql"), "utf8")
  .split("--> statement-breakpoint")
  .map((statement) => statement.trim());

const WHOLE_RANGE = { min: AGE_MIN, max: AGE_MAX };

type Filter = { field: string; value: unknown; mode?: string; silent?: boolean };
type Row = { fields?: unknown; hidden?: readonly string[]; filters?: readonly Filter[] };

describe("migration 0033: the answers of before the sheet (#958)", () => {
  let pool: Pool;
  let done: () => void = () => undefined;
  let closed: Promise<void> = Promise.resolve();
  const ids = new Map<string, string>();

  /** An account in `state`, and its profile where `row` has one. */
  const write = async (label: string, row: Row = {}, state = "active") => {
    const { rows } = await pool.query<{ id: string }>(
      `WITH i AS (INSERT INTO identity (hetu_hmac) VALUES ($1) RETURNING id)
       INSERT INTO account (identity_id, state) SELECT id, $2::account_state FROM i RETURNING id`,
      [label.padEnd(64, "0"), state],
    );
    const id = rows[0]?.id as string;
    ids.set(label, id);
    if (row.fields) {
      await pool.query(
        `INSERT INTO profile (account_id, display_name, fields, hidden_fields)
         VALUES ($1, 'Somebody', $2::jsonb, $3::text[])`,
        [id, JSON.stringify(row.fields), row.hidden ?? []],
      );
    }
    for (const { field, value, mode = "hard", silent = false } of row.filters ?? []) {
      await pool.query(
        `INSERT INTO preferences (account_id, field, value, mode, include_unknown)
         VALUES ($1, $2, $3::jsonb, $4, $5)`,
        [id, field, JSON.stringify(value), mode, silent],
      );
    }
  };
  const profileOf = async (label: string) =>
    (
      await pool.query<{ fields: unknown; hidden: string[] }>(
        "SELECT fields, hidden_fields AS hidden FROM profile WHERE account_id = $1",
        [ids.get(label)],
      )
    ).rows[0];
  const filterOf = async (label: string, field: string) =>
    (
      await pool.query<{ value: unknown; mode: string; silent: boolean }>(
        `SELECT value, mode, include_unknown AS silent FROM preferences
         WHERE account_id = $1 AND field = $2`,
        [ids.get(label), field],
      )
    ).rows;
  const everything = async () => [
    (await pool.query("SELECT * FROM profile ORDER BY account_id")).rows,
    (await pool.query("SELECT * FROM preferences ORDER BY account_id, field")).rows,
  ];
  const run = async () => {
    for (const statement of STATEMENTS) await pool.query(statement);
  };

  beforeAll(async () => {
    // The temporary database lives as long as this file: the callback waits for afterAll.
    await new Promise<void>((ready, failed) => {
      closed = withTemporaryDatabase(async (url) => {
        pool = createPool({ connectionString: url, max: 1 });
        try {
          await migrate(pool, MIGRATIONS);
          // The gender in more detail.
          await write("agender", { fields: { identityLabel: "agender", height: 170 } });
          await write("just non-binary", { fields: { identityLabel: "non_binary" } });
          await write("two-spirit", { fields: { identityLabel: "two_spirit", height: 170 } });
          await write("two-spirit alone", { fields: { identityLabel: "two_spirit" } });
          await write("no label", { fields: { height: 170 } });
          // Vaping, beside each answer there was on other nicotine.
          await write("vapes", { fields: { smoking: "vaping", height: 170 } });
          await write("vapes and uses snus", {
            fields: { smoking: "vaping", nicotine: ["snus", "pouches"] },
          });
          await write("vapes and said none", {
            fields: { smoking: "vaping", nicotine: ["none"] },
          });
          await write("vapes and hides it", {
            fields: { smoking: "vaping", nicotine: ["snus"] },
            hidden: ["smoking", "hobbies"],
          });
          await write("vapes and hides both", {
            fields: { smoking: "vaping" },
            hidden: ["nicotine", "smoking"],
          });
          await write("smokes", {
            fields: { smoking: "regularly", nicotine: ["none"] },
            hidden: ["smoking"],
          });
          // The filters on smoking, and the ages beside them.
          await write("accepts vaping alone", {
            filters: [
              { field: "smoking", value: ["vaping"], silent: true },
              { field: "age_window", value: { min: 30, max: 40 } },
            ],
          });
          await write("accepts vaping too", {
            filters: [{ field: "smoking", value: ["never", "vaping", "quitting"], silent: true }],
          });
          await write("accepts never", { filters: [{ field: "smoking", value: ["never"] }] });
          await write("no list", { filters: [{ field: "smoking", value: "vaping" }] });
          // The education on the card, from now a choice.
          await write("education hidden already", {
            fields: { education: "kandi" },
            hidden: ["education"],
          });
          await write("education", { fields: { education: "kandi" }, hidden: ["religion"] });
          // Accounts by their state.
          await write("registered", {}, "registered");
          await write("banned", {}, "banned");
          await write("erased", {}, "deleted");
          await run();
          ready();
          await new Promise<void>((release) => {
            done = release;
          });
        } catch (error) {
          failed(error);
        } finally {
          await pool.end();
        }
      });
    });
  }, 60_000);
  afterAll(async () => {
    done();
    await closed;
  });

  it.each([
    ["agender", { identityLabel: ["agender"], height: 170 }],
    ["just non-binary", { identityLabel: ["non_binary"] }],
    ["two-spirit", { height: 170 }],
    ["two-spirit alone", {}],
    ["no label", { height: 170 }],
  ])("has the one word as a list, and the word that left as no answer: %s", async (who, fields) => {
    expect((await profileOf(who))?.fields).toEqual(fields);
  });

  it.each([
    ["vapes", { nicotine: ["vaping"], height: 170 }],
    ["vapes and uses snus", { nicotine: ["vaping", "snus", "pouches"] }],
    ["vapes and said none", { nicotine: ["vaping"] }],
    ["vapes and hides it", { nicotine: ["vaping", "snus"] }],
    ["vapes and hides both", { nicotine: ["vaping"] }],
    ["smokes", { smoking: "regularly", nicotine: ["none"] }],
  ])(
    "has vaping among the other nicotine, and no answer on smoking for it: %s",
    async (who, fields) => {
      expect((await profileOf(who))?.fields).toEqual(fields);
    },
  );

  it.each([
    ["vapes", ["education"]],
    ["vapes and hides it", ["smoking", "hobbies", "nicotine", "education"]],
    ["vapes and hides both", ["nicotine", "smoking", "education"]],
    ["smokes", ["smoking", "education"]],
    ["education", ["religion", "education"]],
    ["education hidden already", ["education"]],
  ])("keeps what was off the card off it, the education for everybody: %s", async (who, hidden) => {
    expect((await profileOf(who))?.hidden).toEqual(hidden);
    expect(hidden.every((field) => HiddenField.safeParse(field).success)).toBe(true);
  });

  it("takes vaping out of a filter on smoking, whose switch stays, and the filter with its last answer", async () => {
    expect(await filterOf("accepts vaping alone", "smoking")).toEqual([]);
    const kept = ["never", "quitting"];
    expect(await filterOf("accepts vaping too", "smoking")).toEqual([
      { value: kept, mode: "hard", silent: true },
    ]);
    // Every accepted answer is one the registry has, so a reader drops none.
    expect(dealBreakerOptions("smoking")).toEqual(expect.arrayContaining(kept));
    expect(await filterOf("accepts never", "smoking")).toEqual([
      { value: ["never"], mode: "hard", silent: false },
    ]);
    expect(await filterOf("no list", "smoking")).toMatchObject([{ value: "vaping" }]);
    // Nobody is given a filter on vaping for it.
    const { rows } = await pool.query("SELECT 1 FROM preferences WHERE field = 'nicotine'");
    expect(rows).toEqual([]);
  });

  it("gives every live account without an age window the whole range, and leaves a chosen one", async () => {
    for (const who of ["agender", "accepts never", "registered", "banned"]) {
      expect(await filterOf(who, "age_window"), who).toEqual([
        { value: WHOLE_RANGE, mode: "hard", silent: false },
      ]);
    }
    expect(await filterOf("accepts vaping alone", "age_window")).toMatchObject([
      { value: { min: 30, max: 40 } },
    ]);
    expect(await filterOf("erased", "age_window")).toEqual([]);
  });

  it("leaves no answer the registry would refuse, and a second run changes nothing", async () => {
    for (const who of ids.keys()) {
      const profile = await profileOf(who);
      if (profile) expect(ProfileFields.safeParse(profile.fields).success, who).toBe(true);
    }
    const before = await everything();
    await run();
    expect(await everything()).toEqual(before);
  });
});
