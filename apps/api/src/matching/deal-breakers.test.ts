import { DealBreakerField, DealBreakersResponse, type ProfileUpdate } from "@kuutti/schema";
import { describe, expect } from "vitest";
import {
  consentedAccount,
  type SignedIn,
  signedInAccount,
  withMatchingConfig,
} from "../test/account.ts";
import { exportOf } from "../test/export.ts";
import { jsonHeaders, type TestContext, test } from "../test/harness.ts";
import { dealBreakersFrom } from "./deal-breakers.ts";

// features/matching/preferences.feature (#149): the deal-breakers under the
// disclose-to-filter rule. Hard rows beside the two of onboarding; #87 applies
// them. The one on distance has no field and waits for nobody (#514, ADR-061 §7).

type App = TestContext["app"];
type Headers = Record<string, string>;
const PATH = "/preferences/deal-breakers";

const putDealBreakers = (app: App, headers: Headers, body: unknown) =>
  app.request(PATH, { method: "PUT", headers: jsonHeaders(headers), body: JSON.stringify(body) });

const readDealBreakers = async (app: App, headers: Headers) => {
  const response = await app.request(PATH, { headers });
  expect(response.status).toBe(200);
  return DealBreakersResponse.parse(await response.json());
};

/** The person's own answers, saved as the whole document the profile route takes. */
const answer = (app: App, headers: Headers, fields: ProfileUpdate["fields"]) =>
  app.request("/profile", {
    method: "PUT",
    headers: jsonHeaders(headers),
    body: JSON.stringify({
      displayName: "Aino",
      bio: null,
      fields,
      prompts: [],
    } satisfies ProfileUpdate),
  });

const storedRows = async (ctx: TestContext, accountId: string) =>
  (
    await ctx.client.query<{ field: string; mode: string }>(
      "SELECT field, mode FROM preferences WHERE account_id = $1 ORDER BY field",
      [accountId],
    )
  ).rows;
/** Without onboarding's two rows, of which the ages stand on every account (#958). */
const dealBreakerRows = async (ctx: TestContext, accountId: string) =>
  (await storedRows(ctx, accountId)).filter(
    ({ field }) => DealBreakerField.safeParse(field).success,
  );

const smoking = { field: "smoking", accept: ["never"], includeUnknown: false };
const kids = { field: "hasKids", accept: ["no"], includeUnknown: true };
const taller = { field: "height", accept: ["taller"], includeUnknown: true };
const nearby = { field: "distance", accept: ["nearby"], includeUnknown: true };
const religion = { field: "religion", accept: ["atheist", "agnostic"], includeUnknown: true };
const parties = { field: "politics", accept: ["vihr", "vas"], includeUnknown: true };
const drugs = { field: "drugsAttitude", accept: ["not_ok", "not_for_me"], includeUnknown: true };

/** Where each band of the distance ends, as the first version of matching_config has it (#960). */
const distanceKm = { nearby: 5, close: 15, around: 50 };

describe("A deal-breaker the rule refuses is not stored", () => {
  test.for([
    [
      "one more deal-breaker than the config allows",
      [smoking, taller, { field: "monogamy", accept: ["monogamous"], includeUnknown: false }],
      400,
    ],
    [
      "a deal-breaker on a field outside the whitelist",
      [{ field: "intent", accept: ["long_term"], includeUnknown: false }],
      400,
    ],
    [
      "a deal-breaker on a field it has not answered",
      [{ field: "wantsKids", accept: ["want"], includeUnknown: false }],
      409,
    ],
    [
      "a deal-breaker on a field it preferred not to say",
      [{ field: "hasKids", accept: ["no"], includeUnknown: true }],
      409,
    ],
    [
      "a deal-breaker accepting an answer the field has not",
      [{ ...smoking, accept: ["cigars"] }],
      400,
    ],
    [
      // Two who chose Another language may speak none in common (#616).
      "a deal-breaker on languages accepting another language",
      [{ field: "languages", accept: ["fi", "other"], includeUnknown: false }],
      400,
    ],
    [
      "a deal-breaker on smoking accepting prefer not to say",
      [{ ...smoking, accept: ["never", "prefer_not_to_say"] }],
      400,
    ],
    [
      // Nobody is left out for what they vape or chew (the maintainer, 01/01/2027).
      "a deal-breaker on other nicotine",
      [{ field: "nicotine", accept: ["none"], includeUnknown: true }],
      400,
    ],
    [
      "a deal-breaker on the words for one's gender",
      [{ field: "identityLabel", accept: ["agender"], includeUnknown: true }],
      400,
    ],
    ["the same field twice", [smoking, { ...smoking, accept: ["quitting"] }], 400],
    [
      "a deal-breaker on height accepting no relation of height",
      [{ ...taller, accept: ["180"] }],
      400,
    ],
    [
      "a deal-breaker on height accepting two relations",
      [{ ...taller, accept: ["taller", "shorter"] }],
      400,
    ],
    ["a deal-breaker on distance accepting no band", [{ ...nearby, accept: [] }], 400],
    ["a deal-breaker on distance accepting far", [{ ...nearby, accept: ["far"] }], 400],
    ["a deal-breaker on distance past what the config allows", [smoking, taller, nearby], 400],
  ] as const)("%s", async ([, dealBreakers, status], { ctx }) => {
    await withMatchingConfig(ctx.client, { deal_breakers_max: 2 });
    const a = await signedInAccount(ctx.client);
    // Wanting kids is left open, and "Prefer not to say" on having them unlocks no more than that.
    const own = await answer(ctx.app, a.headers, {
      smoking: "never",
      nicotine: ["snus"],
      identityLabel: ["agender"],
      hasKids: "prefer_not_to_say",
      monogamy: "monogamous",
      height: 170,
    });
    expect(own.status).toBe(200);
    const response = await putDealBreakers(ctx.app, a.headers, { dealBreakers });
    expect(response.status).toBe(status);
    if (status === 409) {
      expect(await response.json()).toMatchObject({ error: { code: "filter_unanswered" } });
      // The field reaches the log, never a value (the envelope carries no detail).
      expect(ctx.logs().some((line) => line.code === "filter_unanswered")).toBe(true);
    }
    // Every row there is, so that one on a field no deal-breaker takes would show.
    expect(await storedRows(ctx, a.accountId)).toEqual([{ field: "age_window", mode: "hard" }]);
  });
});

