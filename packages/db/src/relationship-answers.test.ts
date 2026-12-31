import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { dealBreakerOptions, PROFILE_FIELDS, ProfileFields } from "@kuutti/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "./migrate.ts";
import { createPool, type Pool } from "./pool.ts";
import { withTemporaryDatabase } from "./test/temporary-database.ts";

// Migration 0031 (#960, ADR-019 History 2026-12-31): the answer that left the
// relationship structure, taken out of the profiles, and out of the filters in
// favour of the two it stood for; the height, which nobody hides any more; and
// the pets' allergy, which is not asked. Its statements are run here as the
// file has them, on a database the whole chain made.

const MIGRATIONS = resolve(import.meta.dirname, "..", "drizzle");
const STATEMENTS = readFileSync(resolve(MIGRATIONS, "0031_relationship_answers.sql"), "utf8")
  .split("--> statement-breakpoint")
  .map((statement) => statement.trim());

/** What each of them hides after it, of the three they hid: the height is always on a card. */
const HIDDEN = ["monogamy", "smoking"];

type Filter = { field: string; value: unknown; mode?: string };

describe("migration 0031: the relationship answers of before (#960)", () => {
  let pool: Pool;
  let done: () => void = () => undefined;
  let closed: Promise<void> = Promise.resolve();
  const ids = new Map<string, string>();

  const write = async (label: string, fields: unknown, filters: readonly Filter[] = []) => {
    const { rows } = await pool.query<{ id: string }>(
      `WITH i AS (INSERT INTO identity (hetu_hmac) VALUES ($1) RETURNING id),
            a AS (INSERT INTO account (identity_id) SELECT id FROM i RETURNING id)
       INSERT INTO profile (account_id, display_name, fields, hidden_fields)
       SELECT id, 'Somebody', $2::jsonb, ARRAY['monogamy', 'height', 'smoking'] FROM a RETURNING account_id AS id`,
      [label.padEnd(64, "0"), JSON.stringify(fields)],
    );
    const id = rows[0]?.id as string;
    ids.set(label, id);
    for (const { field, value, mode = "hard" } of filters) {
      await pool.query(
        `INSERT INTO preferences (account_id, field, value, mode, include_unknown)
         VALUES ($1, $2, $3::jsonb, $4, true)`,
        [id, field, JSON.stringify(value), mode],
      );
    }
  };
  const fieldsOf = async (label: string) =>
    (
      await pool.query<{ fields: unknown; hidden: string[] }>(
        "SELECT fields, hidden_fields AS hidden FROM profile WHERE account_id = $1",
        [ids.get(label)],
      )
    ).rows[0];
  const filtersOf = async (label: string) =>
    (
      await pool.query<{ field: string; value: unknown }>(
        "SELECT field, value, include_unknown AS silent FROM preferences WHERE account_id = $1 ORDER BY field",
        [ids.get(label)],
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
          await write("answered", { monogamy: "non_monogamous", height: 170 }, [
            { field: "monogamy", value: ["non_monogamous"] },
            { field: "smoking", value: ["never"] },
          ]);
          await write("monogamous", { monogamy: "monogamous" }, [
            { field: "monogamy", value: ["monogamous"] },
          ]);
          await write("both", { smoking: "never" }, [
            { field: "monogamy", value: ["non_monogamous", "monogamous"] },
          ]);
          await write("new", { monogamy: "open" }, [
            { field: "monogamy", value: ["open", "non_monogamous", "figuring_out"] },
          ]);
          await write("silent", {}, [{ field: "monogamy", value: "non_monogamous" }]);
          await write("allergic", { pets: ["allergic"], height: 170 });
          await write("allergic with a dog", { pets: ["dog", "allergic"] });
          await write("allergic without pets", { pets: ["none", "allergic"] });
          await write("a cat and no pets", { pets: ["none", "cat", "other"] });
          await write("no pets", { pets: ["none"] });
          await write("pets", { pets: ["dog", "cat"] });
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

  it("asks whoever answered it again, and keeps every other answer and what they hid but the height", async () => {
    expect(await fieldsOf("answered")).toEqual({ fields: { height: 170 }, hidden: HIDDEN });
    expect(await fieldsOf("monogamous")).toEqual({
      fields: { monogamy: "monogamous" },
      hidden: HIDDEN,
    });
    expect(await fieldsOf("new")).toMatchObject({ fields: { monogamy: "open" } });
    expect(await fieldsOf("silent")).toMatchObject({ fields: {} });
  });

  it.each([
    ["answered", ["open", "polyamorous"]],
    ["monogamous", ["monogamous"]],
    ["both", ["monogamous", "open", "polyamorous"]],
    ["new", ["figuring_out", "open", "polyamorous"]],
  ])("has the filter of %s accept the two answers it stood for, each once", async (who, value) => {
    const filter = (await filtersOf(who)).find((row) => row.field === "monogamy");
    expect(filter).toEqual({ field: "monogamy", value, silent: true });
    // Every accepted answer is one the registry has, so a reader drops none.
    expect(value.every((option) => dealBreakerOptions("monogamy").includes(option))).toBe(true);
  });

  it("leaves another field's filter and a value that is no list alone", async () => {
    expect((await filtersOf("answered")).find((row) => row.field === "smoking")).toMatchObject({
      value: ["never"],
    });
    expect(await filtersOf("silent")).toMatchObject([{ value: "non_monogamous" }]);
  });

  it.each([
    ["allergic", { height: 170 }],
    ["allergic with a dog", { pets: ["dog"] }],
    ["allergic without pets", { pets: ["none"] }],
    ["a cat and no pets", { pets: ["cat", "other"] }],
    ["no pets", { pets: ["none"] }],
    ["pets", { pets: ["dog", "cat"] }],
  ])("keeps no allergy, and no pets by itself alone: %s", async (who, fields) => {
    expect((await fieldsOf(who))?.fields).toEqual(fields);
  });

  it("leaves no answer the registry would refuse, and a second run changes nothing", async () => {
    expect(PROFILE_FIELDS.monogamy.options).not.toContain("non_monogamous");
    for (const who of ids.keys()) {
      expect(ProfileFields.safeParse((await fieldsOf(who))?.fields).success, who).toBe(true);
    }
    const before = await everything();
    await run();
    expect(await everything()).toEqual(before);
  });
});
