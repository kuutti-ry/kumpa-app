import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ProfileFields } from "@kuutti/schema";
import { describe, expect, it } from "vitest";
import { migrate } from "./migrate.ts";
import { createPool, type Pool } from "./pool.ts";
import { withTemporaryDatabase } from "./test/temporary-database.ts";

// Migrations 0034 to 0037 (ADR-019 History 2027-01-01, the maintainer's words of
// that day): "Another language" leaves the languages, and drinking, the views on
// drug use and exercise take the answers they have since. Each is run here as its
// file has it, over rows written the old way, on a database the whole chain made.

const MIGRATIONS = resolve(import.meta.dirname, "..", "drizzle");

/** What everybody here keeps off their card, whatever becomes of the answer. */
const HIDDEN = ["languages", "exercise"];

/** Somebody's fields before the migration and after it; without an after it leaves them alone. */
type Case = readonly [who: string, before: object, after?: object];

const MIGRATED: readonly { tag: string; says: string; cases: readonly Case[] }[] = [
  {
    tag: "0034_no_other_language",
    says: "takes Another language out, and the question with it where nothing else was answered",
    cases: [
      [
        "beside a named one",
        { languages: ["fi", "other"], height: 170 },
        { languages: ["fi"], height: 170 },
      ],
      ["between two", { languages: ["sv", "other", "fi"] }, { languages: ["sv", "fi"] }],
      ["alone", { languages: ["other"], height: 170 }, { height: 170 }],
      ["named ones only", { languages: ["fi", "fse"] }],
      ["an other of another question", { languages: ["fi"], pets: ["other"], religion: "other" }],
      ["no answer", { height: 170 }],
      ["an empty list", { languages: [] }],
      ["no list", { languages: "other" }],
    ],
  },
  {
    tag: "0035_measurable_drinking",
    says: "asks again whoever drank rarely, socially or often, and keeps never",
    cases: [
      ["rarely", { drinking: "rarely", height: 170 }, { height: 170 }],
      ["socially", { drinking: "socially" }, {}],
      ["often", { drinking: "often", smoking: "never" }, { smoking: "never" }],
      ["never", { drinking: "never", height: 170 }],
      ["already in the new words", { drinking: "weekly" }],
      ["no answer", { height: 170 }],
    ],
  },
  {
    tag: "0036_clearer_drug_views",
    says: "asks again whoever said not my thing or don't mind, and keeps fine with it",
    cases: [
      ["not my thing", { drugsAttitude: "not_my_thing", height: 170 }, { height: 170 }],
      ["don't mind", { drugsAttitude: "dont_mind" }, {}],
      ["fine with it", { drugsAttitude: "fine_with_it", height: 170 }],
      ["already in the new words", { drugsAttitude: "not_for_me" }],
      ["no answer", { height: 170 }],
    ],
  },
  {
    tag: "0037_measurable_exercise",
    says: "reads daily as four times a week or more, asks again whoever said sometimes or weekly, and keeps never",
    cases: [
      [
        "daily",
        { exercise: "daily", height: 170 },
        { exercise: "four_or_more_times_a_week", height: 170 },
      ],
      ["sometimes", { exercise: "sometimes", height: 170 }, { height: 170 }],
      ["weekly", { exercise: "weekly" }, {}],
      ["never", { exercise: "never", height: 170 }],
      // The same word is an answer on drinking, which is not this one's.
      ["drinks weekly", { drinking: "weekly", exercise: "once_a_week" }],
      ["no answer", { height: 170 }],
    ],
  },
];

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

/** Somebody with these answers, by the name the test reads them back under. */
async function write(pool: Pool, who: string, fields: object): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `WITH i AS (INSERT INTO identity (hetu_hmac) VALUES ($1) RETURNING id),
          a AS (INSERT INTO account (identity_id) SELECT id FROM i RETURNING id)
     INSERT INTO profile (account_id, display_name, fields, hidden_fields)
     SELECT id, $2, $3::jsonb, $4::text[] FROM a RETURNING account_id AS id`,
    [who.padEnd(64, "0"), who, JSON.stringify(fields), HIDDEN],
  );
  return rows[0]?.id as string;
}

/** Runs the migration's own file, and says how many rows it wrote. */
const run = async (pool: Pool, tag: string) =>
  (await pool.query(readFileSync(resolve(MIGRATIONS, `${tag}.sql`), "utf8"))).rowCount;

