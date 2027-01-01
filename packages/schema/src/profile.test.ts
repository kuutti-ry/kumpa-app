import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { GUILD_OPTIONS } from "./guilds.ts";
import {
  BIO_MAX,
  CardPreviewResponse,
  Completeness,
  DISPLAY_NAME_MAX,
  FIELDS_FOR_COMPLETENESS,
  fieldAnswered,
  PROMPTS_FOR_COMPLETENESS,
  PROMPTS_MAX,
  ProfileCard,
  ProfileDocument,
  ProfileResponse,
  ProfileUpdate,
  PromptAnswer,
} from "./profile.ts";
import { HiddenField, PROFILE_FIELDS, type ProfileFields } from "./profile-fields.ts";
import { PROMPT_KEYS } from "./prompts.ts";
import { SCHOOLS } from "./schools.ts";

// The profile as written and the card as seen (#47, ADR-009): trimmed text at
// its bounds, a bio or a placeholder, each prompt once, and a card that says
// the bank verified the age.

const issues = (schema: z.ZodType, input: unknown) =>
  schema.safeParse(input).error?.issues.map((issue) => ({
    code: issue.code,
    path: issue.path.join("."),
    message: issue.message,
  })) ?? [];
const codes = (schema: z.ZodType, input: unknown) =>
  issues(schema, input).map((issue) => issue.code);

const at = "2026-10-01T12:00:00.000Z";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("the questions", () => {
  it("are a hundred, each once, today's twelve among them (#891)", () => {
    expect(PROMPT_KEYS).toHaveLength(100);
    expect(new Set(PROMPT_KEYS).size).toBe(100);
    // What was answered before the hundred is still a question: the keys stay.
    for (const key of ["sunday", "proud_of", "ask_me", "forest"] as const) {
      expect(PROMPT_KEYS).toContain(key);
    }
  });
});

describe("a prompt answer", () => {
  it.each(PROMPT_KEYS)("answers the prompt %s", (key) => {
    expect(PromptAnswer.parse({ key, answer: "yes" })).toEqual({ key, answer: "yes" });
  });

  it("is trimmed before it is measured", () => {
    const longest = "a".repeat(160);
    expect(PromptAnswer.parse({ key: "sunday", answer: `  ${longest}\n` }).answer).toBe(longest);
    expect(codes(PromptAnswer, { key: "sunday", answer: `${longest}a` })).toEqual(["too_big"]);
  });

  it.each([
    ["an empty answer", { key: "sunday", answer: "" }, "too_small"],
    ["an answer of spaces", { key: "sunday", answer: " \t\n " }, "too_small"],
    ["a prompt outside the list", { key: "salary", answer: "x" }, "invalid_value"],
    ["an extra key", { key: "sunday", answer: "x", order: 1 }, "unrecognized_keys"],
  ])("refuses %s", (_, answer, code) => {
    expect(codes(PromptAnswer, answer)).toEqual([code]);
  });
});

const profile = {
  displayName: "Aino",
  bio: null,
  fields: {},
  prompts: [],
};