describe("A person past a lowered number may remove or change what they hold, and take on nothing new", () => {
  const quitting = { ...smoking, accept: ["never", "quitting"] };
  const monogamy = { field: "monogamy", accept: ["monogamous"], includeUnknown: false };
  const held = [smoking, kids, taller];

  test.for([
    ["removes kids, still one too many", [smoking, taller], 200, [smoking, taller]],
    ["changes what smoking accepts", [quitting, kids, taller], 200, [quitting, kids, taller]],
    ["sends the set as it stands", held, 200, held],
    ["adds monogamy", [...held, monogamy], 400, held],
    ["swaps kids for monogamy", [smoking, monogamy, taller], 400, held],
  ] as const)("%s", async ([, dealBreakers, status, after], { ctx }) => {
    await withMatchingConfig(ctx.client, { deal_breakers_max: 3 });
    const a = await signedInAccount(ctx.client);
    const own = await answer(ctx.app, a.headers, {
      smoking: "never",
      hasKids: "no",
      monogamy: "monogamous",
      height: 170,
    });
    expect(own.status).toBe(200);
    expect((await putDealBreakers(ctx.app, a.headers, { dealBreakers: held })).status).toBe(200);
    await withMatchingConfig(ctx.client, { deal_breakers_max: 1 });

    const response = await putDealBreakers(ctx.app, a.headers, { dealBreakers });

    expect(response.status).toBe(status);
    const read = await readDealBreakers(ctx.app, a.headers);
    expect(read.max).toBe(1);
    const byField = (a: { field: string }, b: { field: string }) => a.field.localeCompare(b.field);
    expect(read.dealBreakers.toSorted(byField)).toEqual(
      after.map((d) => ({ ...d, paused: false })).toSorted(byField),
    );
  });

  test("a set at the number takes a new field only in place of one it gives up", async ({
    ctx,
  }) => {
    await withMatchingConfig(ctx.client, { deal_breakers_max: 2 });
    const a = await signedInAccount(ctx.client);
    const own = await answer(ctx.app, a.headers, {
      smoking: "never",
      hasKids: "no",
      height: 170,
    });
    expect(own.status).toBe(200);
    const two = await putDealBreakers(ctx.app, a.headers, { dealBreakers: [smoking, kids] });
    expect(two.status).toBe(200);

    const swapped = await putDealBreakers(ctx.app, a.headers, { dealBreakers: [smoking, taller] });

    expect(swapped.status).toBe(200);
    expect((await dealBreakerRows(ctx, a.accountId)).map((row) => row.field)).toEqual([
      "height",
      "smoking",
    ]);
  });
});

