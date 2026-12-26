import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { HiddenField, PROFILE_FIELDS, ProfileFields } from "@kuutti/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "./migrate.ts";
import { createPool, type Pool } from "./pool.ts";
import { withTemporaryDatabase } from "./test/temporary-database.ts";

// Migration 0020 (#863, ADR-019 History 2026-12-26): the answers stored under
// the lists of before move to the registry's new ones. Its statements are run
// here as the file has them, over rows written the old way, on a database the
// whole chain made.

const MIGRATIONS = resolve(import.meta.dirname, "..", "drizzle");
const STATEMENTS = readFileSync(resolve(MIGRATIONS, "0020_profile_answers_recast.sql"), "utf8")
  .split("--> statement-breakpoint")
  .map((statement) => statement.trim());

/** The lines of work the old list had, each with the field it becomes. */
const LINES: Readonly<Record<string, string>> = {
  tech: "tech",
  healthcare: "health",
  education: "education",
  business: "business",
  arts_culture: "arts",
  science: "science",
  trades_construction: "trades",
  service_hospitality: "service",
  public_sector: "public_sector",
  transport: "transport",
  agriculture: "agriculture",
  media: "media",
  law_finance: "law",
  sports: "sports",
  other: "other",
};

type Row = { fields: Record<string, unknown>; hidden: string[] };

describe("migration 0020: the stored answers move to the new lists (#863)", () => {
  let pool: Pool;
  let done: () => void = () => undefined;
  let closed: Promise<void> = Promise.resolve();
  const ids = new Map<string, string>();

  /** A profile written the old way; the label is how the test asks for it again. */
  const write = async (label: string, fields: unknown, hidden: readonly string[] = []) => {
    const { rows } = await pool.query<{ id: string }>(
      `WITH i AS (INSERT INTO identity (hetu_hmac) VALUES ($1) RETURNING id),
            a AS (INSERT INTO account (identity_id) SELECT id FROM i RETURNING id)
       INSERT INTO profile (account_id, display_name, fields, hidden_fields)
       SELECT id, 'Somebody', $2::jsonb, $3::text[] FROM a RETURNING account_id AS id`,
      [label.padEnd(64, "0"), JSON.stringify(fields), [...hidden]],
    );
    ids.set(label, rows[0]?.id as string);
  };
  const read = async (label: string): Promise<Row> => {
    const { rows } = await pool.query<Row>(
      "SELECT fields, hidden_fields AS hidden FROM profile WHERE account_id = $1",
      [ids.get(label)],
    );
    return rows[0] as Row;
  };
  const everything = async () =>
    (
      await pool.query(
        "SELECT account_id, fields, hidden_fields, updated_at FROM profile ORDER BY account_id",
      )
    ).rows;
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
          await write("amk", { education: "amk", drinking: "rarely", hobbies: ["sauna"] });
          await write("kandi", { education: "kandi" });
          await write("both", {
            field: ["education", "science"],
            occupation: ["education", "arts_culture"],
            occupationTitle: "Teacher",
          });
          await write("student", { occupation: ["student"], height: 170 });
          await write("farmer", {
            field: ["other"],
            occupation: ["agriculture", "entrepreneur"],
            hideFromField: true,
          });
          await write("statuses", {
            occupation: ["retired", "between_jobs", "student", "entrepreneur"],
          });
          await write("every line", { occupation: Object.keys(LINES) });
          await write("untouched", { field: ["tech"], smoking: "never" }, ["height"]);
          await write("nothing", {});
          await write("not a list", { occupation: "tech", field: ["tech"] });
          await write("field not a list", { field: "tech", occupation: ["media"] });
          await write("hid work", { occupation: ["tech"] }, ["occupation", "height"]);
          await write("hid both", { occupation: ["tech"] }, ["field", "occupation"]);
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

  it("has the four statements the file is read as", () => {
    expect(STATEMENTS).toHaveLength(4);
    for (const statement of STATEMENTS) expect(statement).toMatch(/UPDATE "profile"/);
  });

  it("moves an AMK degree to the bachelor's level and leaves every other answer", async () => {
    expect((await read("amk")).fields).toEqual({
      education: "kandi",
      drinking: "rarely",
      hobbies: ["sauna"],
    });
    expect((await read("kandi")).fields).toEqual({ education: "kandi" });
  });

  it("joins the lines of work to the fields of study, in the person's order and each once", async () => {
    expect((await read("both")).fields).toEqual({
      field: ["education", "science", "arts"],
      occupationTitle: "Teacher",
    });
    expect((await read("every line")).fields).toEqual({ field: Object.values(LINES) });
  });

  it("turns what one does now into the status, and gives nobody an answer they did not give", async () => {
    expect((await read("student")).fields).toEqual({ status: ["student"], height: 170 });
    expect((await read("farmer")).fields).toEqual({
      status: ["entrepreneur"],
      field: ["other", "agriculture"],
      hideFromField: true,
    });
    expect((await read("statuses")).fields).toEqual({
      status: ["retired", "between_jobs", "student", "entrepreneur"],
    });
    // A line of work alone says nothing of a status: nobody is made "at work".
    expect((await read("both")).fields).not.toHaveProperty("status");
  });

  it("leaves a profile without the old answers as it was", async () => {
    expect(await read("untouched")).toEqual({
      fields: { field: ["tech"], smoking: "never" },
      hidden: ["height"],
    });
    expect(await read("nothing")).toEqual({ fields: {}, hidden: [] });
  });

  it("drops an old answer that is no list, and reads a field that is none as no field", async () => {
    expect((await read("not a list")).fields).toEqual({ field: ["tech"] });
    expect((await read("field not a list")).fields).toEqual({ field: ["media"] });
  });

  it("keeps work that was kept off the card off it: both answers that took it in are hidden", async () => {
    expect((await read("hid work")).hidden).toEqual(["field", "height", "status"]);
    expect((await read("hid both")).hidden).toEqual(["field", "status"]);
  });

  it("leaves every profile readable by the registry of today", async () => {
    const lists = { field: PROFILE_FIELDS.field.options, status: PROFILE_FIELDS.status.options };
    for (const label of ids.keys()) {
      const { fields, hidden } = await read(label);
      expect(ProfileFields.safeParse(fields).success, label).toBe(true);
      for (const key of hidden) expect(HiddenField.safeParse(key).success, key).toBe(true);
      for (const key of ["field", "status"] as const) {
        const answer = (fields[key] ?? []) as string[];
        expect(new Set(answer).size, label).toBe(answer.length);
        for (const option of answer) expect(lists[key], `${label}: ${option}`).toContain(option);
      }
    }
  });

  it("changes nothing when it is run again", async () => {
    const before = await everything();
    await run();
    expect(await everything()).toEqual(before);
  });
});