describe("the profile update", () => {
  it("takes the least: a name and nothing else answered", () => {
    expect(ProfileUpdate.parse(profile)).toEqual(profile);
  });

  it("takes a bio in the person's own words, trimmed, and no ready line in its place", () => {
    expect(ProfileUpdate.parse({ ...profile, bio: " hello " }).bio).toBe("hello");
    expect(codes(ProfileUpdate, { ...profile, bioPreset: "photos_speak" })).toEqual([
      "unrecognized_keys",
    ]);
  });

  it("takes the line breaks out of a name, a bio, an answer to a question and a typed answer, before it measures them", () => {
    const parsed = ProfileUpdate.parse({
      displayName: "Aino\nMaria",
      bio: `\n${"x".repeat(BIO_MAX - 2)}\n\n\ny\n`,
      fields: { hobbies: ["other"], hobbyOther: "Disc\ngolf" },
      prompts: [{ key: "sunday", answer: "Sauna.\n\nThen coffee." }],
    });
    expect(parsed.displayName).toBe("Aino Maria");
    expect(parsed.bio).toBe(`${"x".repeat(BIO_MAX - 2)} y`);
    expect(parsed.fields.hobbyOther).toBe("Disc golf");
    expect(parsed.prompts).toEqual([{ key: "sunday", answer: "Sauna. Then coffee." }]);
  });

  it("refuses a prompt answered twice, said at the prompts", () => {
    const twice = [
      { key: "sunday", answer: "one" },
      { key: "sunday", answer: "two" },
    ];
    expect(issues(ProfileUpdate, { ...profile, prompts: twice })).toEqual([
      { code: "custom", path: "prompts", message: "each prompt at most once" },
    ]);
  });

  it("takes six different prompts and refuses a seventh (#891)", () => {
    const answers = (many: number) =>
      PROMPT_KEYS.slice(0, many).map((key) => ({ key, answer: "x" }));
    expect(PROMPTS_FOR_COMPLETENESS).toBe(3);
    expect(PROMPTS_MAX).toBe(6);
    for (const many of [1, 2, PROMPTS_FOR_COMPLETENESS, PROMPTS_MAX]) {
      expect(ProfileUpdate.parse({ ...profile, prompts: answers(many) }).prompts).toHaveLength(
        many,
      );
    }
    expect(codes(ProfileUpdate, { ...profile, prompts: answers(PROMPTS_MAX + 1) })).toEqual([
      "too_big",
    ]);
  });

  it.each([
    [DISPLAY_NAME_MAX, "displayName", true],
    [DISPLAY_NAME_MAX + 1, "displayName", false],
    [BIO_MAX, "bio", true],
    [BIO_MAX + 1, "bio", false],
  ])("measures %i characters of %s after trimming: %s", (length, key, ok) => {
    const value = ` ${"x".repeat(length)} `;
    expect(ProfileUpdate.safeParse({ ...profile, [key]: value }).success).toBe(ok);
  });

  it.each([
    ["an empty name", ""],
    ["a name of spaces", "   "],
  ])("takes %s as none given yet (#922)", (_, displayName) => {
    expect(ProfileUpdate.parse({ ...profile, displayName }).displayName).toBe("");
  });

  it.each([
    ["no name at all", { displayName: undefined }, "invalid_type"],
    ["an empty bio instead of null", { bio: "  " }, "too_small"],
    ["a field outside the registry", { fields: { starSign: "leo" } }, "unrecognized_keys"],
    [
      "an option outside the field's list",
      { fields: { smoking: "sometimes_maybe" } },
      "invalid_value",
    ],
    [
      "the special-category consent in the document",
      { specialCategoryConsent: true },
      "unrecognized_keys",
    ],
    ["no prompts list", { prompts: undefined }, "invalid_type"],
  ])("refuses %s", (_, change, code) => {
    expect(codes(ProfileUpdate, { ...profile, ...change })).toEqual([code]);
  });
});

describe("a guild and its school in an update (#677)", () => {
  const withFields = (fields: Record<string, unknown>) => ({ ...profile, fields });

  it.each([
    ["a school and no guild", { university: ["aalto"] }],
    ["a guild of the school named", { university: ["aalto"], guild: ["aalto_fyysikkokilta"] }],
    ["another guild of the school named", { university: ["diak"], guild: ["diak_other"] }],
    [
      "guilds of two schools, both named",
      {
        university: ["helsinki", "aalto"],
        guild: ["aalto_prodeko", "helsinki_tko_aly", "aalto_other", "helsinki_mythos"],
      },
    ],
    ["neither", {}],
  ])("takes %s", (_, fields) => {
    expect(ProfileUpdate.parse(withFields(fields)).fields).toEqual(fields);
  });

  it.each([
    ["a guild and no school", { guild: ["aalto_fyysikkokilta"] }],
    ["another guild and no school", { guild: ["aalto_other"] }],
    ["a guild of a school not named", { university: ["helsinki"], guild: ["aalto_fyysikkokilta"] }],
    [
      "one guild of a school not named among those of schools named",
      {
        university: ["helsinki", "hanken"],
        guild: ["helsinki_tko_aly", "hanken_shs", "aalto_other"],
      },
    ],
  ])("refuses %s, said at the guild and without repeating it", (_, fields) => {
    const refused = issues(ProfileUpdate, withFields(fields));
    expect(refused).toEqual([
      { code: "custom", path: "fields.guild", message: "a guild of a school that was not named" },
    ]);
    expect(JSON.stringify(refused)).not.toContain("aalto");
  });

  it("holds only what a person sends to it: a stored document carries a guild alone", () => {
    const fields = { guild: ["aalto_fyysikkokilta"] };
    const document = { ...profile, fields, specialCategoryConsent: null, updatedAt: at };
    expect(ProfileDocument.parse(document).fields).toEqual(fields);
  });
});

