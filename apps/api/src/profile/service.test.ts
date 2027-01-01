import type { Queryable } from "@kuutti/db";
import {
  CARD_FIELD_KEYS,
  GUILD_OPTIONS,
  HIDDEN_FIELD_KEYS,
  HOBBIES,
  PART_OF,
  PROFILE_FIELD_KEYS,
  PROFILE_FIELDS,
  type ProfileFieldKey,
  type ProfileFields,
  ProfileUpdate,
  SCHOOLS,
  UNIVERSITIES,
} from "@kuutti/schema";
import * as fc from "fast-check";
import type { QueryResultRow } from "pg";
import { describe, expect, it } from "vitest";
import { homeRules } from "../pond/index.ts";
import { signedInAccount, withMatchingConfig } from "../test/account.ts";
import { captureLogger, type TestContext, test } from "../test/harness.ts";
import { NEEDED, promptsOf } from "../test/people.ts";
import { buildCard, type CardDeps, fieldsOnCard, sharedAnswers } from "./card.ts";
import {
  contactDetailsInUpdate,
  exportProfile,
  readProfile,
  saveProfile,
  withdrawSpecialCategoryAnswers,
} from "./service.ts";

// The profile slice below its routes (#47, ADR-009, ADR-019): the card for a
// viewer who is not the owner, the document read back when the registry has
// moved on, the export, and the special-category answers on withdrawal.
// Real Postgres in the test's transaction; the readers the routes wire from
// other slices are handed in, or left out where a branch is about their absence.

const BLURHASH = "LEHV6nWB2yk8pyo0adR*.7kCMdnj";
const LONG_BIO = "A bio that is long enough to count as one, by the rule of the profile.";

async function depsOf(ctx: TestContext, extra: Partial<CardDeps> = {}) {
  const { logger, lines } = await captureLogger();
  const deps: CardDeps = { db: ctx.client, logger, now: () => new Date(), ...extra };
  return { deps, logs: lines };
}

const onboarded: CardDeps["readPreferences"] = async () => ({
  seeks: ["woman"],
  ageWindow: { min: 20, max: 40 },
});

/** A profile with the answers and the three prompts a card needs, unless the test says otherwise. */
async function profileRow(
  ctx: TestContext,
  accountId: string,
  row: { fields?: unknown; prompts?: unknown; bio?: string | null } = {},
) {
  await ctx.client.query(
    `INSERT INTO profile (account_id, display_name, bio, fields, prompts)
     VALUES ($1, 'Aino', $2, $3::jsonb, $4::jsonb)`,
    [
      accountId,
      row.bio === undefined ? LONG_BIO : row.bio,
      JSON.stringify(row.fields ?? NEEDED),
      JSON.stringify(row.prompts ?? promptsOf(3)),
    ],
  );
}

async function approvedPhotos(ctx: TestContext, accountId: string, n: number) {
  await ctx.client.query(
    `INSERT INTO photo (account_id, key, blurhash, width, height, state, position)
     SELECT $1::uuid, md5($1::text || g::text), $2, 800, 1067, 'approved', g FROM generate_series(0, $3::int - 1) g`,
    [accountId, BLURHASH, n],
  );
}

const shownRows = async (ctx: TestContext, viewer: string) =>
  Number(
    (await ctx.client.query("SELECT count(*) AS n FROM card_shown WHERE account_id = $1", [viewer]))
      .rows[0]?.n,
  );

