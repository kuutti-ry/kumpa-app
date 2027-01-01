import type { Queryable } from "@kuutti/db";
import {
  CARD_FIELD_KEYS,
  CardPreviewResponse,
  CompletenessItem,
  HIDDEN_FIELD_KEYS,
  HiddenField,
  HOBBIES,
  HOBBIES_MAX,
  PhotoList,
  PROFILE_FIELD_KEYS,
  PROFILE_FIELDS,
  PROMPT_KEYS,
  ProfileResponse,
  type ProfileUpdate,
  STARTS_OFF_CARD,
} from "@kuutti/schema";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { consentedAccount, signedInAccount, withMatchingConfig } from "../test/account.ts";
import { exportOf } from "../test/export.ts";
import { captureLogger, type TestContext, test, testConfig } from "../test/harness.ts";
import { fixturePng, testMediaDeps, upload } from "../test/media.ts";
import { voiceIn } from "../test/voice.ts";
import { ageInYears, buildCard } from "./card.ts";
import { consentMissingFor, SPECIAL_CATEGORY_CONSENT_VERSION } from "./service.ts";

// The profile routes end to end (#47, ADR-009): real Postgres in a rolled-back
// transaction, photos through the API with a memory store. Happy path,
// validation failure, unauthenticated, and the card for another viewer.

async function appWith(ctx: TestContext) {
  await withMatchingConfig(ctx.client, { max_photos: 3, exposure_cards_per_day: 1 });
  const { logger, lines } = await captureLogger();
  const media = testMediaDeps({ concurrency: 2 });
  const app = createApp({ config: testConfig(), logger, db: ctx.client, media: media.deps });
  return { app, logger, logs: lines };
}
type App = Awaited<ReturnType<typeof appWith>>["app"];

const update: ProfileUpdate = {
  educationBox: true,
  refusalBox: true,
  displayName: "Aino",
  bio: null,
  fields: {
    languages: ["fi", "en"],
    height: 168,
    education: "maisteri",
    intent: "long_term",
    smoking: "never",
    occupationTitle: "Architect",
  },
  prompts: [
    { key: "sunday", answer: "A long breakfast and a longer walk." },
    { key: "hidden_talent", answer: "I can whistle with my mouth full." },
    { key: "boat_name", answer: "Almost There." },
  ],
};

/** What the card carries of them while its owner has said nothing of it: the education starts off it (#958). */
const { education: _, ...onTheCard } = update.fields;