describe("the name of a school abroad in an update (#960)", () => {
  const withFields = (fields: Record<string, unknown>) => ({ ...profile, fields });
  const universityAbroad = "Uppsala universitet";

  it.each([
    ["with the answer it names", { university: ["abroad"], universityAbroad }],
    ["beside a school in Finland", { university: ["aalto", "abroad"], universityAbroad }],
    ["left out, since it is nobody's duty", { university: ["abroad"] }],
  ])("is taken %s", (_, fields) => {
    expect(ProfileUpdate.parse(withFields(fields)).fields).toEqual(fields);
  });

  it.each([
    ["without a school", { universityAbroad }],
    ["with schools in Finland alone", { university: ["aalto", "tuni"], universityAbroad }],
  ])("is refused %s, said at the name and without repeating it", (_, fields) => {
    const refused = issues(ProfileUpdate, withFields(fields));
    expect(refused).toEqual([
      {
        code: "custom",
        path: "fields.universityAbroad",
        message: "a name for a school abroad that was not named",
      },
    ]);
    expect(JSON.stringify(refused)).not.toContain("Uppsala");
  });
});

describe("a hobby in the person's own words in an update (#958)", () => {
  const withFields = (fields: Record<string, unknown>) => ({ ...profile, fields });

  it.each([
    ["with Something else", { hobbies: ["other"], hobbyOther: "Beekeeping" }],
    ["beside hobbies of the list", { hobbies: ["sauna", "other"], hobbyOther: "Beekeeping" }],
    ["left out, since it is nobody's duty", { hobbies: ["other"] }],
  ])("is taken %s", (_, fields) => {
    expect(ProfileUpdate.parse(withFields(fields)).fields).toEqual(fields);
  });

  it.each([
    ["without a hobby", { hobbyOther: "Beekeeping" }],
    ["with hobbies of the list alone", { hobbies: ["sauna"], hobbyOther: "Beekeeping" }],
  ])("is refused %s, said at the words and without repeating them", (_, fields) => {
    const refused = issues(ProfileUpdate, withFields(fields));
    expect(refused).toEqual([
      {
        code: "custom",
        path: "fields.hobbyOther",
        message: "a hobby in words without something else among the hobbies",
      },
    ]);
    expect(JSON.stringify(refused)).not.toContain("Beekeeping");
  });
});

describe("the profile as its owner reads it back", () => {
  const document = {
    displayName: "Aino",
    bio: "hello",
    fields: { smoking: "never" },
    prompts: [{ key: "sunday", answer: "sauna" }],
    hiddenFields: ["smoking"],
    specialCategoryConsent: { version: "2026-09-01", at },
    updatedAt: at,
  };

  it("carries the special-category consent read-only, or null", () => {
    expect(ProfileDocument.parse(document)).toEqual(document);
    expect(
      ProfileDocument.parse({ ...document, specialCategoryConsent: null }).specialCategoryConsent,
    ).toBeNull();
    expect(
      codes(ProfileDocument, { ...document, specialCategoryConsent: { version: "1", at: "now" } }),
    ).toEqual(["invalid_format"]);
  });

  it("is null before the first save, with what is missing", () => {
    const response = {
      profile: null,
      completeness: { complete: false, missing: ["display_name", "photos"] },
      home: null,
    };
    expect(ProfileResponse.parse(response)).toEqual(response);
  });

  it("carries the home in names beside the document, never in what is saved (ADR-061 §3)", () => {
    const home = {
      town: { fi: "Helsinki", sv: "Helsingfors" },
      area: { fi: "Kallio", sv: "Berghäll" },
      showArea: true,
    };
    const response = { profile: null, completeness: { complete: true, missing: [] }, home };
    expect(ProfileResponse.parse(response).home).toEqual(home);
    expect(codes(ProfileResponse, { ...response, home: undefined })).toEqual(["invalid_type"]);
    expect(ProfileDocument.shape).not.toHaveProperty("home");
    expect(ProfileUpdate.safeParse({ ...profile, home }).error?.issues[0]?.code).toBe(
      "unrecognized_keys",
    );
  });

  it("refuses an unknown missing item", () => {
    expect(codes(Completeness, { complete: false, missing: ["shoe_size"] })).toEqual([
      "invalid_value",
    ]);
    expect(codes(Completeness, { complete: false, missing: Array(9).fill("photos") })).toEqual([
      "too_big",
    ]);
  });
});