describe("the card for a viewer who is not the owner", () => {
  test("a subject nobody has is a 404", async ({ ctx }) => {
    const { deps } = await depsOf(ctx, { readPreferences: onboarded });
    const viewer = await signedInAccount(ctx.client);
    await expect(
      buildCard(deps, {
        viewerAccountId: viewer.accountId,
        subjectAccountId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
      }),
    ).rejects.toMatchObject({ status: 404, code: "not_found" });
  });

  test("a subject with a profile and a photo but not complete is a 404 and records nothing", async ({
    ctx,
  }) => {
    // Onboarding is done and the profile written, but one approved photo is one short.
    const { deps } = await depsOf(ctx, { readPreferences: onboarded });
    const viewer = await signedInAccount(ctx.client);
    const subject = await signedInAccount(ctx.client);
    await profileRow(ctx, subject.accountId, { bio: "Hi." });
    await approvedPhotos(ctx, subject.accountId, 1);
    await expect(
      buildCard(deps, { viewerAccountId: viewer.accountId, subjectAccountId: subject.accountId }),
    ).rejects.toMatchObject({ status: 404 });
    expect(await shownRows(ctx, viewer.accountId)).toBe(0);
  });

  test("a subject without a bank-verified year and month has no card: null for the owner, 404 for anyone else", async ({
    ctx,
  }) => {
    const { deps } = await depsOf(ctx, { readPreferences: onboarded });
    const viewer = await signedInAccount(ctx.client);
    const subject = await signedInAccount(ctx.client);
    await profileRow(ctx, subject.accountId);
    await approvedPhotos(ctx, subject.accountId, 3);
    await ctx.client.query(
      "UPDATE account SET birth_year = NULL, birth_month = NULL WHERE id = $1",
      [subject.accountId],
    );
    const own = await buildCard(deps, {
      viewerAccountId: subject.accountId,
      subjectAccountId: subject.accountId,
    });
    expect(own).toEqual({ card: null, completeness: { complete: true, missing: [] } });
    await expect(
      buildCard(deps, { viewerAccountId: viewer.accountId, subjectAccountId: subject.accountId }),
    ).rejects.toMatchObject({ status: 404 });
    expect(await shownRows(ctx, viewer.accountId)).toBe(0);
  });

  test("a viewer with no profile of their own shares nothing with the subject", async ({ ctx }) => {
    await withMatchingConfig(ctx.client, { exposure_cards_per_day: 5 });
    const { deps } = await depsOf(ctx, { readPreferences: onboarded });
    const viewer = await signedInAccount(ctx.client);
    const subject = await signedInAccount(ctx.client);
    await profileRow(ctx, subject.accountId, { fields: { ...NEEDED, hobbies: ["yoga"] } });
    await approvedPhotos(ctx, subject.accountId, 2);
    const served = await buildCard(deps, {
      viewerAccountId: viewer.accountId,
      subjectAccountId: subject.accountId,
    });
    expect(served.card?.shared).toEqual({
      hobbies: [],
      languages: [],
      university: [],
      guild: [],
    });
    expect(served.card?.photos).toHaveLength(2);
    expect(await shownRows(ctx, viewer.accountId)).toBe(2);
  });

  test("the card carries the owner's caption of each photo (#296), null where there is none", async ({
    ctx,
  }) => {
    await withMatchingConfig(ctx.client, { exposure_cards_per_day: 5 });
    const { deps } = await depsOf(ctx, { readPreferences: onboarded });
    const viewer = await signedInAccount(ctx.client);
    const subject = await signedInAccount(ctx.client);
    await profileRow(ctx, subject.accountId, {});
    await approvedPhotos(ctx, subject.accountId, 2);
    await ctx.client.query(
      "UPDATE photo SET caption = 'summer_day' WHERE account_id = $1 AND position = 1",
      [subject.accountId],
    );
    const served = await buildCard(deps, {
      viewerAccountId: viewer.accountId,
      subjectAccountId: subject.accountId,
    });
    expect(served.card?.photos.map((p) => p.caption)).toEqual([null, "summer_day"]);
  });

  test("a photo its owner keeps back is on nobody's card, nor on the owner's preview of it", async ({
    ctx,
  }) => {
    await withMatchingConfig(ctx.client, { exposure_cards_per_day: 5 });
    const { deps } = await depsOf(ctx, { readPreferences: onboarded });
    const viewer = await signedInAccount(ctx.client);
    const subject = await signedInAccount(ctx.client);
    await profileRow(ctx, subject.accountId);
    await approvedPhotos(ctx, subject.accountId, 3);
    const hide = (position: number) =>
      ctx.client.query("UPDATE photo SET hidden = true WHERE account_id = $1 AND position = $2", [
        subject.accountId,
        position,
      ]);
    const ids = async () =>
      (
        await ctx.client.query<{ id: string }>(
          "SELECT id FROM photo WHERE account_id = $1 ORDER BY position",
          [subject.accountId],
        )
      ).rows.map((row) => row.id);
    const cardFor = (viewerAccountId: string) =>
      buildCard(deps, { viewerAccountId, subjectAccountId: subject.accountId });
    await hide(0);
    const [, second, third] = await ids();
    for (const who of [viewer.accountId, subject.accountId]) {
      expect((await cardFor(who)).card?.photos.map((photo) => photo.id)).toEqual([second, third]);
    }
    // One in sight is no card, however many are approved.
    await hide(1);
    expect((await cardFor(subject.accountId)).completeness.missing).toEqual(["photos"]);
    await expect(cardFor(viewer.accountId)).rejects.toMatchObject({ status: 404 });
  });

  test("without a preference reader nothing is complete: the owner's preview says what onboarding still owes", async ({
    ctx,
  }) => {
    const { deps } = await depsOf(ctx);
    const me = await signedInAccount(ctx.client);
    await profileRow(ctx, me.accountId);
    await approvedPhotos(ctx, me.accountId, 2);
    const preview = await buildCard(deps, {
      viewerAccountId: me.accountId,
      subjectAccountId: me.accountId,
    });
    expect(preview.card?.displayName).toBe("Aino");
    expect(preview.completeness).toEqual({ complete: false, missing: ["seeks", "age_window"] });
  });
});