describe("the answers that one can count (the maintainer, 01/01/2027)", () => {
  it.each(MIGRATED.map((m) => [`${m.tag} ${m.says}`, m] as const))(
    "%s",
    async (_, { tag, cases }) => {
      await withMigrated(async (pool) => {
        for (const [who, before] of cases) await write(pool, who, before);
        const people = async () =>
          (
            await pool.query<{ who: string; fields: object; hidden: string[] }>(
              "SELECT display_name AS who, fields, hidden_fields AS hidden FROM profile",
            )
          ).rows;

        const moved = cases.filter(([, , after]) => after);
        expect(await run(pool, tag)).toBe(moved.length);

        const expected = cases.map(([who, before, after]) => ({
          who,
          fields: after ?? before,
          hidden: HIDDEN,
        }));
        const found = await people();
        expect(found).toHaveLength(expected.length);
        expect(found).toEqual(expect.arrayContaining(expected));
        // What it wrote, the registry of today reads.
        for (const [who, , after] of moved) {
          expect(ProfileFields.safeParse(after).data, who).toEqual(after);
        }
        // A second run finds nothing.
        expect(await run(pool, tag)).toBe(0);
      });
    },
  );

  it("0039_refusals_stay_hidden keeps off the card a refusal given while the app said that it isn't on one", async () => {
    await withMigrated(async (pool) => {
      const REFUSED = "prefer_not_to_say";
      const cases: readonly [who: string, fields: object, was: string[], is: string[]][] = [
        ["kids", { hasKids: REFUSED, smoking: "never" }, [], ["hasKids"]],
        ["smoking", { hasKids: "no", smoking: REFUSED }, ["religion"], ["religion", "smoking"]],
        ["both", { hasKids: REFUSED, smoking: REFUSED }, [], ["hasKids", "smoking"]],
        ["one hidden", { hasKids: REFUSED, smoking: REFUSED }, ["smoking"], ["smoking", "hasKids"]],
        ["both hidden", { hasKids: REFUSED, smoking: REFUSED }, ["smoking", "hasKids"], []],
        ["answered", { hasKids: "no", smoking: "regularly" }, ["nicotine"], []],
        ["nothing", {}, [], []],
      ];
      for (const [who, fields, was] of cases) {
        const id = await write(pool, who, fields);
        await pool.query("UPDATE profile SET hidden_fields = $2 WHERE account_id = $1", [id, was]);
      }

      await run(pool, "0039_refusals_stay_hidden");
      // A second run finds nothing.
      await run(pool, "0039_refusals_stay_hidden");

      const { rows } = await pool.query<{ who: string; fields: object; hidden: string[] }>(
        "SELECT display_name AS who, fields, hidden_fields AS hidden FROM profile",
      );
      expect(rows).toHaveLength(cases.length);
      for (const [who, fields, was, is] of cases) {
        expect(rows).toContainEqual({ who, fields, hidden: is.length > 0 ? is : was });
      }
    });
  });

  it("0040_ten_interests_at_most keeps the first ten of more, and Something else with its words among them", async () => {
    await withMigrated(async (pool) => {
      const LIST = ["hiking", "cycling", "running", "skiing", "gym", "yoga"].concat([
        "cooking",
        "baking",
        "reading",
        "sauna",
        "chess",
        "dogs",
      ]);
      const typed = { hobbyOther: "Curling", height: 170 };
      const cases: readonly [who: string, fields: object, is: object][] = [
        ["twelve", { hobbies: LIST }, { hobbies: LIST.slice(0, 10) }],
        ["eleven", { hobbies: LIST.slice(0, 11) }, { hobbies: LIST.slice(0, 10) }],
        [
          "the eleventh Something else",
          { hobbies: [...LIST.slice(0, 10), "other"], ...typed },
          { hobbies: [...LIST.slice(0, 9), "other"], ...typed },
        ],
        ["ten", { hobbies: LIST.slice(0, 10) }, { hobbies: LIST.slice(0, 10) }],
        ["one", { hobbies: ["other"], ...typed }, { hobbies: ["other"], ...typed }],
        ["none", { height: 170 }, { height: 170 }],
      ];
      for (const [who, fields] of cases) await write(pool, who, fields);

      await run(pool, "0040_ten_interests_at_most");
      // A second run finds nothing.
      await run(pool, "0040_ten_interests_at_most");

      const { rows } = await pool.query<{ who: string; fields: object }>(
        "SELECT display_name AS who, fields FROM profile",
      );
      expect(rows).toHaveLength(cases.length);
      for (const [who, , is] of cases) expect(rows).toContainEqual({ who, fields: is });
    });
  });

  it("0034_no_other_language leaves a stored filter on the languages as it is: its reader drops the answer that left (#616)", async () => {
    await withMigrated(async (pool) => {
      const filters = [["fi", "other"], ["other"], ["fi"]];
      for (const [n, accepts] of filters.entries()) {
        const id = await write(pool, `filter ${n}`, { languages: ["fi", "other"] });
        await pool.query(
          `INSERT INTO preferences (account_id, field, value, mode, include_unknown)
           VALUES ($1, 'languages', $2::jsonb, 'hard', true)`,
          [id, JSON.stringify(accepts)],
        );
      }
      expect(await run(pool, "0034_no_other_language")).toBe(filters.length);
      const { rows } = await pool.query<{ value: string[]; silent: boolean }>(
        `SELECT value, include_unknown AS silent FROM preferences JOIN profile USING (account_id)
         WHERE field = 'languages' ORDER BY display_name`,
      );
      expect(rows).toEqual(filters.map((value) => ({ value, silent: true })));
    });
  });
});