describe("deal-breakers", () => {
  test("Deal-breakers are stored as hard rows beside onboarding's and paused while the own answer is missing", async ({
    ctx,
  }) => {
    await withMatchingConfig(ctx.client, { deal_breakers_max: 2 });
    const a = await consentedAccount(ctx.client);
    const onboarding = await ctx.app.request("/preferences", {
      method: "PUT",
      headers: jsonHeaders(a.headers),
      body: JSON.stringify({ seeks: ["woman"], ageWindow: { min: 25, max: 35 } }),
    });
    expect(onboarding.status).toBe(200);
    expect((await answer(ctx.app, a.headers, { smoking: "never", hasKids: "no" })).status).toBe(
      200,
    );

    const wanted = [kids, { ...smoking, accept: ["never", "quitting"] }];
    const saved = await putDealBreakers(ctx.app, a.headers, {
      dealBreakers: [wanted[1], wanted[0]],
    });
    expect(saved.status).toBe(200);
    const asStored = {
      dealBreakers: wanted.map((d) => ({ ...d, paused: false })),
      max: 2,
      distanceKm,
    };
    expect(DealBreakersResponse.parse(await saved.json())).toEqual(asStored);
    expect(await readDealBreakers(ctx.app, a.headers)).toEqual(asStored);
    expect(await storedRows(ctx, a.accountId)).toEqual([
      { field: "age_window", mode: "hard" },
      { field: "hasKids", mode: "hard" },
      { field: "seeks", mode: "hard" },
      { field: "smoking", mode: "hard" },
    ]);

    // The smoking answer taken back: that filter pauses, nothing is deleted.
    expect((await answer(ctx.app, a.headers, { hasKids: "no" })).status).toBe(200);
    const paused = await readDealBreakers(ctx.app, a.headers);
    expect(paused.dealBreakers.map((d) => [d.field, d.paused])).toEqual([
      ["hasKids", false],
      ["smoking", true],
    ]);
    expect(await storedRows(ctx, a.accountId)).toHaveLength(4);

    // Answered again, differently: the filter stands as it was set.
    expect((await answer(ctx.app, a.headers, { hasKids: "no", smoking: "sometimes" })).status).toBe(
      200,
    );
    expect(await readDealBreakers(ctx.app, a.headers)).toEqual(asStored);

    // The set replaced by a smaller one: the other row goes, the two rows of onboarding stand.
    expect((await putDealBreakers(ctx.app, a.headers, { dealBreakers: [kids] })).status).toBe(200);
    expect(await storedRows(ctx, a.accountId)).toEqual([
      { field: "age_window", mode: "hard" },
      { field: "hasKids", mode: "hard" },
      { field: "seeks", mode: "hard" },
    ]);
    expect((await exportOf(ctx.app, a.headers)).dealBreakers).toEqual([{ ...kids, paused: false }]);

    // What a person accepts never reaches a log line (rule 5): how many, and nothing else.
    expect(JSON.stringify(ctx.logs())).not.toContain("quitting");
    expect(
      ctx
        .logs()
        .filter((line) => line.msg === "deal-breakers saved")
        .map((line) => line.dealBreakers),
    ).toEqual([2, 1]);
  });

  test("A deal-breaker on height is stored as one relation to the person's own height", async ({
    ctx,
  }) => {
    await withMatchingConfig(ctx.client, { deal_breakers_max: 2 });
    const a = await signedInAccount(ctx.client);
    expect((await answer(ctx.app, a.headers, { height: 170 })).status).toBe(200);

    expect((await putDealBreakers(ctx.app, a.headers, { dealBreakers: [taller] })).status).toBe(
      200,
    );
    expect(await readDealBreakers(ctx.app, a.headers)).toEqual({
      dealBreakers: [{ ...taller, paused: false }],
      max: 2,
      distanceKm,
    });
    expect(await dealBreakerRows(ctx, a.accountId)).toEqual([{ field: "height", mode: "hard" }]);

    // Another relation replaces the first, with the switch for those who did not answer.
    const shorter = { field: "height", accept: ["shorter"], includeUnknown: false };
    expect((await putDealBreakers(ctx.app, a.headers, { dealBreakers: [shorter] })).status).toBe(
      200,
    );
    expect((await readDealBreakers(ctx.app, a.headers)).dealBreakers).toEqual([
      { ...shorter, paused: false },
    ]);
    expect(await dealBreakerRows(ctx, a.accountId)).toEqual([{ field: "height", mode: "hard" }]);
    expect((await exportOf(ctx.app, a.headers)).dealBreakers).toEqual([
      { ...shorter, paused: false },
    ]);

    // Everyone is having none: the set without it.
    expect((await putDealBreakers(ctx.app, a.headers, { dealBreakers: [] })).status).toBe(200);
    expect(await dealBreakerRows(ctx, a.accountId)).toEqual([]);

    expect(JSON.stringify(ctx.logs())).not.toMatch(/shorter|taller/);
  });

  test("A deal-breaker on distance is stored as the bands it accepts, on no answer of one's own", async ({
    ctx,
  }) => {
    await withMatchingConfig(ctx.client, { deal_breakers_max: 2 });
    const a = await signedInAccount(ctx.client);
    const value = async () =>
      (
        await ctx.client.query<{ value: string[]; include_unknown: boolean; mode: string }>(
          "SELECT value, include_unknown, mode FROM preferences WHERE account_id = $1 AND field = 'distance'",
          [a.accountId],
        )
      ).rows;

    // Nothing answered on the profile, and the request says to keep those who did not answer out.
    const first = await putDealBreakers(ctx.app, a.headers, {
      dealBreakers: [{ ...nearby, includeUnknown: false }],
    });
    expect(first.status).toBe(200);
    expect(DealBreakersResponse.parse(await first.json())).toEqual({
      dealBreakers: [{ ...nearby, paused: false }],
      max: 2,
      distanceKm,
    });
    expect(await value()).toEqual([{ value: ["nearby"], include_unknown: true, mode: "hard" }]);

    // A second replaces the first.
    const wider = { ...nearby, accept: ["nearby", "close"] };
    expect((await putDealBreakers(ctx.app, a.headers, { dealBreakers: [wider] })).status).toBe(200);
    expect(await readDealBreakers(ctx.app, a.headers)).toEqual({
      dealBreakers: [{ ...wider, paused: false }],
      max: 2,
      distanceKm,
    });
    expect(await value()).toEqual([
      { value: ["nearby", "close"], include_unknown: true, mode: "hard" },
    ]);
    expect((await exportOf(ctx.app, a.headers)).dealBreakers).toEqual([
      { ...wider, paused: false },
    ]);

    // Everyone is having none: the set without it.
    expect((await putDealBreakers(ctx.app, a.headers, { dealBreakers: [] })).status).toBe(200);
    expect(await value()).toEqual([]);
    expect(JSON.stringify(ctx.logs())).not.toMatch(/nearby|close/);
  });

  test.for([
    ["the middle band alone", ["close"]],
    ["the last band alone", ["around"]],
    ["a band skipped", ["nearby", "around"]],
    ["a band twice", ["nearby", "nearby"]],
    ["every band and one twice", ["nearby", "close", "around", "around"]],
  ] as const)("a deal-breaker on distance with %s is refused", async ([, accept], { ctx }) => {
    const a = await signedInAccount(ctx.client);
    const refused = await putDealBreakers(ctx.app, a.headers, {
      dealBreakers: [{ ...nearby, accept }],
    });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: { code: "validation_failed" } });
    expect(await dealBreakerRows(ctx, a.accountId)).toEqual([]);
  });

  test("a deal-breaker on distance is up to a band in whatever order it comes", async ({ ctx }) => {
    const a = await signedInAccount(ctx.client);
    const accept = ["around", "nearby", "close"];
    expect(
      (await putDealBreakers(ctx.app, a.headers, { dealBreakers: [{ ...nearby, accept }] })).status,
    ).toBe(200);
    expect((await readDealBreakers(ctx.app, a.headers)).dealBreakers).toEqual([
      { ...nearby, accept, paused: false },
    ]);
  });

  test("a row on distance reads as letting everybody through, and a band that left it goes", async ({
    ctx,
  }) => {
    const a = await signedInAccount(ctx.client);
    await ctx.client.query(
      `INSERT INTO preferences (account_id, field, value, mode, include_unknown)
       VALUES ($1, 'distance', '["nearby", "far"]', 'hard', false)`,
      [a.accountId],
    );
    expect((await readDealBreakers(ctx.app, a.headers)).dealBreakers).toEqual([
      { ...nearby, paused: false },
    ]);
  });

  test("a deal-breaker on height waits for the person's own height, and keeps its relation", async ({
    ctx,
  }) => {
    await withMatchingConfig(ctx.client, { deal_breakers_max: 2 });
    const a = await signedInAccount(ctx.client);

    const refused = await putDealBreakers(ctx.app, a.headers, { dealBreakers: [taller] });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: "filter_unanswered" } });

    expect((await answer(ctx.app, a.headers, { height: 170 })).status).toBe(200);
    expect((await putDealBreakers(ctx.app, a.headers, { dealBreakers: [taller] })).status).toBe(
      200,
    );
    // The height taken back: paused, and nothing is deleted.
    expect((await answer(ctx.app, a.headers, {})).status).toBe(200);
    expect((await readDealBreakers(ctx.app, a.headers)).dealBreakers).toEqual([
      { ...taller, paused: true },
    ]);
    // Paused, another relation waits for the answer too.
    const changed = await putDealBreakers(ctx.app, a.headers, {
      dealBreakers: [{ ...taller, accept: ["shorter"] }],
    });
    expect(changed.status).toBe(409);
  });

  test("how many a person may hold is the config's, up to one per field and the distance (#508)", async ({
    ctx,
  }) => {
    const a = await consentedAccount(ctx.client);
    // As the migrations write it.
    expect((await readDealBreakers(ctx.app, a.headers)).max).toBe(7);
    expect(
      (
        await answer(ctx.app, a.headers, {
          monogamy: "monogamous",
          hasKids: "no",
          wantsKids: "want",
          smoking: "never",
          religion: "agnostic",
          politics: ["vihr"],
          languages: ["fi"],
          drugsAttitude: "not_for_me",
          height: 170,
        })
      ).status,
    ).toBe(200);
    const all = [
      smoking,
      kids,
      taller,
      { field: "monogamy", accept: ["monogamous"], includeUnknown: false },
      { field: "wantsKids", accept: ["want"], includeUnknown: false },
      { field: "languages", accept: ["fi"], includeUnknown: false },
      religion,
      parties,
      drugs,
      nearby,
    ];
    expect(all.map((d) => d.field).sort()).toEqual([...DealBreakerField.options].sort());

    await withMatchingConfig(ctx.client, { deal_breakers_max: all.length - 1 });
    const over = await putDealBreakers(ctx.app, a.headers, { dealBreakers: all });
    expect(over.status).toBe(400);
    expect(await dealBreakerRows(ctx, a.accountId)).toEqual([]);

    await withMatchingConfig(ctx.client, { deal_breakers_max: all.length });
    expect((await putDealBreakers(ctx.app, a.headers, { dealBreakers: all })).status).toBe(200);
    const read = await readDealBreakers(ctx.app, a.headers);
    expect(read.max).toBe(all.length);
    expect(read.dealBreakers.map((d) => d.field).sort()).toEqual(all.map((d) => d.field).sort());
  });

  test("a paused deal-breaker sent back as it stands is kept, and the others save around it", async ({
    ctx,
  }) => {
    await withMatchingConfig(ctx.client, { deal_breakers_max: 2 });
    const a = await signedInAccount(ctx.client);
    expect((await answer(ctx.app, a.headers, { smoking: "never", hasKids: "no" })).status).toBe(
      200,
    );
    expect(
      (await putDealBreakers(ctx.app, a.headers, { dealBreakers: [kids, smoking] })).status,
    ).toBe(200);
    // The smoking answer taken back: that filter pauses, and the screen sends it back with every save.
    expect((await answer(ctx.app, a.headers, { hasKids: "no" })).status).toBe(200);

    const changedKids = { ...kids, includeUnknown: false };
    const saved = await putDealBreakers(ctx.app, a.headers, {
      dealBreakers: [changedKids, { ...smoking, accept: [...smoking.accept] }],
    });

    expect(saved.status).toBe(200);
    expect(await readDealBreakers(ctx.app, a.headers)).toEqual({
      dealBreakers: [
        { ...changedKids, paused: false },
        { ...smoking, paused: true },
      ],
      max: 2,
      distanceKm,
    });
  });

  test.for([
    ["its accepted answers", { ...smoking, accept: ["never", "quitting"] }],
    ["its switch for those who did not answer", { ...smoking, includeUnknown: true }],
  ] as const)(
    "a paused deal-breaker's %s cannot change until its field is answered",
    async ([, changed], { ctx }) => {
      await withMatchingConfig(ctx.client, { deal_breakers_max: 2 });
      const a = await signedInAccount(ctx.client);
      expect((await answer(ctx.app, a.headers, { smoking: "never" })).status).toBe(200);
      expect((await putDealBreakers(ctx.app, a.headers, { dealBreakers: [smoking] })).status).toBe(
        200,
      );
      expect((await answer(ctx.app, a.headers, { hasKids: "no" })).status).toBe(200);

      const refused = await putDealBreakers(ctx.app, a.headers, { dealBreakers: [changed] });

      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ error: { code: "filter_unanswered" } });
      expect(await readDealBreakers(ctx.app, a.headers)).toEqual({
        dealBreakers: [{ ...smoking, paused: true }],
        max: 2,
        distanceKm,
      });
    },
  );

  test("A language deal-breaker saved with an answer that left the list reads back without it", async ({
    ctx,
  }) => {
    await withMatchingConfig(ctx.client, { deal_breakers_max: 2 });
    const a = await signedInAccount(ctx.client);
    const b = await signedInAccount(ctx.client);
    // Rows as a save before #616 could leave them: "Another language" beside Finnish, and alone.
    const rows = [
      { account: a, value: ["fi", "other"] },
      { account: b, value: ["other"] },
    ];
    for (const { account, value } of rows) {
      expect((await answer(ctx.app, account.headers, { languages: ["fi"] })).status).toBe(200);
      await ctx.client.query(
        `INSERT INTO preferences (account_id, field, value, mode, include_unknown)
         VALUES ($1, 'languages', $2::jsonb, 'hard', false)`,
        [account.accountId, JSON.stringify(value)],
      );
    }
    expect(await readDealBreakers(ctx.app, a.headers)).toEqual({
      dealBreakers: [{ field: "languages", accept: ["fi"], includeUnknown: false, paused: false }],
      max: 2,
      distanceKm,
    });
    expect(await readDealBreakers(ctx.app, b.headers)).toEqual({
      dealBreakers: [],
      max: 2,
      distanceKm,
    });
    // The queue's builder reads the rows through the same function (jobs/pool.ts).
    expect(
      rows.map(({ value }) =>
        dealBreakersFrom([{ field: "languages", value, include_unknown: false }]),
      ),
    ).toEqual([[{ field: "languages", accept: ["fi"], includeUnknown: false }], []]);
  });

  test("a stored deal-breaker on vaping filters for nobody, and the others read and save without it (the maintainer, 01/01/2027)", async ({
    ctx,
  }) => {
    await withMatchingConfig(ctx.client, { deal_breakers_max: 2 });
    const a = await signedInAccount(ctx.client);
    const own = { smoking: "never", hasKids: "no", nicotine: ["none"] };
    expect((await answer(ctx.app, a.headers, own)).status).toBe(200);
    expect((await putDealBreakers(ctx.app, a.headers, { dealBreakers: [smoking] })).status).toBe(
      200,
    );
    // Migration 0041 deletes them; this one an API of before it wrote while the two overlapped.
    // An answer of the question stands beside its one relation, which no list has any more.
    const vaping = { field: "nicotine", value: ["not_vaping", "none"], include_unknown: false };
    await ctx.client.query(
      `INSERT INTO preferences (account_id, field, value, mode, include_unknown)
       VALUES ($1, $2, $3::jsonb, 'hard', $4)`,
      [a.accountId, vaping.field, JSON.stringify(vaping.value), vaping.include_unknown],
    );

    const kept = [{ ...smoking, paused: false }];
    expect((await readDealBreakers(ctx.app, a.headers)).dealBreakers).toEqual(kept);
    expect((await exportOf(ctx.app, a.headers)).dealBreakers).toEqual(kept);
    // The queue's builder reads the rows through the same function (jobs/pool.ts).
    expect(dealBreakersFrom([vaping])).toEqual([]);
    // Two of two still fit beside it: it takes no place.
    const two = await putDealBreakers(ctx.app, a.headers, { dealBreakers: [smoking, kids] });
    expect(two.status).toBe(200);
  });

  test("a deal-breaker on the views on drug use needs one's own view and no consent, is kept as set, and waits once the view is taken back (the maintainer, 01/01/2027)", async ({
    ctx,
  }) => {
    await withMatchingConfig(ctx.client, { deal_breakers_max: 2 });
    const a = await signedInAccount(ctx.client);
    const put = (dealBreakers: unknown[]) => putDealBreakers(ctx.app, a.headers, { dealBreakers });
    // Nobody has one until they set it, an answer or not.
    expect((await answer(ctx.app, a.headers, { smoking: "never" })).status).toBe(200);
    const unanswered = await put([drugs]);
    expect(unanswered.status).toBe(409);
    expect(await unanswered.json()).toMatchObject({ error: { code: "filter_unanswered" } });
    expect((await answer(ctx.app, a.headers, { drugsAttitude: "fine_with_it" })).status).toBe(200);
    expect((await readDealBreakers(ctx.app, a.headers)).dealBreakers).toEqual([]);

    // One's own view is the price of asking, whatever one accepts of others.
    for (const kept of [drugs, { ...drugs, accept: ["not_ok"], includeUnknown: false }]) {
      expect((await put([kept])).status).toBe(200);
      const read = await readDealBreakers(ctx.app, a.headers);
      expect(read.dealBreakers).toEqual([{ ...kept, paused: false }]);
      expect((await exportOf(ctx.app, a.headers)).dealBreakers).toEqual(read.dealBreakers);
    }
    // An answer of before migration 0036 is no option any more.
    expect((await put([{ ...drugs, accept: ["not_my_thing"] }])).status).toBe(400);

    expect((await answer(ctx.app, a.headers, { smoking: "never" })).status).toBe(200);
    expect((await readDealBreakers(ctx.app, a.headers)).dealBreakers).toEqual([
      { ...drugs, accept: ["not_ok"], includeUnknown: false, paused: true },
    ]);
    expect(JSON.stringify(ctx.logs())).not.toMatch(/not_ok|not_for_me|fine_with_it|not_my_thing/);
  });

  test("The deal-breakers of another account are never served", async ({ ctx }) => {
    await withMatchingConfig(ctx.client, { deal_breakers_max: 2 });
    const a = await signedInAccount(ctx.client);
    const b = await signedInAccount(ctx.client);
    expect((await answer(ctx.app, a.headers, { smoking: "never" })).status).toBe(200);
    expect((await putDealBreakers(ctx.app, a.headers, { dealBreakers: [smoking] })).status).toBe(
      200,
    );
    expect(await readDealBreakers(ctx.app, b.headers)).toEqual({
      dealBreakers: [],
      max: 2,
      distanceKm,
    });
  });

  test("a max above the ceiling and an option that left the registry are read within the contract", async ({
    ctx,
  }) => {
    await withMatchingConfig(ctx.client, { deal_breakers_max: 11 });
    const a = await signedInAccount(ctx.client);
    expect((await answer(ctx.app, a.headers, { smoking: "never", hasKids: "no" })).status).toBe(
      200,
    );
    // Rows as a retired option would leave them: one still has an option, the other none.
    for (const [field, value] of [
      ["smoking", ["never", "cigars"]],
      ["hasKids", ["adopted"]],
    ] as const) {
      await ctx.client.query(
        `INSERT INTO preferences (account_id, field, value, mode, include_unknown, created_at, updated_at)
         VALUES ($1, $2, $3::jsonb, 'hard', false, now(), now())`,
        [a.accountId, field, JSON.stringify(value)],
      );
    }
    expect(await readDealBreakers(ctx.app, a.headers)).toEqual({
      dealBreakers: [{ ...smoking, paused: false }],
      max: 10,
      distanceKm,
    });
    // The next save sends the set as read: the row with nothing left goes with it.
    expect((await putDealBreakers(ctx.app, a.headers, { dealBreakers: [smoking] })).status).toBe(
      200,
    );
    expect((await dealBreakerRows(ctx, a.accountId)).map((r) => r.field)).toEqual(["smoking"]);
  });

  test("both answers say where each band of the distance ends, as the config has it now (#960)", async ({
    ctx,
  }) => {
    const a = await signedInAccount(ctx.client);
    expect((await readDealBreakers(ctx.app, a.headers)).distanceKm).toEqual(distanceKm);
    await withMatchingConfig(ctx.client, { distance_nearby_km: 7.5, distance_around_km: 60 });
    const moved = { nearby: 7.5, close: 15, around: 60 };
    expect((await readDealBreakers(ctx.app, a.headers)).distanceKm).toEqual(moved);
    const saved = await putDealBreakers(ctx.app, a.headers, { dealBreakers: [nearby] });
    expect(DealBreakersResponse.parse(await saved.json()).distanceKm).toEqual(moved);
  });

  test("the deal-breaker routes need a session", async ({ ctx }) => {
    expect((await ctx.app.request(PATH)).status).toBe(401);
    expect((await ctx.app.request(PATH, { method: "PUT" })).status).toBe(401);
  });
});