describe("what a card says of a home (#514, ADR-061 §3, features/pond/home.feature)", () => {
  /** A complete person with this home, given through the route as a person gives it. */
  async function subjectAt(ctx: TestContext, body: Record<string, unknown>) {
    const subject = await signedInAccount(ctx.client);
    await profileRow(ctx, subject.accountId);
    await approvedPhotos(ctx, subject.accountId, 3);
    const res = await ctx.app.request("/account/home", {
      method: "PUT",
      headers: { ...subject.headers, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(200);
    return subject;
  }
  async function cardOf(ctx: TestContext, subjectId: string) {
    const { deps } = await depsOf(ctx, { readPreferences: onboarded });
    const viewer = await signedInAccount(ctx.client);
    const { card } = await buildCard(deps, {
      viewerAccountId: viewer.accountId,
      subjectAccountId: subjectId,
    });
    return card;
  }

  describe("A card says the town, or the area where the person asked for it, and nothing else of the home", () => {
    test.for([
      ["00530", false, "Helsinki", "Helsingfors", ["Kallio", "Berghäll"]],
      ["00530", true, "Kallio", "Berghäll", ["Helsinki", "Helsingfors"]],
      ["85100", false, "Raahe", "Brahestad", ["Kalajoki", "Kokkola"]],
      ["85100", true, "Kalajoki Keskus", "Kalajoki centrum", ["Raahe", "Kokkola"]],
      ["83960", false, "Joensuu", "Joensuu", ["Lieksa", "Koli"]],
    ] as const)(
      "%s, showing the area %s: %s, %s",
      async ([code, showArea, fi, sv, never], { ctx }) => {
        const subject = await subjectAt(ctx, { postalCode: code, showArea });
        const card = await cardOf(ctx, subject.accountId);
        expect(card?.place).toEqual({ fi, sv });
        const text = JSON.stringify(card);
        expect(text).not.toContain(`"${code}"`);
        expect(text).not.toMatch(/homePlace|home_place|homeShowsArea/);
        for (const name of never) expect(text).not.toContain(name);
      },
    );
  });

  test("Maarianhamina is a town at any size, so Åland is not sent across the sea", async ({
    ctx,
  }) => {
    expect((await homeRules(ctx.client)).townMin).toBe(20000);
    const subject = await subjectAt(ctx, { postalCode: "22150" });
    expect((await cardOf(ctx, subject.accountId))?.place).toEqual({
      fi: "Maarianhamina",
      sv: "Mariehamn",
    });
  });

  test("a card has no place without a home, nor for a key the list no longer knows", async ({
    ctx,
  }) => {
    const { deps } = await depsOf(ctx, { readPreferences: onboarded });
    const viewer = await signedInAccount(ctx.client);
    const subject = await signedInAccount(ctx.client);
    await profileRow(ctx, subject.accountId);
    await approvedPhotos(ctx, subject.accountId, 3);
    const read = () =>
      buildCard(deps, { viewerAccountId: viewer.accountId, subjectAccountId: subject.accountId });
    expect((await read()).card?.place).toBeNull();
    await ctx.client.query("UPDATE account SET home_place = '12345' WHERE id = $1", [
      subject.accountId,
    ]);
    expect((await read()).card?.place).toBeNull();
  });

  test("the owner's preview says the same name as anybody's card", async ({ ctx }) => {
    const subject = await subjectAt(ctx, { postalCode: "00530", showArea: true });
    const { deps } = await depsOf(ctx, { readPreferences: onboarded });
    const own = await buildCard(deps, {
      viewerAccountId: subject.accountId,
      subjectAccountId: subject.accountId,
    });
    expect(own.card?.place).toEqual({ fi: "Kallio", sv: "Berghäll" });
  });

  test("a home changes no line of the card's log", async ({ ctx }) => {
    const subject = await subjectAt(ctx, { postalCode: "00530", showArea: true });
    const { deps, logs } = await depsOf(ctx, { readPreferences: onboarded });
    const viewer = await signedInAccount(ctx.client);
    await buildCard(deps, {
      viewerAccountId: viewer.accountId,
      subjectAccountId: subject.accountId,
    });
    expect(logs().some((line) => line.msg === "card served")).toBe(true);
    expect(JSON.stringify(logs())).not.toMatch(/Kallio|Berghäll|"00530"/);
  });
});

describe("the card across a block (#84, ADR-030, features/safety/blocks.feature)", () => {
  test("Neither card is built for the other after a block, and nothing is recorded", async ({
    ctx,
  }) => {
    await withMatchingConfig(ctx.client, { exposure_cards_per_day: 5 });
    const { deps, logs } = await depsOf(ctx, { readPreferences: onboarded });
    const [a, b, c] = [
      await signedInAccount(ctx.client),
      await signedInAccount(ctx.client),
      await signedInAccount(ctx.client),
    ];
    for (const who of [a, b, c]) {
      await profileRow(ctx, who.accountId);
      await approvedPhotos(ctx, who.accountId, 2);
    }
    // A blocked B (as POST /blocks writes it).
    await ctx.client.query(
      `INSERT INTO block (blocker_identity_id, blocked_identity_id)
       SELECT x.identity_id, y.identity_id FROM account x, account y WHERE x.id = $1 AND y.id = $2`,
      [a.accountId, b.accountId],
    );
    const card = (viewer: string, subject: string) =>
      buildCard(deps, { viewerAccountId: viewer, subjectAccountId: subject });
    // Both ways, the answer for anybody outside the pool, and nothing written or counted.
    await expect(card(a.accountId, b.accountId)).rejects.toMatchObject({
      status: 404,
      code: "not_found",
    });
    await expect(card(b.accountId, a.accountId)).rejects.toMatchObject({
      status: 404,
      code: "not_found",
    });
    expect(await shownRows(ctx, a.accountId)).toBe(0);
    expect(await shownRows(ctx, b.accountId)).toBe(0);
    expect(logs().some((line) => line.msg === "card served")).toBe(false);
    // Decided before the budget: with none left a blocked card is still the 404, another card the 429.
    const spent = await signedInAccount(ctx.client);
    await profileRow(ctx, spent.accountId);
    await approvedPhotos(ctx, spent.accountId, 2);
    await card(b.accountId, spent.accountId);
    await withMatchingConfig(ctx.client, { exposure_cards_per_day: 1 });
    await expect(card(b.accountId, a.accountId)).rejects.toMatchObject({ status: 404 });
    await expect(card(b.accountId, c.accountId)).rejects.toMatchObject({ status: 429 });
    await withMatchingConfig(ctx.client, { exposure_cards_per_day: 5 });
    // Everybody else is shown as before, and each still previews their own card.
    expect((await card(a.accountId, c.accountId)).card?.accountId).toBe(c.accountId);
    expect((await card(c.accountId, b.accountId)).card?.accountId).toBe(b.accountId);
    expect((await card(b.accountId, b.accountId)).card?.accountId).toBe(b.accountId);
  });

  test("a block that lands after the card's first look is asked again where the card is recorded", async ({
    ctx,
  }) => {
    await withMatchingConfig(ctx.client, { exposure_cards_per_day: 5 });
    const { deps, logs } = await depsOf(ctx, { readPreferences: onboarded });
    const [a, b] = [await signedInAccount(ctx.client), await signedInAccount(ctx.client)];
    for (const who of [a, b]) {
      await profileRow(ctx, who.accountId);
      await approvedPhotos(ctx, who.accountId, 2);
    }
    // B blocks A while A's card of B is being built: after findCardSubject
    // looked, just before the shown record takes the viewer's lock.
    let ran = false;
    const db: Queryable = {
      async query<R extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]) {
        if (!ran && text.includes("pg_advisory_xact_lock")) {
          ran = true;
          await ctx.client.query(
            `INSERT INTO block (blocker_identity_id, blocked_identity_id)
             SELECT x.identity_id, y.identity_id FROM account x, account y WHERE x.id = $1 AND y.id = $2`,
            [b.accountId, a.accountId],
          );
        }
        return ctx.client.query<R>(text, values);
      },
    };
    await expect(
      buildCard({ ...deps, db }, { viewerAccountId: a.accountId, subjectAccountId: b.accountId }),
    ).rejects.toMatchObject({ status: 404, code: "not_found" });
    expect(ran).toBe(true);
    expect(await shownRows(ctx, a.accountId)).toBe(0);
    expect(logs().some((line) => line.msg === "card served" || line.msg === "card refused")).toBe(
      false,
    );
  });

  test("a block holds for a later account of either identity: no card either way", async ({
    ctx,
  }) => {
    await withMatchingConfig(ctx.client, { exposure_cards_per_day: 5 });
    const { deps } = await depsOf(ctx, { readPreferences: onboarded });
    const [a, b] = [await signedInAccount(ctx.client), await signedInAccount(ctx.client)];
    await ctx.client.query(
      `INSERT INTO block (blocker_identity_id, blocked_identity_id)
       SELECT x.identity_id, y.identity_id FROM account x, account y WHERE x.id = $1 AND y.id = $2`,
      [a.accountId, b.accountId],
    );
    // Each erased and back on the same identity (TD-7's cooldown passed), complete again.
    const later = async (accountId: string) => {
      await ctx.client.query(
        "UPDATE account SET state = 'deleted', deleted_at = now() WHERE id = $1",
        [accountId],
      );
      const { rows } = await ctx.client.query<{ id: string }>(
        `INSERT INTO account (identity_id, state, birth_year, birth_month)
         SELECT identity_id, 'active', 1990, 6 FROM account WHERE id = $1 RETURNING id`,
        [accountId],
      );
      const id = rows[0]?.id ?? "";
      await profileRow(ctx, id);
      await approvedPhotos(ctx, id, 2);
      return id;
    };
    for (const who of [a, b]) {
      await profileRow(ctx, who.accountId);
      await approvedPhotos(ctx, who.accountId, 2);
    }
    const bAgain = await later(b.accountId);
    const card = (viewer: string, subject: string) =>
      buildCard(deps, { viewerAccountId: viewer, subjectAccountId: subject });
    // The blocked person back: neither card is built for the other.
    await expect(card(bAgain, a.accountId)).rejects.toMatchObject({ status: 404 });
    await expect(card(a.accountId, bAgain)).rejects.toMatchObject({ status: 404 });
    // The blocker back as well: still neither.
    const aAgain = await later(a.accountId);
    await expect(card(aAgain, bAgain)).rejects.toMatchObject({ status: 404 });
    await expect(card(bAgain, aAgain)).rejects.toMatchObject({ status: 404 });
    for (const viewer of [a.accountId, aAgain, bAgain])
      expect(await shownRows(ctx, viewer)).toBe(0);
  });
});

describe("what both answered", () => {
  it("is nothing for the owner's own preview, and only what both answered otherwise, in the subject's order", () => {
    const none = { hobbies: [], languages: [], university: [], guild: [] };
    expect(sharedAnswers(null, { hobbies: ["yoga"], languages: ["fi"] })).toEqual(none);
    expect(
      sharedAnswers({ languages: ["en", "fi"] }, { hobbies: ["yoga"], languages: ["fi", "en"] }),
    ).toEqual({ ...none, languages: ["fi", "en"] });
    expect(sharedAnswers({ hobbies: ["yoga"] }, {})).toEqual(none);
  });

  it("marks a school and a guild both named, in the subject's order, and nothing for the owner's own preview (#677)", () => {
    const subject: ProfileFields = {
      university: ["aalto", "hanken"],
      guild: ["aalto_fyysikkokilta", "aalto_ky", "hanken_shs"],
    };
    expect(sharedAnswers(null, subject)).toEqual({
      hobbies: [],
      languages: [],
      university: [],
      guild: [],
    });
    expect(
      sharedAnswers(
        {
          university: ["hanken", "helsinki", "aalto"],
          guild: ["hanken_shs", "aalto_fyysikkokilta"],
        },
        subject,
      ),
    ).toEqual({
      hobbies: [],
      languages: [],
      university: ["aalto", "hanken"],
      guild: ["aalto_fyysikkokilta", "hanken_shs"],
    });
    // A school in common says nothing of the guilds, and a guild the viewer alone named is no mark.
    expect(
      sharedAnswers({ university: ["aalto"], guild: ["aalto_tietokilta"] }, subject),
    ).toMatchObject({ university: ["aalto"], guild: [] });
    expect(sharedAnswers({ university: ["aalto"] }, { guild: ["aalto_ky"] })).toMatchObject({
      university: [],
      guild: [],
    });
  });

  it("marks a school elsewhere in Finland both named, and never a school abroad: two of those need not be one school (#863)", () => {
    const both: ProfileFields = { university: ["abroad", "tuni", "aalto"] };
    expect(sharedAnswers(both, both).university).toEqual(["tuni", "aalto"]);
    expect(
      sharedAnswers({ university: ["abroad"] }, { university: ["abroad"] }).university,
    ).toEqual([]);
    expect(
      sharedAnswers({ university: ["tuni"] }, { university: ["utu", "tuni"] }).university,
    ).toEqual(["tuni"]);
  });

  it("marks a vocational school both named, and never another one: two of those need not be one school (#958)", () => {
    const both: ProfileFields = { university: ["voc_other", "voc_stadin_ao", "aalto"] };
    expect(sharedAnswers(both, both).university).toEqual(["voc_stadin_ao", "aalto"]);
    const other: ProfileFields = { university: ["voc_other"] };
    expect(sharedAnswers(other, other).university).toEqual([]);
  });

  it("marks a hobby of the list both chose, and never Something else, whatever the two typed (#958)", async () => {
    const hobbies = fc.record({
      hobbies: fc.shuffledSubarray([...HOBBIES], { minLength: 1 }),
      hobbyOther: fc.constantFrom("Keinukiikkuri", "Ratapölkyt"),
    });
    await fc.assert(
      fc.property(hobbies, hobbies, (viewer, subject) => {
        expect(sharedAnswers(viewer, subject).hobbies).toEqual(
          subject.hobbies.filter((hobby) => hobby !== "other" && viewer.hobbies.includes(hobby)),
        );
      }),
      { seed: 958, numRuns: 200 },
    );
  });

  it("never marks another guild as shared: two of those need not be one guild (#677)", () => {
    const both: ProfileFields = { university: ["aalto"], guild: ["aalto_other", "aalto_ky"] };
    expect(sharedAnswers(both, both)).toMatchObject({ university: ["aalto"], guild: ["aalto_ky"] });
    expect(
      sharedAnswers(
        { university: ["aalto"], guild: ["aalto_other"] },
        { university: ["aalto"], guild: ["aalto_other"] },
      ).guild,
    ).toEqual([]);
  });
});

describe("a school and a guild, over any answers (#677)", () => {
  // The school of a guild read off its id, not through the schema's own lookup, which the rule under test uses.
  const schoolOf = (guild: string) => UNIVERSITIES.find((school) => guild.startsWith(`${school}_`));
  const answers = (university: readonly string[], guild: readonly string[]) =>
    ({
      ...(university.length > 0 && { university }),
      ...(guild.length > 0 && { guild }),
    }) as ProfileFields;

  /** At most so many of a list, in any order; a list shorter than that gives what it has. */
  const some = (of: readonly string[], atMost: number) =>
    fc.shuffledSubarray([...of], { maxLength: Math.min(atMost, of.length) });

  it("takes an update whose guilds are all of schools it names, and refuses any other at the guild", async () => {
    const base = { displayName: "Aino", bio: null, prompts: [] };
    await fc.assert(
      fc.property(
        fc.shuffledSubarray([...UNIVERSITIES]).chain((schools) =>
          fc.record({
            schools: fc.constant(schools),
            own: some(
              GUILD_OPTIONS.filter((guild) => schools.some((school) => school === schoolOf(guild))),
              6,
            ),
            strays: some(
              GUILD_OPTIONS.filter(
                (guild) => !schools.some((school) => school === schoolOf(guild)),
              ),
              2,
            ),
            straysFirst: fc.boolean(),
          }),
        ),
        ({ schools, own, strays, straysFirst }) => {
          const guild = straysFirst ? [...strays, ...own] : [...own, ...strays];
          const parsed = ProfileUpdate.safeParse({ ...base, fields: answers(schools, guild) });
          expect(parsed.success).toBe(strays.length === 0);
          if (parsed.success) {
            expect(parsed.data.fields).toEqual(answers(schools, guild));
          } else {
            expect(parsed.error.issues.map((issue) => [issue.code, issue.path.join(".")])).toEqual([
              ["custom", "fields.guild"],
            ]);
          }
        },
      ),
      { seed: 677, numRuns: 300 },
    );
  });

  it("marks exactly the schools and the listed guilds both named, in the subject's order, and never another guild", async () => {
    const side = (schools: readonly string[], guilds: readonly string[]) =>
      fc
        .record({
          university: fc.shuffledSubarray([...schools]),
          guild: fc.shuffledSubarray([...guilds]),
        })
        .map(({ university, guild }) => answers(university, guild));
    await fc.assert(
      fc.property(
        // Both sides draw from one short pool: out of 196 guilds, two free draws would never meet.
        fc
          .record({
            // The two that name no one school always among them (#863, #958).
            schools: some(SCHOOLS, 4).map((drawn) => [
              ...new Set([...drawn, "abroad", "voc_other"]),
            ]),
            guilds: some(GUILD_OPTIONS, 8),
          })
          .chain(({ schools, guilds }) =>
            fc.record({ viewer: side(schools, guilds), subject: side(schools, guilds) }),
          ),
        ({ viewer, subject }) => {
          const shared = sharedAnswers(viewer, subject);
          expect(shared.university).toEqual(
            (subject.university ?? []).filter(
              (school) =>
                school !== "abroad" &&
                school !== "voc_other" &&
                viewer.university?.includes(school),
            ),
          );
          expect(shared.guild).toEqual(
            (subject.guild ?? []).filter(
              (guild) => !guild.endsWith("_other") && viewer.guild?.includes(guild),
            ),
          );
          expect(sharedAnswers(null, subject)).toMatchObject({ university: [], guild: [] });
        },
      ),
      { seed: 677, numRuns: 300 },
    );
  });
});

describe("what the card leaves out (#515)", () => {
  /** One answer on every field of the registry, whatever its kind. */
  const answers = Object.fromEntries(
    PROFILE_FIELD_KEYS.map((key) => {
      // A typed hobby goes with "Something else" (#958).
      if (key === "hobbies") return [key, ["other"]];
      const spec = PROFILE_FIELDS[key];
      if (spec.kind === "single") return [key, spec.options[0]];
      if (spec.kind === "multi") return [key, [spec.options[0]]];
      if (spec.kind === "number") return [key, spec.min];
      return [key, spec.kind === "text" ? "Architect" : false];
    }),
  ) as ProfileFields;

  it("keeps every other answer as it is and adds nothing, whatever is hidden", async () => {
    await fc.assert(
      fc.property(fc.subarray([...HIDDEN_FIELD_KEYS]), (hiddenFields) => {
        const onCard = fieldsOnCard({ fields: answers, hiddenFields });
        // The name of a school abroad and a typed hobby have no box of their own: each goes with its question's (#960, #958).
        const hides = (key: ProfileFieldKey) => hiddenFields.includes(PART_OF[key] ?? key);
        expect(Object.keys(onCard).sort()).toEqual(
          CARD_FIELD_KEYS.filter((key) => !hides(key)).sort(),
        );
        for (const [key, value] of Object.entries(onCard)) {
          expect(value).toEqual(answers[key as keyof ProfileFields]);
        }
      }),
      { seed: 515, numRuns: 200 },
    );
  });

  it("leaves the field of study out under the setting, whatever the set says", () => {
    const fields: ProfileFields = { field: ["tech"], hideFromField: true, intent: "casual" };
    expect(fieldsOnCard({ fields, hiddenFields: [] })).toEqual({ intent: "casual" });
    expect(fieldsOnCard({ fields, hiddenFields: ["field"] })).toEqual({ intent: "casual" });
    expect(fieldsOnCard({ fields: { ...fields, hideFromField: false }, hiddenFields: [] })).toEqual(
      { field: ["tech"], intent: "casual" },
    );
  });

  it("leaves out what says nothing, and a list that has nothing else, whatever is hidden (#958)", () => {
    const shown = (fields: ProfileFields) => fieldsOnCard({ fields, hiddenFields: [] });
    expect(shown({ hobbies: ["other", "yoga"] })).toEqual({ hobbies: ["yoga"] });
    expect(shown({ hobbies: ["other"] })).toEqual({});
    const typed: ProfileFields = { hobbies: ["other"], hobbyOther: "Keinukiikkuri" };
    expect(shown(typed)).toEqual(typed);
    expect(fieldsOnCard({ fields: typed, hiddenFields: ["hobbies"] })).toEqual({});
    // What adds no word to the gender itself (the maintainer, 01/01/2027).
    expect(shown({ identityLabel: ["other"] })).toEqual({});
    expect(shown({ identityLabel: ["non_binary"] })).toEqual({});
    expect(shown({ identityLabel: ["agender", "other"] })).toEqual({ identityLabel: ["agender"] });
  });

  it("says Prefer not to say as any other answer, until its box keeps it off (the maintainer, 01/01/2027)", () => {
    const fields: ProfileFields = { smoking: "prefer_not_to_say", hasKids: "prefer_not_to_say" };
    expect(fieldsOnCard({ fields, hiddenFields: [] })).toEqual(fields);
    expect(fieldsOnCard({ fields, hiddenFields: ["smoking"] })).toEqual({
      hasKids: "prefer_not_to_say",
    });
  });

  it("takes a hidden key with no answer behind it as nothing", () => {
    expect(fieldsOnCard({ fields: { intent: "casual" }, hiddenFields: ["smoking"] })).toEqual({
      intent: "casual",
    });
  });
});

describe("a stored document the registry has moved on from", () => {
  test("a value, a key and a prompt the registry no longer knows are dropped from the document and named in the log, never their values", async ({
    ctx,
  }) => {
    const { deps, logs } = await depsOf(ctx);
    const me = await signedInAccount(ctx.client);
    await profileRow(ctx, me.accountId, {
      fields: { smoking: "pipe-secretvalue", intent: "long_term", retiredField: "x-secretvalue" },
      prompts: [
        { key: "retired_prompt", answer: "an answer-secretvalue" },
        { key: "sunday", answer: "A long breakfast." },
      ],
    });
    const read = await readProfile(deps, me.accountId);
    expect(read.profile?.fields).toEqual({ intent: "long_term" });
    expect(read.profile?.prompts).toEqual([{ key: "sunday", answer: "A long breakfast." }]);
    const line = logs().find((l) => l.msg === "profile values dropped");
    expect(line).toMatchObject({ accountId: me.accountId });
    expect([...((line?.dropped as string[]) ?? [])].sort()).toEqual([
      "fields.retiredField",
      "fields.smoking",
      "prompts.0",
    ]);
    expect(JSON.stringify(logs())).not.toContain("secretvalue");
  });

  test("prompts stored as something other than a list read as none", async ({ ctx }) => {
    const { deps, logs } = await depsOf(ctx);
    const me = await signedInAccount(ctx.client);
    await profileRow(ctx, me.accountId, { prompts: { sunday: "A long breakfast." } });
    const read = await readProfile(deps, me.accountId);
    expect(read.profile?.prompts).toEqual([]);
    expect(logs().some((l) => l.msg === "profile values dropped")).toBe(false);
  });

  test("without a consent reader the document echoes no consent", async ({ ctx }) => {
    const { deps } = await depsOf(ctx);
    const me = await signedInAccount(ctx.client);
    await profileRow(ctx, me.accountId);
    expect((await readProfile(deps, me.accountId)).profile?.specialCategoryConsent).toBeNull();
  });
});

describe("saving without the routes' readers", () => {
  const update: ProfileUpdate = {
    displayName: "Aino",
    bio: LONG_BIO,
    fields: { intent: "long_term" },
    prompts: [],
  };

  test("an erased account is a 404 and gets no profile row", async ({ ctx }) => {
    const { deps } = await depsOf(ctx);
    const me = await signedInAccount(ctx.client);
    await ctx.client.query(
      "UPDATE account SET state = 'deleted', deleted_at = now() WHERE id = $1",
      [me.accountId],
    );
    await expect(saveProfile(deps, me.accountId, update)).rejects.toMatchObject({
      status: 404,
      code: "not_found",
    });
    const { rows } = await ctx.client.query("SELECT 1 FROM profile WHERE account_id = $1", [
      me.accountId,
    ]);
    expect(rows).toEqual([]);
  });

  test("an answer to a question the list no longer has holds nobody to three", async ({ ctx }) => {
    const { deps } = await depsOf(ctx);
    const me = await signedInAccount(ctx.client);
    const two = promptsOf(2);
    const one = promptsOf(1);
    await profileRow(ctx, me.accountId, {
      prompts: [...two, { key: "a_question_taken_out", answer: "Gone." }],
    });
    // Two answers count, so one of them may go; with three that count it could not.
    expect(
      (await saveProfile(deps, me.accountId, { ...update, prompts: one })).profile?.prompts,
    ).toHaveLength(1);
    await saveProfile(deps, me.accountId, { ...update, prompts: promptsOf(3) });
    await expect(
      saveProfile(deps, me.accountId, { ...update, prompts: promptsOf(2) }),
    ).rejects.toMatchObject({ status: 409, code: "prompts_too_few", detail: { least: 3 } });
  });

  test("with no consent reader a politics answer is refused, as no consent is on record", async ({
    ctx,
  }) => {
    const { deps } = await depsOf(ctx);
    const me = await signedInAccount(ctx.client);
    await expect(
      saveProfile(deps, me.accountId, { ...update, fields: { politics: ["none_of_them"] } }),
    ).rejects.toMatchObject({ status: 403, code: "consent_required" });
    const saved = await saveProfile(deps, me.accountId, update);
    expect(saved.profile).toMatchObject({ displayName: "Aino", specialCategoryConsent: null });
  });
});

describe("contact details in an update", () => {
  const base: ProfileUpdate = {
    displayName: "Aino",
    bio: null,
    fields: {},
    prompts: [],
  };

  it("names the first text that carries one: a text field of the registry, then the prompts by place", () => {
    expect(contactDetailsInUpdate(base)).toBeNull();
    expect(
      contactDetailsInUpdate({ ...base, fields: { occupationTitle: "aino@example.fi" } }),
    ).toEqual({ field: "fields.occupationTitle", kind: "email" });
    expect(
      contactDetailsInUpdate({
        ...base,
        fields: { hobbies: ["other"], hobbyOther: "040 1234567" },
      }),
    ).toEqual({ field: "fields.hobbyOther", kind: "phone" });
    expect(
      contactDetailsInUpdate({
        ...base,
        prompts: [
          { key: "sunday", answer: "A long breakfast." },
          { key: "hidden_talent", answer: "see www.example.fi" },
        ],
      }),
    ).toEqual({ field: "prompts.1.answer", kind: "url" });
  });
});

describe("the export of the profile", () => {
  test("nothing before the first save; the document with the consent it is handed after", async ({
    ctx,
  }) => {
    const me = await signedInAccount(ctx.client);
    expect(await exportProfile(ctx.client, me.accountId)).toBeNull();
    await profileRow(ctx, me.accountId);
    expect((await exportProfile(ctx.client, me.accountId))?.specialCategoryConsent).toBeNull();
    const given = new Date("2026-09-01T08:00:00Z");
    expect(
      (await exportProfile(ctx.client, me.accountId, { version: "v-test", givenAt: given }))
        ?.specialCategoryConsent,
    ).toEqual({ version: "v-test", at: "2026-09-01T08:00:00.000Z" });
  });
});

describe("withdrawing the special-category consent", () => {
  test("takes politics and religion out of the document, keeps the rest, and says so in the log", async ({
    ctx,
  }) => {
    const { deps, logs } = await depsOf(ctx);
    const me = await signedInAccount(ctx.client);
    const other = await signedInAccount(ctx.client);
    const fields = { politics: ["none_of_them"], religion: "lutheran", intent: "long_term" };
    await profileRow(ctx, me.accountId, { fields });
    await profileRow(ctx, other.accountId, { fields });
    await withdrawSpecialCategoryAnswers(deps, me.accountId);
    const stored = async (id: string) =>
      (await ctx.client.query("SELECT fields FROM profile WHERE account_id = $1", [id])).rows[0]
        ?.fields;
    expect(await stored(me.accountId)).toEqual({ intent: "long_term" });
    expect(await stored(other.accountId)).toEqual(fields);
    expect(logs().find((l) => l.msg === "special-category answers cleared")).toMatchObject({
      accountId: me.accountId,
    });
  });

  test("with no profile, or for an erased account, nothing changes and nothing is said", async ({
    ctx,
  }) => {
    const { deps, logs } = await depsOf(ctx);
    const none = await signedInAccount(ctx.client);
    await withdrawSpecialCategoryAnswers(deps, none.accountId);
    const erased = await signedInAccount(ctx.client);
    await profileRow(ctx, erased.accountId, { fields: { religion: "lutheran" } });
    await ctx.client.query(
      "UPDATE account SET state = 'deleted', deleted_at = now() WHERE id = $1",
      [erased.accountId],
    );
    await withdrawSpecialCategoryAnswers(deps, erased.accountId);
    expect(
      (
        await ctx.client.query("SELECT fields FROM profile WHERE account_id = $1", [
          erased.accountId,
        ])
      ).rows[0]?.fields,
    ).toEqual({ religion: "lutheran" });
    expect(logs().some((l) => l.msg === "special-category answers cleared")).toBe(false);
  });
});