describe("the card another person sees", () => {
  const card = {
    accountId: uuid(1),
    displayName: "Aino",
    age: { years: 34, verifiedByBank: true },
    gender: "woman",
    place: null,
    photos: [
      {
        id: uuid(2),
        blurhash: "LEHV6n",
        width: 800,
        height: 1067,
        caption: null,
        description: null,
      },
    ],
    fields: {},
    bio: null,
    prompts: [],
    voice: null,
    shared: { hobbies: ["sauna"], languages: [], university: [], guild: [] },
  };

  it("carries a voice answer by its id, its question and its length, null when the API did not say (ADR-086)", () => {
    const voice = { id: uuid(3), question: "worst_joke", durationMs: 12_000 };
    expect(ProfileCard.parse({ ...card, voice }).voice).toEqual(voice);
    expect(ProfileCard.parse({ ...card, voice: undefined }).voice).toBeNull();
    // Its state is the owner's to know: a card has only what may be heard.
    expect(ProfileCard.parse({ ...card, voice: { ...voice, state: "queued" } }).voice).toEqual(
      voice,
    );
  });

  it("names the person's place in both languages, or says nothing, and no longer a pond (ADR-061 §3)", () => {
    const place = { fi: "Helsinki", sv: "Helsingfors" };
    expect(ProfileCard.parse({ ...card, place }).place).toEqual(place);
    expect(ProfileCard.parse(card).place).toBeNull();
    expect(codes(ProfileCard, { ...card, place: "00530" })).toEqual(["invalid_type"]);
    expect(codes(ProfileCard, { ...card, place: undefined })).toEqual(["invalid_type"]);
    expect(ProfileCard.shape).not.toHaveProperty("pond");
    expect(ProfileCard.parse({ ...card, pond: { slug: "suomi" } })).not.toHaveProperty("pond");
  });

  it("carries no band: a band is the queue's, frozen on its entry (ADR-061 §5)", () => {
    expect(ProfileCard.shape).not.toHaveProperty("distance");
  });

  it("carries the owner's caption of a photo (#296), null when the API did not say", () => {
    const withLine = { ...card, photos: [{ ...card.photos[0], caption: "summer_day" }] };
    expect(ProfileCard.parse(withLine).photos[0]?.caption).toBe("summer_day");
    const older = {
      ...card,
      photos: [{ id: uuid(2), blurhash: "LEHV6n", width: 800, height: 1067 }],
    };
    expect(ProfileCard.parse(older).photos[0]?.caption).toBeNull();
  });

  it("carries the check's description of a photo (#296), null when the API did not say", () => {
    const description = {
      people: 1,
      setting: "indoors",
      scene: ["sauna"],
      objects: [],
      smile: true,
      glasses: false,
      sunglasses: false,
      facialHair: true,
    };
    const described = { ...card, photos: [{ ...card.photos[0], description }] };
    expect(ProfileCard.parse(described).photos[0]?.description).toEqual(description);
    expect(ProfileCard.parse(card).photos[0]?.description).toBeNull();
    const wrong = {
      ...card,
      photos: [{ ...card.photos[0], description: { ...description, scene: ["moon"] } }],
    };
    expect(ProfileCard.safeParse(wrong).success).toBe(false);
  });

  it("parses with the bank-verified age", () => {
    expect(ProfileCard.parse(card)).toEqual(card);
  });

  it("drops what a card never carries, like a like count", () => {
    expect(ProfileCard.parse({ ...card, likes: 12, exposures: 40 })).not.toHaveProperty("likes");
  });

  it.each([
    [
      "an age the bank did not verify",
      { age: { years: 34, verifiedByBank: false } },
      "invalid_value",
    ],
    ["an age of 17", { age: { years: 17, verifiedByBank: true } }, "too_small"],
    ["an age of 131", { age: { years: 131, verifiedByBank: true } }, "too_big"],
    [
      "a photo with a URL in place of its size",
      { photos: [{ id: uuid(2), blurhash: "LEHV6n", url: "https://x" }] },
      "invalid_type",
    ],
    [
      "too many shared hobbies",
      {
        shared: {
          ...card.shared,
          hobbies: Array(PROFILE_FIELDS.hobbies.options.length + 1).fill("x"),
        },
      },
      "too_big",
    ],
    [
      "too many shared languages",
      {
        shared: {
          ...card.shared,
          languages: Array(PROFILE_FIELDS.languages.options.length + 1).fill("fi"),
        },
      },
      "too_big",
    ],
    [
      "more shared schools than there are schools",
      { shared: { ...card.shared, university: Array(SCHOOLS.length + 1).fill("aalto") } },
      "too_big",
    ],
    [
      "more shared guilds than there are guilds",
      { shared: { ...card.shared, guild: Array(GUILD_OPTIONS.length + 1).fill("aalto_ky") } },
      "too_big",
    ],
    [
      "a card that says nothing of shared schools and guilds",
      { shared: { hobbies: [], languages: [] } },
      "invalid_type",
    ],
    ["a gender outside the list", { gender: "female" }, "invalid_value"],
  ])("refuses %s", (_, change, code) => {
    expect(codes(ProfileCard, { ...card, ...change })).toContain(code);
  });

  it("marks every hobby and language as shared, more than the old five (#239)", () => {
    const all = {
      ...card.shared,
      hobbies: [...PROFILE_FIELDS.hobbies.options],
      languages: [...PROFILE_FIELDS.languages.options],
    };
    expect(ProfileCard.parse({ ...card, shared: all }).shared).toEqual(all);
  });

  it("carries a guild without its school, as the card of somebody who hides the school does (#677)", () => {
    const fields = { guild: ["aalto_fyysikkokilta", "aalto_other"] };
    expect(ProfileCard.parse({ ...card, fields }).fields).toEqual(fields);
  });

  it("marks every school and every guild as shared (#677)", () => {
    const all = { ...card.shared, university: [...SCHOOLS], guild: [...GUILD_OPTIONS] };
    expect(ProfileCard.parse({ ...card, shared: all }).shared).toEqual(all);
  });

  it("previews the owner's own card, or none, with what is missing", () => {
    const completeness = { complete: true, missing: [] };
    expect(CardPreviewResponse.parse({ card, completeness }).card?.displayName).toBe("Aino");
    expect(CardPreviewResponse.parse({ card: null, completeness }).card).toBeNull();
  });
});