const put = (app: App, headers: Record<string, string>, body: unknown) =>
  app.request("/profile", {
    method: "PUT",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

async function approvedPhotos(
  ctx: TestContext,
  app: App,
  headers: Record<string, string>,
  n: number,
) {
  const ids: string[] = [];
  for (let i = 0; i < n; i += 1) {
    const photo = await upload(app, headers, await fixturePng(48 + i, 48));
    await ctx.client.query("UPDATE photo SET state = 'approved' WHERE id = $1", [photo.id]);
    ids.push(photo.id);
  }
  return ids;
}

const errorCode = async (response: Response) =>
  ((await response.json()) as { error: { code: string } }).error.code;

describe("profile routes", () => {
  test("GET /profile before the first save answers null and everything missing", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const response = await app.request("/profile", { headers: a.headers });
    expect(response.status).toBe(200);
    const body = ProfileResponse.parse(await response.json());
    expect(body.profile).toBeNull();
    expect(body.completeness).toEqual({
      complete: false,
      // The ages are there from the sign-in (#958).
      missing: CompletenessItem.options.filter((item) => item !== "age_window"),
    });
  });

  test("PUT /profile saves the whole document and answers it back with its completeness", async ({
    ctx,
  }) => {
    const { app, logs } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const saved = await put(app, a.headers, update);
    expect(saved.status).toBe(200);
    const body = ProfileResponse.parse(await saved.json());
    expect(body.profile).toMatchObject({
      displayName: "Aino",
      bio: null,
      fields: update.fields,
      prompts: update.prompts,
      specialCategoryConsent: null,
    });
    // Photos and onboarding are still missing.
    expect(body.completeness.missing).toEqual(["seeks", "photos"]);
    const again = await put(app, a.headers, { ...update, displayName: "Aino V.", fields: {} });
    const answered = ProfileResponse.parse(await again.json());
    expect(answered.profile?.displayName).toBe("Aino V.");
    // What a card needs of the profile, each missing once it is taken back (the maintainer, 28/12/2026).
    expect(answered.completeness.missing).toEqual([
      "height",
      "education",
      "languages",
      "seeks",
      "photos",
    ]);
    const { rows } = await ctx.client.query<{ n: string }>(
      "SELECT count(*) AS n FROM profile WHERE account_id = $1",
      [a.accountId],
    );
    expect(Number(rows[0]?.n)).toBe(1);
    expect(logs().find((l) => l.msg === "profile saved")).toMatchObject({ accountId: a.accountId });
  });

  test("PUT /profile saves every other answer before there is a name, and takes no name away (#922)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    // A phone whose name did not land: what else it saves is kept, first and again.
    for (const displayName of ["", "   "]) {
      const nameless = await put(app, a.headers, { ...update, displayName });
      expect(nameless.status).toBe(200);
      const body = ProfileResponse.parse(await nameless.json());
      expect(body.profile).toMatchObject({ displayName: "", fields: update.fields });
      expect(body.completeness.missing).toEqual(["display_name", "seeks", "photos"]);
    }
    // The owner's preview reads it, with no name on the card.
    const preview = await app.request("/profile/card", { headers: a.headers });
    expect(CardPreviewResponse.parse(await preview.json()).card?.displayName).toBe("");

    const named = await put(app, a.headers, update);
    expect(ProfileResponse.parse(await named.json()).completeness.missing).not.toContain(
      "display_name",
    );
    for (const displayName of ["", "   "]) {
      const refused = await put(app, a.headers, { ...update, displayName, bio: "I bake." });
      expect(refused.status).toBe(400);
      expect(await errorCode(refused)).toBe("validation_failed");
    }
    // Nothing of a refused save lands, and somebody else's name is no reason to refuse one's own.
    const read = await app.request("/profile", { headers: a.headers });
    expect(ProfileResponse.parse(await read.json()).profile).toMatchObject({
      displayName: "Aino",
      bio: null,
    });
    const b = await signedInAccount(ctx.client);
    expect((await put(app, b.headers, { ...update, displayName: "" })).status).toBe(200);
  });

  test("PUT /profile takes as many languages and fields of work as one likes (#239)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const many = {
      ...update,
      fields: {
        ...update.fields,
        field: PROFILE_FIELDS.field.options.slice(0, 12),
        languages: ["fi", "sv", "en", "ru", "et", "uk", "de"],
      },
    };
    const saved = await put(app, a.headers, many);
    expect(saved.status).toBe(200);
    expect(ProfileResponse.parse(await saved.json()).profile?.fields).toMatchObject({
      field: PROFILE_FIELDS.field.options.slice(0, 12),
      languages: ["fi", "sv", "en", "ru", "et", "uk", "de"],
    });
  });

  test("PUT /profile refuses what the registry does not know", async ({ ctx }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const refused = [
      { ...update, fields: { ...update.fields, smoking: "cigars" } },
      { ...update, fields: { ...update.fields, religion: "x" } },
      { ...update, fields: { ...update.fields, languages: ["fi", "xx"] } },
      { ...update, fields: { ...update.fields, height: 89 } },
      { ...update, fields: { ...update.fields, height: 261 } },
      // Ten interests, but each once.
      { ...update, fields: { ...update.fields, hobbies: [HOBBIES[0], HOBBIES[0]] } },
      { ...update, fields: { ...update.fields, campus: "Otaniemi" } },
      // The coffee party left the list, and "none of them" stands alone (#239).
      { ...update, fields: { ...update.fields, politics: ["kahvipuolue"] } },
      { ...update, fields: { ...update.fields, politics: ["none_of_them", "kok"] } },
      { ...update, fields: { ...update.fields, nicotine: ["none", "snus"] } },
      { ...update, prompts: [update.prompts[0], update.prompts[0]] },
      // The ready lines left in December 2026: a bio is one's own words or none.
      { ...update, bioPreset: "photos_speak" },
      { ...update, extra: true },
    ];
    for (const body of refused) {
      const response = await put(app, a.headers, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(await errorCode(response)).toBe("validation_failed");
    }
  });

  test("PUT /profile takes the schools and their guilds, and the card and the export carry them (#677)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const fields = {
      ...update.fields,
      education: "maisteri",
      university: ["aalto", "hanken"],
      guild: ["aalto_fyysikkokilta", "aalto_other", "hanken_shs"],
    };
    const saved = await put(app, a.headers, { ...update, fields });
    expect(saved.status).toBe(200);
    expect(ProfileResponse.parse(await saved.json()).profile?.fields).toEqual(fields);
    const read = await app.request("/profile", { headers: a.headers });
    expect(ProfileResponse.parse(await read.json()).profile?.fields).toEqual(fields);
    // On the card as given; the education beside them starts off it (#958).
    const preview = await app.request("/profile/card", { headers: a.headers });
    expect(CardPreviewResponse.parse(await preview.json()).card?.fields).toEqual({
      ...onTheCard,
      university: fields.university,
      guild: fields.guild,
    });
    expect((await exportOf(app, a.headers)).profile?.fields).toEqual(fields);

    // A school alone is an answer; the guild is never owed.
    const alone = { ...update.fields, university: ["humak"] };
    const again = await put(app, a.headers, { ...update, fields: alone });
    expect(again.status).toBe(200);
    expect(ProfileResponse.parse(await again.json()).profile?.fields).toEqual(alone);
  });

  test("PUT /profile refuses a guild whose school is not named, and a school or a guild off the lists (#677)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const withFields = (fields: Record<string, unknown>) => ({
      ...update,
      fields: { ...update.fields, ...fields },
    });
    const refused = [
      withFields({ guild: ["aalto_fyysikkokilta"] }),
      withFields({ university: ["hanken"], guild: ["aalto_fyysikkokilta"] }),
      withFields({ university: ["hanken"], guild: ["hanken_shs", "aalto_other"] }),
      // Only the capital area's ten (ADR-019 §6).
      withFields({ university: ["tampere"] }),
      withFields({ university: ["aalto", "aalto"] }),
      withFields({ university: "aalto" }),
      withFields({ university: [] }),
      // Left off the lists on purpose: a doctoral association, a nation, and Queerpolia.
      withFields({ university: ["aalto"], guild: ["aalto_aallonhuiput"] }),
      withFields({ university: ["helsinki"], guild: ["helsinki_wiipurilainen_osakunta"] }),
      withFields({ university: ["metropolia"], guild: ["metropolia_queerpolia"] }),
      // No guild is written in (#677): only its id from the list.
      withFields({ university: ["aalto"], guild: ["Fyysikkokilta"] }),
      withFields({ university: ["aalto"], guild: ["aalto_other", "aalto_other"] }),
      withFields({ university: ["aalto"], guild: [] }),
    ];
    for (const body of refused) {
      const response = await put(app, a.headers, body);
      expect(response.status, JSON.stringify(body.fields)).toBe(400);
      expect(await errorCode(response)).toBe("validation_failed");
    }
    const { rows } = await ctx.client.query("SELECT 1 FROM profile WHERE account_id = $1", [
      a.accountId,
    ]);
    expect(rows).toHaveLength(0);
  });

  test("the card carries a guild alone when its school is hidden, and a school alone when its guild is (#677)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const fields = {
      ...update.fields,
      university: ["helsinki"],
      guild: ["helsinki_tko_aly", "helsinki_other"],
    };
    const cardWith = async (hiddenFields: string[]) => {
      const saved = await put(app, a.headers, { ...update, fields, hiddenFields });
      expect(saved.status).toBe(200);
      expect(ProfileResponse.parse(await saved.json()).profile?.fields).toEqual(fields);
      const preview = await app.request("/profile/card", { headers: a.headers });
      return CardPreviewResponse.parse(await preview.json()).card?.fields;
    };
    expect(await cardWith(["university"])).toEqual({ ...update.fields, guild: fields.guild });
    expect(await cardWith(["guild"])).toEqual({
      ...update.fields,
      university: fields.university,
    });
    expect(await cardWith(["university", "guild"])).toEqual(update.fields);
    expect(await cardWith([])).toEqual(fields);
  });

  test("the name of a school abroad is on the card with its school, and hidden with it (#960)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const fields = {
      ...update.fields,
      university: ["aalto", "abroad"],
      universityAbroad: "Tartu Ülikool",
    };
    const cardWith = async (hiddenFields: string[]) => {
      const saved = await put(app, a.headers, { ...update, fields, hiddenFields });
      expect(saved.status).toBe(200);
      expect(ProfileResponse.parse(await saved.json()).profile?.fields).toEqual(fields);
      const preview = await app.request("/profile/card", { headers: a.headers });
      return CardPreviewResponse.parse(await preview.json()).card?.fields;
    };
    expect(await cardWith([])).toEqual(fields);
    expect(await cardWith(["university"])).toEqual(update.fields);
  });

  test.for([
    [
      "contact details",
      { university: ["abroad"], universityAbroad: "Tartu, @aino.k on Instagram" },
    ],
    ["a name past 60 characters", { university: ["abroad"], universityAbroad: "x".repeat(61) }],
    ["a name of spaces", { university: ["abroad"], universityAbroad: "   " }],
    ["a name with no school", { universityAbroad: "Tartu" }],
    [
      "a name with a school that is not abroad",
      { university: ["aalto"], universityAbroad: "Tartu" },
    ],
  ] as const)(
    "PUT /profile refuses %s for a school abroad and stores nothing (#960)",
    async ([what, fields], { ctx }) => {
      const { app, logs } = await appWith(ctx);
      const a = await signedInAccount(ctx.client);
      const response = await put(app, a.headers, {
        ...update,
        fields: { ...update.fields, ...fields },
      });
      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
        what === "contact details" ? "text_contact_details" : "validation_failed",
      );
      const { rows } = await ctx.client.query("SELECT 1 FROM profile WHERE account_id = $1", [
        a.accountId,
      ]);
      expect(rows).toHaveLength(0);
      // What was typed reaches no log line.
      expect(JSON.stringify(logs())).not.toContain("Tartu");
    },
  );

  test("a typed hobby takes the place of Something else on the card, and is hidden with the hobbies (#958)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const cardWith = async (hobbies: ProfileUpdate["fields"], hiddenFields: string[] = []) => {
      const fields = { ...update.fields, ...hobbies };
      const saved = await put(app, a.headers, { ...update, fields, hiddenFields });
      expect(saved.status).toBe(200);
      // The profile keeps the answer as it was given; only the card leaves some of it out.
      expect(ProfileResponse.parse(await saved.json()).profile?.fields).toEqual(fields);
      const preview = await app.request("/profile/card", { headers: a.headers });
      return CardPreviewResponse.parse(await preview.json()).card?.fields;
    };
    const typed = { hobbies: ["yoga", "other"], hobbyOther: "Keinukiikkuri" } as const;
    expect(await cardWith({ ...typed, hobbies: [...typed.hobbies] })).toEqual({
      ...update.fields,
      ...typed,
    });
    expect(await cardWith({ hobbies: ["other"], hobbyOther: "Keinukiikkuri" })).toEqual({
      ...update.fields,
      hobbies: ["other"],
      hobbyOther: "Keinukiikkuri",
    });
    expect(await cardWith({ ...typed, hobbies: [...typed.hobbies] }, ["hobbies"])).toEqual(
      update.fields,
    );
    // Nothing typed yet: Something else says nothing, and alone it leaves no hobby at all.
    expect(await cardWith({ hobbies: ["yoga", "other"] })).toEqual({
      ...update.fields,
      hobbies: ["yoga"],
    });
    expect(await cardWith({ hobbies: ["other"] })).toEqual(update.fields);
    expect((await exportOf(app, a.headers)).profile?.fields).toMatchObject({ hobbies: ["other"] });
  });

  test("PUT /profile keeps a typed interest with a capital, and a read gives one to what was stored without (#973)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const fields = { ...update.fields, hobbies: ["other"], hobbyOther: "keinukiikkuri" };
    const saved = await put(app, a.headers, { ...update, fields });
    expect(saved.status).toBe(200);
    const stored = async () => {
      const { rows } = await ctx.client.query<{ typed: string }>(
        "SELECT fields->>'hobbyOther' AS typed FROM profile WHERE account_id = $1",
        [a.accountId],
      );
      return rows[0]?.typed;
    };
    expect(await stored()).toBe("Keinukiikkuri");
    await ctx.client.query(
      `UPDATE profile SET fields = jsonb_set(fields, '{hobbyOther}', '"ratapölkyt"') WHERE account_id = $1`,
      [a.accountId],
    );
    expect(await stored()).toBe("ratapölkyt");
    const read = await app.request("/profile", { headers: a.headers });
    expect(await read.json()).toMatchObject({
      profile: { fields: { hobbyOther: "Ratapölkyt" } },
    });
  });

  test("PUT /profile takes ten interests, and refuses an eleventh and stores nothing (#973)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const having = (count: number) => ({
      ...update,
      fields: { ...update.fields, hobbies: HOBBIES.slice(0, count) },
    });
    const refused = await put(app, a.headers, having(HOBBIES_MAX + 1));
    expect(refused.status).toBe(400);
    expect(await errorCode(refused)).toBe("validation_failed");
    const { rows } = await ctx.client.query("SELECT 1 FROM profile WHERE account_id = $1", [
      a.accountId,
    ]);
    expect(rows).toHaveLength(0);
    const taken = await put(app, a.headers, having(HOBBIES_MAX));
    expect(taken.status).toBe(200);
    expect(await taken.json()).toMatchObject({
      profile: { fields: { hobbies: HOBBIES.slice(0, HOBBIES_MAX) } },
    });
  });

  test.for([
    ["a phone number", "Call me 040 1234567", "text_contact_details"],
    ["a link", "See keinu.fi/aino", "text_contact_details"],
    ["a handle", "@aino.keinu", "text_contact_details"],
    ["the name of a messenger with a handle", "aino_k on Instagram", "text_contact_details"],
    ["words past 40 characters", "x".repeat(41), "validation_failed"],
    ["words of spaces", "   ", "validation_failed"],
  ] as const)(
    "PUT /profile refuses %s for a typed hobby and stores nothing (#958)",
    async ([, hobbyOther, code], { ctx }) => {
      const { app, logs } = await appWith(ctx);
      const a = await signedInAccount(ctx.client);
      const response = await put(app, a.headers, {
        ...update,
        fields: { ...update.fields, hobbies: ["other"], hobbyOther },
      });
      expect(response.status).toBe(400);
      expect(await errorCode(response)).toBe(code);
      const { rows } = await ctx.client.query("SELECT 1 FROM profile WHERE account_id = $1", [
        a.accountId,
      ]);
      expect(rows).toHaveLength(0);
      // What was typed reaches no log line.
      if (hobbyOther.trim() !== "") expect(JSON.stringify(logs())).not.toContain(hobbyOther);
    },
  );

  test.for([
    ["with no hobby", {}],
    ["with hobbies of the list alone", { hobbies: ["yoga"] }],
  ] as const)("PUT /profile refuses a typed hobby %s (#958)", async ([, hobbies], { ctx }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const response = await put(app, a.headers, {
      ...update,
      fields: { ...update.fields, ...hobbies, hobbyOther: "Keinukiikkuri" },
    });
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe("validation_failed");
  });

  test("the card says Prefer not to say as any answer, and no word for a gender that adds nothing to it (the maintainer, 01/01/2027)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    await ctx.client.query("UPDATE account SET gender = 'non_binary' WHERE id = $1", [a.accountId]);
    const cardWith = async (answers: ProfileUpdate["fields"], hiddenFields: HiddenField[] = []) => {
      const fields = { ...update.fields, ...answers };
      const saved = await put(app, a.headers, { ...update, fields, hiddenFields });
      expect(saved.status).toBe(200);
      expect(ProfileResponse.parse(await saved.json()).profile?.fields).toEqual(fields);
      const preview = await app.request("/profile/card", { headers: a.headers });
      return CardPreviewResponse.parse(await preview.json()).card?.fields;
    };
    const untold = { smoking: "prefer_not_to_say", hasKids: "prefer_not_to_say" } as const;
    expect(await cardWith(untold)).toEqual({ ...update.fields, ...untold });
    // Kept off the card by its box, as any other answer is.
    const { smoking: _smoking, ...rest } = update.fields;
    expect(await cardWith(untold, ["smoking"])).toEqual({
      ...rest,
      hasKids: "prefer_not_to_say",
    });
    expect(await cardWith({ identityLabel: ["agender", "other", "questioning"] })).toEqual({
      ...update.fields,
      identityLabel: ["agender", "questioning"],
    });
    // "Just non-binary" says what the gender has said already.
    expect(await cardWith({ identityLabel: ["non_binary"] })).toEqual(update.fields);
    expect(await cardWith({ identityLabel: ["other"] })).toEqual(update.fields);
  });

  test("line breaks in one's own words are one space, in what is saved and in what was stored before (the maintainer, 01/01/2027)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const words = (gap: string) => ({
      displayName: `Aino${gap}Maria`,
      bio: `Saunaa${gap}ja järvi.`,
      prompts: [{ key: "sunday", answer: `Pitkä${gap}aamiainen.` }],
    });
    const occupation = (gap: string) => `Sound${gap}engineer`;
    const flat = words(" ");

    const saved = await put(app, a.headers, {
      ...update,
      ...words("\n\n\n"),
      fields: { ...update.fields, occupationTitle: occupation("\r\n") },
    });
    expect(saved.status).toBe(200);
    const { rows } = await ctx.client.query(
      `SELECT display_name AS "displayName", bio, prompts, fields->>'occupationTitle' AS work
         FROM profile WHERE account_id = $1`,
      [a.accountId],
    );
    expect(rows).toEqual([{ ...flat, work: occupation(" ") }]);

    // Rows of before, which no migration touched.
    const { bio, prompts } = words("\n \n");
    await ctx.client.query(
      `UPDATE profile SET bio = $2, prompts = $3::jsonb,
              fields = fields || jsonb_build_object('occupationTitle', $4::text)
        WHERE account_id = $1`,
      [a.accountId, bio, JSON.stringify(prompts), occupation("\n")],
    );
    // The raw answers: the contract would take the breaks out by itself.
    const read = async (path: string) =>
      (await (await app.request(path, { headers: a.headers })).json()) as Record<string, unknown>;
    const expected = {
      bio: flat.bio,
      prompts: flat.prompts,
      fields: { occupationTitle: occupation(" ") },
    };
    expect((await read("/profile")).profile).toMatchObject(expected);
    expect((await read("/profile/card")).card).toMatchObject(expected);
    expect((await exportOf(app, a.headers)).profile).toMatchObject(expected);
  });

  test("PUT /profile takes a height from 90 to 260 cm, both ends included (#287)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    for (const height of [90, 260]) {
      const saved = await put(app, a.headers, { ...update, fields: { ...update.fields, height } });
      expect(saved.status, String(height)).toBe(200);
      expect(ProfileResponse.parse(await saved.json()).profile?.fields.height).toBe(height);
    }
  });

  const answers = (many: number) =>
    PROMPT_KEYS.slice(0, many).map((key) => ({ key, answer: `Answer to ${key}.` }));

  test("PUT /profile keeps three answered questions once they are there, and takes six at most (#891)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const stored = async () =>
      ProfileResponse.parse(
        await (await app.request("/profile", { headers: a.headers })).json(),
      ).profile?.prompts.map((prompt) => prompt.key);
    // Up to three, in any order and back: a profile without them is only not shown.
    for (const many of [0, 2, 1, 0]) {
      const saved = await put(app, a.headers, { ...update, prompts: answers(many) });
      expect(saved.status, String(many)).toBe(200);
      expect(ProfileResponse.parse(await saved.json()).completeness.missing).toContain("prompts");
    }
    const three = await put(app, a.headers, { ...update, prompts: answers(3) });
    expect(ProfileResponse.parse(await three.json()).completeness.missing).not.toContain("prompts");
    for (const many of [2, 1, 0]) {
      const refused = await put(app, a.headers, {
        ...update,
        displayName: "Another name",
        prompts: answers(many),
      });
      expect(refused.status, String(many)).toBe(409);
      expect(await errorCode(refused)).toBe("prompts_too_few");
    }
    // Nothing of a refused save stays, the name beside the questions neither.
    expect(await stored()).toEqual(PROMPT_KEYS.slice(0, 3));
    // Another question in one's place is no fewer, and there is room for six.
    const swapped = await put(app, a.headers, { ...update, prompts: answers(4).slice(1) });
    expect(swapped.status).toBe(200);
    expect((await put(app, a.headers, { ...update, prompts: answers(6) })).status).toBe(200);
    const seven = await put(app, a.headers, { ...update, prompts: answers(7) });
    expect(seven.status).toBe(400);
    expect(await errorCode(seven)).toBe("validation_failed");
    expect(await stored()).toEqual(PROMPT_KEYS.slice(0, 6));
    expect((await put(app, a.headers, { ...update, prompts: answers(3) })).status).toBe(200);
  });

  test("PUT /profile refuses text that carries contact details", async ({ ctx }) => {
    const { app, logs } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    for (const body of [
      { ...update, displayName: "@aino" },
      { ...update, bio: "Write to aino@example.com please" },
      { ...update, fields: { ...update.fields, occupationTitle: "Nokia, 040 1234567" } },
      { ...update, prompts: [{ key: "ask_me", answer: "Ask me on instagram" }] },
    ]) {
      const response = await put(app, a.headers, body);
      expect(response.status).toBe(400);
      expect(await errorCode(response)).toBe("text_contact_details");
    }
    const { rows } = await ctx.client.query("SELECT 1 FROM profile WHERE account_id = $1", [
      a.accountId,
    ]);
    expect(rows).toHaveLength(0);
    // The refusal names the field and the kind; the text itself reaches no log line.
    expect(JSON.stringify(logs())).not.toContain("aino@example.com");
    expect(JSON.stringify(logs())).not.toContain("040 1234567");
  });

  test("PUT /profile refuses a politics or religion answer without the consent of the current wording, and stores both with it", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const answered = { ...update, fields: { ...update.fields, politics: ["vihr", "vas"] } };
    // No consent row, then a row for an older wording: both read as none (ADR-019 §4, #204).
    const none = await put(app, a.headers, answered);
    expect(none.status).toBe(403);
    // The detail (the fields, the current version) goes to the log, never the body (lib/errors.ts).
    expect(await errorCode(none)).toBe("consent_required");
    await ctx.client.query(
      "INSERT INTO consent (account_id, kind, version, locale_shown, given_at) VALUES ($1, 'special_category', '2026-01-older', 'fi', now())",
      [a.accountId],
    );
    const stale = await put(app, a.headers, answered);
    expect(stale.status).toBe(403);
    expect(await errorCode(stale)).toBe("consent_required");
    const { rows: nothing } = await ctx.client.query(
      "SELECT 1 FROM profile WHERE account_id = $1",
      [a.accountId],
    );
    expect(nothing).toHaveLength(0);
    // The consent is given where it is given: the seeks step's route, never the document.
    const given = await app.request("/consents", {
      method: "POST",
      headers: { ...a.headers, "content-type": "application/json" },
      body: JSON.stringify({
        kind: "special_category",
        version: SPECIAL_CATEGORY_CONSENT_VERSION,
        locale: "fi",
      }),
    });
    expect(given.ok).toBe(true);
    const saved = await put(app, a.headers, {
      ...answered,
      fields: { ...answered.fields, religion: "agnostic" },
    });
    expect(saved.status).toBe(200);
    const stored = ProfileResponse.parse(await saved.json());
    expect(stored.profile?.fields).toMatchObject({
      politics: ["vihr", "vas"],
      religion: "agnostic",
    });
    // The document echoes the consent row, never a copy of its own.
    expect(stored.profile?.specialCategoryConsent?.version).toBe(SPECIAL_CATEGORY_CONSENT_VERSION);
    // Off the card until its owner says otherwise, then on it as an answered info field is (#960).
    const onCard = async () =>
      CardPreviewResponse.parse(
        await (await app.request("/profile/card", { headers: a.headers })).json(),
      ).card?.fields;
    expect(await onCard()).toEqual(onTheCard);
    const sensitive = { politics: ["vihr", "vas"], religion: "agnostic" };
    const shown = await put(app, a.headers, {
      ...answered,
      fields: { ...answered.fields, ...sensitive },
      hiddenFields: [],
    });
    expect(shown.status).toBe(200);
    expect(await onCard()).toEqual({ ...update.fields, ...sensitive });
  });

  test("PUT /profile refuses a consent in the body: the consent is the consent routes' (ADR-019 §4)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const response = await put(app, a.headers, {
      ...update,
      specialCategoryConsent: { version: SPECIAL_CATEGORY_CONSENT_VERSION },
    });
    expect(response.status).toBe(400);
    const { rows } = await ctx.client.query("SELECT 1 FROM profile WHERE account_id = $1", [
      a.accountId,
    ]);
    expect(rows).toHaveLength(0);
  });

  test("the card leaves a soft value and a setting on the profile, and the field of study the person hides", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const saved = await put(app, a.headers, {
      ...update,
      fields: {
        ...update.fields,
        education: "kandi",
        drinking: "monthly_or_less",
        drugsAttitude: "not_ok",
        field: ["tech"],
        hideFromField: true,
      },
    });
    expect(saved.status).toBe(200);
    expect(ProfileResponse.parse(await saved.json()).profile?.fields).toMatchObject({
      education: "kandi",
      drinking: "monthly_or_less",
      drugsAttitude: "not_ok",
      field: ["tech"],
      hideFromField: true,
    });
    const preview = await app.request("/profile/card", { headers: a.headers });
    const card = CardPreviewResponse.parse(await preview.json()).card;
    expect(card?.fields).toEqual(onTheCard);
    // The owner previews without what both answered: there is nobody on the other side.
    expect(card?.shared).toEqual({ hobbies: [], languages: [], university: [], guild: [] });
  });

  test("a hidden answer stays on the profile and leaves the card, and nothing else moves (#515)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const fields = { ...update.fields, hobbies: ["yoga"] };
    await put(app, a.headers, { ...update, fields, hiddenFields: [] });
    const before = await app.request("/profile/card", { headers: a.headers });

    const saved = await put(app, a.headers, {
      ...update,
      fields,
      hiddenFields: ["hobbies", "smoking"],
    });

    expect(saved.status).toBe(200);
    const after = ProfileResponse.parse(await saved.json());
    expect(after.profile?.fields).toEqual(fields);
    expect(after.profile?.hiddenFields).toEqual(["hobbies", "smoking"]);
    const read = await app.request("/profile", { headers: a.headers });
    expect(ProfileResponse.parse(await read.json()).profile?.hiddenFields).toEqual([
      "hobbies",
      "smoking",
    ]);
    const preview = CardPreviewResponse.parse(
      await (await app.request("/profile/card", { headers: a.headers })).json(),
    );
    const { smoking: __, ...without } = update.fields;
    expect(preview.card?.fields).toEqual(without);
    expect(preview.completeness).toEqual(
      CardPreviewResponse.parse(await before.json()).completeness,
    );
    // The set is the owner's: it is not on the card, under any name.
    expect(JSON.stringify(preview.card)).not.toContain("hiddenFields");
  });

  test("a first save hides what starts off the card, a later one that names none keeps them, and an empty list shows them again (#515, #958)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const hiddenOf = async (response: Response) =>
      ProfileResponse.parse(await response.json()).profile?.hiddenFields;
    // A first save without the key: nobody has chosen to show these.
    expect(await hiddenOf(await put(app, a.headers, update))).toEqual([...STARTS_OFF_CARD]);
    await put(app, a.headers, { ...update, hiddenFields: ["languages"] });

    // An app from before the key must not put a hidden answer back on a card.
    expect(await hiddenOf(await put(app, a.headers, update))).toEqual(["languages"]);

    expect(await hiddenOf(await put(app, a.headers, { ...update, hiddenFields: [] }))).toEqual([]);
    expect(await hiddenOf(await put(app, a.headers, update))).toEqual([]);

    // A first save that names them, an empty list too, is its person's own word.
    const b = await signedInAccount(ctx.client);
    expect(await hiddenOf(await put(app, b.headers, { ...update, hiddenFields: [] }))).toEqual([]);
  });

  test("an app from before the education had a box keeps it off the card, whatever it names (#958)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const { educationBox: _, ...old } = update;
    const hiddenOf = async (body: unknown) =>
      ProfileResponse.parse(await (await put(app, a.headers, body)).json()).profile?.hiddenFields;
    // Its first save names all that it knew to hide, and it says "Never on your card" of this one.
    expect(await hiddenOf({ ...old, hiddenFields: ["religion", "politics"] })).toEqual([
      "religion",
      "politics",
      "education",
    ]);
    // Shown from a newer app, and hidden again by an older one's save.
    expect(await hiddenOf({ ...update, hiddenFields: ["religion"] })).toEqual(["religion"]);
    expect(await hiddenOf(old)).toEqual(["religion"]);
    expect(await hiddenOf({ ...old, hiddenFields: [] })).toEqual(["education"]);
    // Named by it all the same, it is there once.
    expect(await hiddenOf({ ...old, hiddenFields: ["education"] })).toEqual(["education"]);
  });

  test.for([
    [
      "both",
      { hasKids: "prefer_not_to_say", smoking: "prefer_not_to_say" },
      ["hasKids", "smoking"],
    ],
    ["the kids alone", { hasKids: "prefer_not_to_say", smoking: "never" }, ["hasKids"]],
    ["smoking alone", { hasKids: "no", smoking: "prefer_not_to_say" }, ["smoking"]],
    ["neither", { hasKids: "no", smoking: "never" }, []],
  ] as const)(
    "an app that says a refusal to say isn't on the card keeps it off: %s (#973)",
    async ([, refused, off], { ctx }) => {
      const { app } = await appWith(ctx);
      const a = await signedInAccount(ctx.client);
      const { refusalBox: _, ...old } = { ...update, fields: { ...update.fields, ...refused } };
      const hiddenOf = async (body: unknown) =>
        ProfileResponse.parse(await (await put(app, a.headers, body)).json()).profile?.hiddenFields;
      expect(await hiddenOf({ ...old, hiddenFields: ["religion"] })).toEqual(["religion", ...off]);
      // Named by it all the same, each is there once.
      expect(await hiddenOf({ ...old, hiddenFields: ["smoking", "hasKids"] })).toEqual([
        "smoking",
        "hasKids",
      ]);
      // An app with the box says for itself.
      expect(await hiddenOf({ ...old, refusalBox: true, hiddenFields: [] })).toEqual([]);
    },
  );

  test.for([
    ["a soft field, which no card carries", ["drinking"]],
    ["the views on drug use, which no card carries either", ["drugsAttitude"]],
    ["a setting", ["hideFromField"]],
    ["the name of a school abroad, which goes with its school", ["universityAbroad"]],
    ["a typed hobby, which goes with the hobbies", ["hobbyOther"]],
    ["what is no field, however a card needs it", ["displayName"]],
    ["the gender", ["gender"]],
    ["the wrong type", ["smoking", 7]],
    ["no list", "smoking"],
    ["null", null],
    ["more than a card carries", Array(HiddenField.options.length + 1).fill("smoking")],
  ] as const)("PUT /profile refuses to hide %s (#515)", async ([, hiddenFields], { ctx }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const response = await put(app, a.headers, { ...update, hiddenFields });
    expect(response.status).toBe(400);
    const { rows } = await ctx.client.query("SELECT 1 FROM profile WHERE account_id = $1", [
      a.accountId,
    ]);
    expect(rows).toHaveLength(0);
  });

  test("PUT /profile takes every field a card carries as hidden, up to all of them, and leaves the height on it (#515, #960)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    // An app from before 31/12/2026 still sends the height among them.
    expect(HiddenField.options).toContain("height");
    const saved = await put(app, a.headers, { ...update, hiddenFields: [...HiddenField.options] });
    expect(saved.status).toBe(200);
    expect(ProfileResponse.parse(await saved.json()).profile?.hiddenFields).toEqual([
      ...HIDDEN_FIELD_KEYS,
    ]);
    const { rows } = await ctx.client.query<{ hidden: string[] }>(
      "SELECT hidden_fields AS hidden FROM profile WHERE account_id = $1",
      [a.accountId],
    );
    expect(rows[0]?.hidden).toEqual([...HIDDEN_FIELD_KEYS]);
    const preview = await app.request("/profile/card", { headers: a.headers });
    expect(CardPreviewResponse.parse(await preview.json()).card?.fields).toEqual({
      height: update.fields.height,
    });
  });

  test("a stored key the card no longer carries hides nothing and costs nothing else (#515)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    await put(app, a.headers, { ...update, hiddenFields: ["languages"] });
    await ctx.client.query(
      "UPDATE profile SET hidden_fields = '{drinking,height,languages}' WHERE account_id = $1",
      [a.accountId],
    );
    const read = await app.request("/profile", { headers: a.headers });
    expect(ProfileResponse.parse(await read.json()).profile?.hiddenFields).toEqual(["languages"]);
  });

  test("the card carries every answered info and hard field, nothing soft or hidden, and no key beyond the contract", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    // One answer on every field of the registry, whatever its kind.
    const everything: Record<string, unknown> = {};
    for (const key of PROFILE_FIELD_KEYS) {
      const spec = PROFILE_FIELDS[key];
      everything[key] =
        spec.kind === "single"
          ? spec.options[0]
          : spec.kind === "multi"
            ? [spec.options[0]]
            : spec.kind === "number"
              ? spec.min
              : spec.kind === "text"
                ? "Architect"
                : true;
    }
    await app.request("/consents", {
      method: "POST",
      headers: { ...a.headers, "content-type": "application/json" },
      body: JSON.stringify({
        kind: "special_category",
        version: SPECIAL_CATEGORY_CONSENT_VERSION,
        locale: "fi",
      }),
    });
    // The name of a school abroad goes with that school alone.
    everything.university = ["abroad"];
    delete everything.guild;
    // And a typed hobby with "Something else" among them.
    everything.hobbies = ["other"];
    const saved = await put(app, a.headers, { ...update, fields: everything, hiddenFields: [] });
    expect(saved.status).toBe(200);
    const preview = await app.request("/profile/card", { headers: a.headers });
    const card = CardPreviewResponse.parse(await preview.json()).card;
    const onCard = Object.keys(card?.fields ?? {}).sort();
    // The info and hard fields (ADR-019 §2), less the field of study behind the hide-from-field setting.
    expect(onCard).toEqual(
      CARD_FIELD_KEYS.filter((key) => key !== "field" && key !== "guild").sort(),
    );
    for (const key of onCard) {
      const role = PROFILE_FIELDS[key as (typeof PROFILE_FIELD_KEYS)[number]].role;
      expect(["info", "hard"]).toContain(role);
    }
    // Nothing about anyone else and no count of anything (rules/schema.md).
    expect(Object.keys(card ?? {}).sort()).toEqual([
      "accountId",
      "age",
      "bio",
      "displayName",
      "fields",
      "gender",
      "photos",
      "place",
      "prompts",
      "shared",
      "voice",
    ]);
  });

  test.for(["pending", "queued", "approved", "rejected"] as const)(
    "the card has a voice answer once it is approved alone (ADR-086): %s",
    async (state, { ctx }) => {
      const { app } = await appWith(ctx);
      const a = await signedInAccount(ctx.client);
      await approvedPhotos(ctx, app, a.headers, 1);
      await put(app, a.headers, update);
      const id = await voiceIn(ctx.client, a.accountId, state, { question: "my_dialect" });
      const preview = await app.request("/profile/card", { headers: a.headers });
      const { card } = CardPreviewResponse.parse(await preview.json());
      expect(card?.displayName).toBe("Aino");
      expect(card?.voice).toEqual(
        state === "approved" ? { id, question: "my_dialect", durationMs: 12_000 } : null,
      );
    },
  );

  it("the consent gate refuses a special-category value unless the current wording's consent is on record", () => {
    const fields = { ...update.fields, religion: "agnostic" } as ProfileUpdate["fields"];
    expect(consentMissingFor(fields, false, {}, ["religion"])).toEqual(["religion"]);
    expect(consentMissingFor(fields, true, {}, ["religion"])).toEqual([]);
    expect(consentMissingFor(update.fields, false, {}, ["religion"])).toEqual([]);
    // The registry's own special fields by default, in its order.
    expect(consentMissingFor({ ...fields, politics: ["none_of_them"] }, false)).toEqual([
      "politics",
      "religion",
    ]);
    expect(consentMissingFor(update.fields, false)).toEqual([]);
    // The stored value sent back is no new answer (#960); another one is.
    const stored = { religion: "agnostic", politics: ["vihr"] } as ProfileUpdate["fields"];
    expect(consentMissingFor({ ...stored }, false, stored)).toEqual([]);
    expect(consentMissingFor({ ...stored, religion: "muslim" }, false, stored)).toEqual([
      "religion",
    ]);
    expect(consentMissingFor({ ...stored, politics: ["vihr", "vas"] }, false, stored)).toEqual([
      "politics",
    ]);
  });

  test("PUT /profile under the consent of an older wording keeps the sensitive answers sent back as they were, takes one away, and refuses a new one (#960)", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await consentedAccount(ctx.client);
    const sensitive = { religion: "agnostic", politics: ["vihr"] } as const;
    const answered = { ...update, fields: { ...update.fields, ...sensitive } };
    expect((await put(app, a.headers, answered)).status).toBe(200);
    await ctx.client.query(
      "UPDATE consent SET version = '2026-01-older' WHERE account_id = $1 AND kind = 'special_category'",
      [a.accountId],
    );
    const stored = async () =>
      (
        await ctx.client.query<{ bio: string; religion: string | null; politics: string[] | null }>(
          "SELECT bio, fields->>'religion' AS religion, fields->'politics' AS politics FROM profile WHERE account_id = $1",
          [a.accountId],
        )
      ).rows[0];

    expect((await put(app, a.headers, { ...answered, bio: "Changed." })).status).toBe(200);
    expect(await stored()).toEqual({ bio: "Changed.", religion: "agnostic", politics: ["vihr"] });

    for (const changed of [{ religion: "muslim" }, { politics: ["vihr", "vas"] }]) {
      const refused = await put(app, a.headers, {
        ...answered,
        fields: { ...answered.fields, ...changed },
      });
      expect(refused.status).toBe(403);
      expect(await errorCode(refused)).toBe("consent_required");
    }
    expect(await stored()).toEqual({ bio: "Changed.", religion: "agnostic", politics: ["vihr"] });

    const { religion: _gone, ...rest } = answered.fields;
    expect((await put(app, a.headers, { ...answered, fields: rest })).status).toBe(200);
    expect(await stored()).toMatchObject({ religion: null, politics: ["vihr"] });
    // Taken back is gone: the same answer once more is a new one.
    expect((await put(app, a.headers, answered)).status).toBe(403);
  });

  test("unauthenticated: 401 on every profile route", async ({ ctx }) => {
    const { app } = await appWith(ctx);
    expect((await app.request("/profile")).status).toBe(401);
    expect((await app.request("/profile", { method: "PUT" })).status).toBe(401);
    expect((await app.request("/profile/card")).status).toBe(401);
  });

  test("wrong user: the profile and the card are the caller's, never another account's", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client, "a");
    const b = await signedInAccount(ctx.client, "b");
    expect((await put(app, a.headers, update)).status).toBe(200);
    // B reads nothing of A's.
    const theirs = ProfileResponse.parse(
      await (await app.request("/profile", { headers: b.headers })).json(),
    );
    expect(theirs.profile).toBeNull();
    expect(
      CardPreviewResponse.parse(
        await (await app.request("/profile/card", { headers: b.headers })).json(),
      ).card,
    ).toBeNull();
    // B's save writes B's row and leaves A's as it was.
    expect((await put(app, b.headers, { ...update, displayName: "Bea" })).status).toBe(200);
    const hers = ProfileResponse.parse(
      await (await app.request("/profile", { headers: a.headers })).json(),
    );
    expect(hers.profile?.displayName).toBe("Aino");
    const card = CardPreviewResponse.parse(
      await (await app.request("/profile/card", { headers: b.headers })).json(),
    );
    expect(card.card?.displayName).toBe("Bea");
    expect(card.card?.accountId).toBe(b.accountId);
  });

  test("GET /profile/card previews the owner's card with the verified age and approved photos only", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const before = await app.request("/profile/card", { headers: a.headers });
    expect(CardPreviewResponse.parse(await before.json()).card).toBeNull();
    const [approved] = await approvedPhotos(ctx, app, a.headers, 1);
    await upload(app, a.headers, await fixturePng(90, 90)); // stays pending
    await put(app, a.headers, update);
    const response = await app.request("/profile/card", { headers: a.headers });
    expect(response.status).toBe(200);
    const body = CardPreviewResponse.parse(await response.json());
    // signedInAccount registers the account as born 1990-06; the arithmetic is tested against
    // fixed instants in completeness.test.ts, this checks the wiring by the same rule.
    const years = ageInYears(1990, 6, new Date());
    expect(body.card).toMatchObject({
      accountId: a.accountId,
      displayName: "Aino",
      age: { years, verifiedByBank: true },
      fields: onTheCard,
    });
    expect(body.card?.photos.map((p) => p.id)).toEqual([approved]);
    expect(body.card?.place).toBeNull();
    expect(body.completeness.missing).toEqual(["seeks", "photos"]);
    // The pending upload becomes the second approved photo: enough for
    // completeness on photos; the tip for one more is on GET /photos (#287).
    const approveAll = () =>
      ctx.client.query("UPDATE photo SET state = 'approved' WHERE account_id = $1", [a.accountId]);
    await approveAll();
    const preview = async () =>
      CardPreviewResponse.parse(
        await (await app.request("/profile/card", { headers: a.headers })).json(),
      );
    const photoList = async () =>
      PhotoList.parse(await (await app.request("/photos", { headers: a.headers })).json());
    const two = await preview();
    expect(two.card?.photos).toHaveLength(2);
    expect(two.completeness.missing).toEqual(["seeks"]);
    expect((await photoList()).tips).toEqual(["few_photos"]);
    // A third clears it.
    await upload(app, a.headers, await fixturePng(91, 91));
    await approveAll();
    const three = await preview();
    expect(three.card?.photos).toHaveLength(3);
    expect((await photoList()).tips).toEqual([]);
    // A preview records nothing.
    const { rows } = await ctx.client.query("SELECT 1 FROM card_shown WHERE account_id = $1", [
      a.accountId,
    ]);
    expect(rows).toHaveLength(0);
  });

  test("a photo its owner hides is on nobody's card until it is shown again (the maintainer, 28/12/2026)", async ({
    ctx,
  }) => {
    const { app, logger } = await appWith(ctx);
    const viewer = await signedInAccount(ctx.client, "a");
    const owner = await signedInAccount(ctx.client, "b");
    const [first, second, third] = await approvedPhotos(ctx, app, owner.headers, 3);
    await put(app, owner.headers, update);
    const keepBack = async (hidden: boolean) => {
      const answer = await app.request(`/photos/${first}/hidden`, {
        method: "PUT",
        headers: { ...owner.headers, "content-type": "application/json" },
        body: JSON.stringify({ hidden }),
      });
      expect(answer.status).toBe(200);
    };
    // Onboarding (#46) is not here; a reader that says it is done stands in.
    const deps = {
      db: ctx.client,
      logger,
      now: () => new Date(),
      readPreferences: async () => ({ seeks: "everyone", ageWindow: [20, 40] }),
    };
    const cards = async () => {
      const others = await buildCard(deps, {
        viewerAccountId: viewer.accountId,
        subjectAccountId: owner.accountId,
      });
      const own = CardPreviewResponse.parse(
        await (await app.request("/profile/card", { headers: owner.headers })).json(),
      );
      return [others.card, own.card].map((card) => card?.photos.map((photo) => photo.id));
    };
    expect(await cards()).toEqual([
      [first, second, third],
      [first, second, third],
    ]);
    await keepBack(true);
    expect(await cards()).toEqual([
      [second, third],
      [second, third],
    ]);
    await keepBack(false);
    expect(await cards()).toEqual([
      [first, second, third],
      [first, second, third],
    ]);
  });

  test("the card for another viewer: a complete subject is served and recorded, an incomplete or deleted one is not, and the day has a budget", async ({
    ctx,
  }) => {
    const { app, logger } = await appWith(ctx);
    const viewer = await signedInAccount(ctx.client);
    // The viewer's own answers: what both answered is marked on the card (#150).
    await put(app, viewer.headers, {
      ...update,
      fields: { ...update.fields, hobbies: ["yoga", "hiking"] },
    });
    const complete = async (fields: ProfileUpdate["fields"] = {}) => {
      const who = await signedInAccount(ctx.client);
      await approvedPhotos(ctx, app, who.headers, 3);
      await put(app, who.headers, {
        ...update,
        fields: { ...update.fields, ...fields },
        bio: "x".repeat(60),
      });
      return who;
    };
    const b = await complete({ hobbies: ["yoga", "gym"] });
    await ctx.client.query("UPDATE account SET gender = 'woman' WHERE id = $1", [b.accountId]);
    const c = await complete();
    const d = await signedInAccount(ctx.client); // no profile
    // Onboarding (#46) is not here; a reader that says it is done stands in.
    const deps = {
      db: ctx.client,
      logger,
      now: () => new Date(),
      readPreferences: async () => ({ seeks: "everyone", ageWindow: [20, 40] }),
    };
    const first = await buildCard(deps, {
      viewerAccountId: viewer.accountId,
      subjectAccountId: b.accountId,
    });
    expect(first.card?.photos).toHaveLength(3);
    expect(first.card?.bio).toBe("x".repeat(60));
    expect(first.card?.gender).toBe("woman");
    // In the order the subject gave them; never a count.
    expect(first.card?.shared).toEqual({
      hobbies: ["yoga"],
      languages: ["fi", "en"],
      university: [],
      guild: [],
    });
    const shown = await ctx.client.query<{ n: string }>(
      "SELECT count(*) AS n FROM card_shown WHERE account_id = $1",
      [viewer.accountId],
    );
    expect(Number(shown.rows[0]?.n)).toBe(3);
    // The same card again costs nothing more; a second subject is over the budget of one.
    expect(
      (await buildCard(deps, { viewerAccountId: viewer.accountId, subjectAccountId: b.accountId }))
        .card,
    ).toBeTruthy();
    await expect(
      buildCard(deps, { viewerAccountId: viewer.accountId, subjectAccountId: c.accountId }),
    ).rejects.toMatchObject({ status: 429, code: "card_budget_exceeded" });
    const after = await ctx.client.query<{ n: string }>(
      "SELECT count(*) AS n FROM card_shown WHERE account_id = $1",
      [viewer.accountId],
    );
    expect(Number(after.rows[0]?.n)).toBe(3);
    await expect(
      buildCard(deps, { viewerAccountId: viewer.accountId, subjectAccountId: d.accountId }),
    ).rejects.toMatchObject({ status: 404 });
    // A sanction holds at this gate too, and writes nothing.
    await ctx.client.query("UPDATE account SET state = 'shadow_banned' WHERE id = $1", [
      c.accountId,
    ]);
    await withMatchingConfig(ctx.client, { exposure_cards_per_day: 10 });
    await expect(
      buildCard(deps, { viewerAccountId: viewer.accountId, subjectAccountId: c.accountId }),
    ).rejects.toMatchObject({ status: 404 });
    const sanctioned = await ctx.client.query<{ n: string }>(
      "SELECT count(*) AS n FROM card_shown WHERE account_id = $1",
      [viewer.accountId],
    );
    expect(Number(sanctioned.rows[0]?.n)).toBe(3);
    await ctx.client.query("UPDATE account SET state = 'deleted' WHERE id = $1", [b.accountId]);
    await expect(
      buildCard(deps, { viewerAccountId: viewer.accountId, subjectAccountId: b.accountId }),
    ).rejects.toMatchObject({ status: 404 });
  });

  test("another viewer's card leaves out a hidden answer, and the shared marks do not tell it (#515)", async ({
    ctx,
  }) => {
    const { app, logger } = await appWith(ctx);
    const viewer = await signedInAccount(ctx.client);
    const fields = { ...update.fields, hobbies: ["yoga"] } as const;
    await put(app, viewer.headers, { ...update, fields });
    const subject = await signedInAccount(ctx.client);
    await approvedPhotos(ctx, app, subject.headers, 3);
    await put(app, subject.headers, {
      ...update,
      fields,
      bio: "x".repeat(60),
      hiddenFields: ["hobbies", "education"],
    });
    const { card } = await buildCard(
      {
        db: ctx.client,
        logger,
        now: () => new Date(),
        readPreferences: async () => ({ seeks: "everyone", ageWindow: [20, 40] }),
      },
      { viewerAccountId: viewer.accountId, subjectAccountId: subject.accountId },
    );
    expect(card?.fields).toEqual(onTheCard);
    // The languages are on the card, so what both answered is marked as ever.
    expect(card?.shared).toEqual({
      hobbies: [],
      languages: ["fi", "en"],
      university: [],
      guild: [],
    });
  });

  test("another viewer's card marks a school and a guild both named, never another guild, and nothing of a hidden school (#677)", async ({
    ctx,
  }) => {
    const { app, logger } = await appWith(ctx);
    const viewer = await signedInAccount(ctx.client);
    await put(app, viewer.headers, {
      ...update,
      fields: {
        ...update.fields,
        university: ["aalto", "hanken", "laurea"],
        guild: ["aalto_fyysikkokilta", "aalto_other", "hanken_shs"],
      },
    });
    const subject = await signedInAccount(ctx.client);
    await approvedPhotos(ctx, app, subject.headers, 3);
    const fields = {
      ...update.fields,
      university: ["hanken", "metropolia", "aalto"],
      guild: ["aalto_other", "metropolia_other", "aalto_fyysikkokilta", "aalto_arkkitehtikilta"],
    };
    const cardWith = async (hiddenFields: string[]) => {
      const saved = await put(app, subject.headers, {
        ...update,
        fields,
        bio: "x".repeat(60),
        hiddenFields,
      });
      expect(saved.status).toBe(200);
      const { card } = await buildCard(
        {
          db: ctx.client,
          logger,
          now: () => new Date(),
          readPreferences: async () => ({ seeks: "everyone", ageWindow: [20, 40] }),
        },
        { viewerAccountId: viewer.accountId, subjectAccountId: subject.accountId },
      );
      return card;
    };
    const shown = await cardWith([]);
    expect(shown?.fields).toEqual(fields);
    // In the subject's order, and "another guild" of the same school is no shared guild.
    expect(shown?.shared).toEqual({
      hobbies: [],
      languages: ["fi", "en"],
      university: ["hanken", "aalto"],
      guild: ["aalto_fyysikkokilta"],
    });
    const hidden = await cardWith(["university"]);
    expect(hidden?.fields).toEqual({ ...update.fields, guild: fields.guild });
    expect(hidden?.shared).toEqual({
      hobbies: [],
      languages: ["fi", "en"],
      university: [],
      guild: ["aalto_fyysikkokilta"],
    });
    const neither = await cardWith(["university", "guild"]);
    expect(neither?.fields).toEqual(update.fields);
    expect(neither?.shared).toEqual({
      hobbies: [],
      languages: ["fi", "en"],
      university: [],
      guild: [],
    });
  });

  test("erasing the account deletes the profile, and the export carries it until then", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    await put(app, a.headers, {
      ...update,
      fields: { ...update.fields, university: ["abroad"], universityAbroad: "Tartu Ülikool" },
      hiddenFields: ["languages"],
    });
    const exported = await exportOf(app, a.headers);
    expect(JSON.stringify(exported.profile)).toContain("Tartu Ülikool");
    expect(exported.profile?.displayName).toBe("Aino");
    expect(exported.profile?.hiddenFields).toEqual(["languages"]);
    const deleted = await app.request("/account/delete", {
      method: "POST",
      headers: { ...a.headers, "content-type": "application/json" },
      body: JSON.stringify({ confirm: true }),
    });
    expect(deleted.status).toBe(204);
    const { rows } = await ctx.client.query("SELECT 1 FROM profile WHERE account_id = $1", [
      a.accountId,
    ]);
    expect(rows).toHaveLength(0);
  });
});