// Whom a filter on religion or on the parties lets through says something of
// who set it, so it is article 9 data as whom one seeks is (#960, #958,
// ADR-019 §4).
describe("a deal-breaker on a sensitive answer", () => {
  const SENSITIVE = { religion, "the parties": parties } as const;
  const ANSWERS = /atheist|agnostic|vihr|"vas"/;
  /** An answer on the two and on smoking, written past the route, which asks the consent for them. */
  const answers = (ctx: TestContext, who: SignedIn) =>
    ctx.client.query(
      `INSERT INTO profile (account_id, display_name, fields)
       VALUES ($1, 'Aino', '{"religion": "agnostic", "politics": ["vihr"], "smoking": "never"}')
       ON CONFLICT (account_id) DO UPDATE SET fields = EXCLUDED.fields`,
      [who.accountId],
    );
  const olderWording = (ctx: TestContext, who: SignedIn) =>
    ctx.client.query("UPDATE consent SET version = '2026-01-older' WHERE account_id = $1", [
      who.accountId,
    ]);
  const withdraw = async (ctx: TestContext, who: SignedIn) =>
    expect(
      (
        await ctx.app.request("/consents/special_category", {
          method: "DELETE",
          headers: who.headers,
        })
      ).status,
    ).toBe(200);
  const refused = async (response: Response) => {
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "consent_required" } });
  };
  const fieldsOf = async (ctx: TestContext, who: SignedIn) =>
    (await dealBreakerRows(ctx, who.accountId)).map((row) => row.field);

  describe("A deal-breaker on religion or the parties needs the consent of the current wording", () => {
    test.for([
      ["religion", "never given"],
      ["religion", "given for an older wording"],
      ["religion", "withdrawn"],
      ["the parties", "never given"],
      ["the parties", "given for an older wording"],
      ["the parties", "withdrawn"],
    ] as const)("%s, %s", async ([field, consent], { ctx }) => {
      const a =
        consent === "never given"
          ? await signedInAccount(ctx.client)
          : await consentedAccount(ctx.client);
      // Somebody else's consent is nobody's but theirs.
      await consentedAccount(ctx.client);
      if (consent === "given for an older wording") await olderWording(ctx, a);
      if (consent === "withdrawn") await withdraw(ctx, a);
      await answers(ctx, a);

      await refused(
        await putDealBreakers(ctx.app, a.headers, { dealBreakers: [smoking, SENSITIVE[field]] }),
      );
      expect(await fieldsOf(ctx, a)).toEqual([]);
      expect(JSON.stringify(ctx.logs())).not.toMatch(ANSWERS);
    });
  });

  test("with the consent both are stored, read back and exported, and no accepted answer reaches a log line", async ({
    ctx,
  }) => {
    const a = await consentedAccount(ctx.client);
    await answers(ctx, a);
    const saved = await putDealBreakers(ctx.app, a.headers, { dealBreakers: [religion, parties] });
    expect(saved.status).toBe(200);
    const both = [
      { ...parties, paused: false },
      { ...religion, paused: false },
    ];
    expect((await readDealBreakers(ctx.app, a.headers)).dealBreakers).toEqual(both);
    expect((await exportOf(ctx.app, a.headers)).dealBreakers).toEqual(both);
    expect(JSON.stringify(ctx.logs())).not.toMatch(ANSWERS);
  });

  test("somebody who has not said their own is asked for the answer first, with the consent or without", async ({
    ctx,
  }) => {
    for (const who of [await consentedAccount(ctx.client), await signedInAccount(ctx.client)]) {
      for (const dealBreaker of Object.values(SENSITIVE)) {
        const response = await putDealBreakers(ctx.app, who.headers, {
          dealBreakers: [dealBreaker],
        });
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({ error: { code: "filter_unanswered" } });
      }
      expect(await fieldsOf(ctx, who)).toEqual([]);
    }
  });

  describe("A deal-breaker on a sensitive answer stands while a new wording waits, and changes only with the consent", () => {
    test.for(["religion", "the parties"] as const)("%s", async (name, { ctx }) => {
      const sensitive = SENSITIVE[name];
      const a = await consentedAccount(ctx.client);
      await answers(ctx, a);
      const put = (dealBreakers: unknown[]) =>
        putDealBreakers(ctx.app, a.headers, { dealBreakers });
      expect((await put([sensitive])).status).toBe(200);
      await olderWording(ctx, a);

      // The phone sends the whole set, so this one comes back as it stands, in any order.
      const asItStands = { ...sensitive, accept: [...sensitive.accept].reverse() };
      expect((await put([smoking, asItStands])).status).toBe(200);
      expect(await fieldsOf(ctx, a)).toEqual([sensitive.field, "smoking"]);

      for (const changed of [
        { ...sensitive, accept: sensitive.accept.slice(0, 1) },
        { ...sensitive, includeUnknown: false },
      ]) {
        await refused(await put([smoking, changed]));
      }
      expect((await readDealBreakers(ctx.app, a.headers)).dealBreakers).toContainEqual({
        ...sensitive,
        accept: expect.arrayContaining(sensitive.accept),
        paused: false,
      });

      expect((await put([smoking])).status).toBe(200);
      expect(await fieldsOf(ctx, a)).toEqual(["smoking"]);
    });
  });

  test("Withdrawing the consent takes the deal-breakers on religion and the parties and leaves the others", async ({
    ctx,
  }) => {
    const a = await consentedAccount(ctx.client);
    const b = await consentedAccount(ctx.client);
    for (const who of [a, b]) {
      await answers(ctx, who);
      const seeks = await ctx.app.request("/preferences", {
        method: "PUT",
        headers: jsonHeaders(who.headers),
        body: JSON.stringify({ seeks: ["woman"] }),
      });
      expect(seeks.status).toBe(200);
      const saved = await putDealBreakers(ctx.app, who.headers, {
        dealBreakers: [religion, parties, smoking, nearby],
      });
      expect(saved.status).toBe(200);
    }

    await withdraw(ctx, a);

    const rows = async (who: SignedIn) =>
      (await storedRows(ctx, who.accountId)).map((row) => row.field);
    expect(await rows(a)).toEqual(["age_window", "distance", "smoking"]);
    expect(await rows(b)).toEqual([
      "age_window",
      "distance",
      "politics",
      "religion",
      "seeks",
      "smoking",
    ]);
  });
});