describe("the answers a card needs", () => {
  const all: ProfileFields = { height: 170, education: "kandi", languages: ["fi"] };

  it("are the height, the education and a language (the maintainer, 28/12/2026)", () => {
    expect(FIELDS_FOR_COMPLETENESS).toEqual(["height", "education", "languages"]);
    for (const key of FIELDS_FOR_COMPLETENESS) {
      expect(fieldAnswered(all, key), key).toBe(true);
      expect(fieldAnswered({ ...all, [key]: undefined }, key), key).toBe(false);
      expect(fieldAnswered({}, key), key).toBe(false);
    }
  });

  it("an empty list of languages is no answer", () => {
    expect(fieldAnswered({ ...all, languages: [] }, "languages")).toBe(false);
  });
});

describe("the hidden fields of a profile (#515)", () => {
  const document = {
    displayName: "Aino",
    bio: null,
    fields: {},
    prompts: [],
    specialCategoryConsent: null,
    updatedAt: "2026-10-31T10:00:00.000Z",
  };
  const update = { displayName: "Aino", bio: null, fields: {}, prompts: [] };

  it("reads an answer without them as none hidden", () => {
    expect(ProfileDocument.parse(document).hiddenFields).toEqual([]);
  });

  it("takes an update without them, which leaves what is stored, and tells that from an empty list", () => {
    expect(ProfileUpdate.parse(update).hiddenFields).toBeUndefined();
    expect(ProfileUpdate.parse({ ...update, hiddenFields: [] }).hiddenFields).toEqual([]);
  });

  it("refuses to hide what no card carries, and more than a card carries", () => {
    expect(ProfileUpdate.safeParse({ ...update, hiddenFields: ["drinking"] }).success).toBe(false);
    expect(
      ProfileUpdate.safeParse({ ...update, hiddenFields: [...HiddenField.options] }).success,
    ).toBe(true);
    expect(
      ProfileUpdate.safeParse({ ...update, hiddenFields: [...HiddenField.options, "intent"] })
        .success,
    ).toBe(false);
  });
});