describe("the profile routes' remaining branches", () => {
  async function refusedCallers(ctx: TestContext) {
    const ended = await signedInAccount(ctx.client);
    await ctx.client.query("UPDATE session SET revoked_at = now() WHERE id = $1", [
      ended.sessionId,
    ]);
    const expired = await signedInAccount(ctx.client);
    await ctx.client.query(
      "UPDATE session SET access_expires_at = now() - interval '1 minute' WHERE id = $1",
      [expired.sessionId],
    );
    return [
      ["a malformed token", { authorization: "Bearer x" }, "unauthenticated"],
      ["a token nobody issued", { authorization: `Bearer ${"E".repeat(43)}` }, "unauthenticated"],
      ["an ended session", ended.headers, "session_revoked"],
      ["an expired access token", expired.headers, "session_expired"],
    ] as const;
  }

  test("every refused caller gets its own code on the profile, its save and the card, and nothing is written", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    for (const [what, headers, code] of await refusedCallers(ctx)) {
      for (const res of [
        await app.request("/profile", { headers }),
        await put(app, headers, update),
        await app.request("/profile/card", { headers }),
      ]) {
        expect(res.status, what).toBe(401);
        expect(await errorCode(res), what).toBe(code);
      }
    }
    const { rows } = await ctx.client.query("SELECT count(*) AS n FROM profile");
    expect(Number(rows[0]?.n)).toBe(0);
  });

  test("a save by an account erased after the guard is a 404 and writes no profile", async ({
    ctx,
  }) => {
    const me = await signedInAccount(ctx.client);
    let erased = false;
    const db = {
      async query(text: string, values?: unknown[]) {
        if (
          !erased &&
          text.startsWith("SELECT id FROM account WHERE id = $1 AND state <> 'deleted' FOR UPDATE")
        ) {
          erased = true;
          await ctx.client.query(
            "UPDATE account SET state = 'deleted', deleted_at = now() WHERE id = $1",
            [me.accountId],
          );
        }
        return ctx.client.query(text, values);
      },
    } as Queryable;
    await withMatchingConfig(ctx.client, { max_photos: 3 });
    const { logger, lines } = await captureLogger();
    const app = createApp({ config: testConfig(), logger, db });
    const res = await put(app, me.headers, update);
    expect(res.status).toBe(404);
    expect(await errorCode(res)).toBe("not_found");
    const { rows } = await ctx.client.query("SELECT 1 FROM profile WHERE account_id = $1", [
      me.accountId,
    ]);
    expect(rows).toEqual([]);
    expect(lines().some((l) => l.msg === "profile saved")).toBe(false);
  });

  test("the owner's card before the first save is null, with everything still missing", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const me = await signedInAccount(ctx.client);
    const res = await app.request("/profile/card", { headers: me.headers });
    expect(res.status).toBe(200);
    expect(CardPreviewResponse.parse(await res.json())).toEqual({
      card: null,
      completeness: {
        complete: false,
        missing: CompletenessItem.options.filter((item) => item !== "age_window"),
      },
    });
  });
});
