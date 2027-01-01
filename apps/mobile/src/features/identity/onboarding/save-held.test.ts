import { CONSENT_VERSIONS } from "@kuutti/i18n";
import { STARTS_OFF_CARD } from "@kuutti/schema";
import { waitFor } from "@testing-library/react-native";
import { Directory, Paths } from "expo-file-system";
import { saveGender, saveHome, savePreferences } from "@/features/profile";
import { clearSession, saveSession, sessionGeneration } from "@/lib/session";
import { deferred } from "@/test/deferred";
import { FakeXhr, partsOf } from "@/test/xhr";
import type { HeldAnswers } from "../held-answers";
import { withdrawConsent } from "./client";
import {
  answersWaiting,
  expectHeldAnswers,
  forgetHeldPhotos,
  forgetStrayFiles,
  forgetWaitingConsent,
  givenBeforeBank,
  hadProfile,
  heldPhotosWait,
  onBrought,
  returnHeldPhotos,
  saveHeldAnswers,
  saveWaitingAnswers,
  sendHeldVoice,
  takeArrival,
  takeHeldPhotos,
} from "./save-held";

/** The website's versions as the API holds them: the app carries none of the terms and the privacy notice (#911). */
const TERMS = "2026-12-1";
const PRIVACY = "2026-12-3";
const SPECIAL = String(CONSENT_VERSIONS.special_category);
const KALLIO = {
  town: { fi: "Helsinki", sv: "Helsingfors" },
  area: { fi: "Kallio", sv: "Berghäll" },
  showArea: false,
};
const NOW = Date.parse("2026-11-19T10:00:00.000Z");
/** The files of the phone's stand-in, by address. */
const { __files: files } = jest.requireMock("expo-file-system") as { __files: Map<string, string> };
const PHOTOS = [1, 2].map((n) => ({
  uri: `file:///cache/kumpa-held-photos/${n}.jpg`,
  width: 1200,
  height: 1600,
  mimeType: "image/jpeg",
}));
/** What nobody has to agree to anything for. */
const CHOICES = {
  intent: "long_term",
  height: 172,
  education: "kandi",
  smoking: "never",
  occupationTitle: "Baker",
} as const;
/** What starts off the card until its box is ticked, answered or not (#960, #958). */
const OFF = [...STARTS_OFF_CARD];
const SENSITIVE = { religion: "agnostic", politics: ["vihr"] } as const;
/** Everything an app has asked before the bank, the ages and the words about oneself too (#958). */
const ALL: HeldAnswers = {
  name: "Aino",
  gender: "woman",
  seeks: ["man"],
  ageWindow: { min: 28, max: 40 },
  fields: { ...CHOICES, religion: "agnostic", politics: ["vihr"] },
  hiddenFields: ["smoking"],
  bio: "I bake.",
  prompts: [{ key: "sunday", answer: "Rye bread" }],
  photos: PHOTOS,
  specialCategory: { version: SPECIAL, locale: "fi" },
  postalCode: "00530",
  at: NOW,
};
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refused = (code = "internal_error", status = 500) =>
  json({ error: { code, message: "x", requestId: "r" } }, status);

/** The profile's document as the API keeps it. */
type Document = {
  displayName: string;
  bio: string | null;
  fields: Record<string, unknown>;
  prompts: { key: string; answer: string }[];
  hiddenFields: string[];
};
const EMPTY: Document = {
  displayName: "",
  bio: null,
  fields: {},
  prompts: [],
  hiddenFields: [],
};

type Account = {
  profile: Partial<Document> | null;
  gender: string | null;
  seeks: string[] | null;
  ageWindow: { min: number; max: number } | null;
  specialCategory: boolean;
  home: typeof KALLIO | null;
  /** The versions the account has agreed to, null where it has not agreed to the one in force. */
  terms: string | null;
  privacy: string | null;
  /** Whether the account has the photos a profile needs. */
  photos: boolean;
};

/**
 * The API as the account stands just after the exchange, `account`'s way,
 * each route refusing as `refuse` says. Every call is kept in order with what
 * it carried.
 */
function serve(
  account: Partial<Account> = {},
  refuse: (line: string, body?: Record<string, unknown>) => Response | boolean = () => false,
) {
  const state: Account = {
    profile: null,
    gender: null,
    seeks: null,
    ageWindow: null,
    specialCategory: false,
    home: null,
    terms: TERMS,
    privacy: PRIVACY,
    photos: false,
    ...account,
  };
  const calls: { line: string; body?: Record<string, unknown> }[] = [];
  globalThis.fetch = jest.fn(async (input: Request) => {
    const path = new URL(input.url).pathname;
    const text = input.method === "GET" ? "" : await input.text();
    const body = text ? (JSON.parse(text) as Record<string, unknown>) : undefined;
    const line = `${input.method} ${path}${path === "/consents" ? ` ${String(body?.kind)}` : ""}`;
    calls.push({ line, body });
    const refusal = refuse(line, body);
    if (refusal) return refusal === true ? refused() : refusal;
    if (path === "/onboarding") {
      return json({
        state: "registered",
        age: 30,
        gender: state.gender,
        home: state.home,
        preferences: { seeks: state.seeks, ageWindow: state.ageWindow },
        consents: {
          terms: state.terms,
          privacy: state.privacy,
          specialCategory: state.specialCategory ? SPECIAL : null,
        },
        currentVersions: { terms: TERMS, privacy: PRIVACY, special_category: SPECIAL },
        nextChange: { gender: null },
        missing: [
          ...(state.profile?.displayName ? [] : ["name"]),
          ...(state.gender ? [] : ["gender"]),
          ...(state.seeks ? [] : ["seeks"]),
          ...(state.home ? [] : ["home"]),
          ...(state.ageWindow ? [] : ["age_window"]),
          ...(state.profile?.fields?.intent ? [] : ["intent"]),
          ...(state.photos ? [] : ["photos"]),
        ],
        complete: false,
      });
    }
    const profile = () =>
      json({
        profile: state.profile && {
          ...EMPTY,
          ...state.profile,
          specialCategoryConsent: null,
          updatedAt: "2026-11-19T10:00:00.000Z",
        },
        completeness: { complete: false, missing: [] },
        home: state.home,
      });
    if (line === "GET /profile") return profile();
    if (line === "PUT /profile") {
      state.profile = body as Document;
      return profile();
    }
    if (line === "PUT /account/gender") {
      state.gender = String(body?.gender);
      return new Response(null, { status: 204 });
    }
    if (line === "POST /consents special_category") {
      state.specialCategory = true;
      return json({
        consents: [],
        currentVersions: { terms: TERMS, privacy: PRIVACY, special_category: SPECIAL },
      });
    }
    if (line === "DELETE /consents/special_category") {
      Object.assign(state, { specialCategory: false, seeks: null });
      return json({
        consents: [],
        currentVersions: { terms: TERMS, privacy: PRIVACY, special_category: SPECIAL },
      });
    }
    if (line === "PUT /preferences") {
      Object.assign(state, body);
      return json({ seeks: state.seeks, ageWindow: state.ageWindow });
    }
    if (line === "PUT /account/home") {
      state.home = KALLIO;
      return json(KALLIO);
    }
    return json({ error: { code: "not_found", message: "no", requestId: "r" } }, 404);
  }) as unknown as typeof fetch;
  return calls;
}
const lines = (calls: ReturnType<typeof serve>) => calls.map((call) => call.line);
const sent = (calls: ReturnType<typeof serve>, line: string) =>
  calls.find((call) => call.line === line)?.body;

/** A session of the person `who`, a or b. */
const sessionOf = (who: "a" | "b") => ({
  sessionId: `6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4${who}`,
  accessToken: token(who),
  accessExpiresAt: "2030-01-01T00:15:00.000Z",
  refreshToken: `${token("family")}.${token("refresh")}`,
  refreshExpiresAt: "2030-04-01T00:00:00.000Z",
});
/**
 * The API's answers to `line` held from now on: each call to it is taken, and
 * answered as it would have been once `go` is called.
 */
function holdTheAnswerTo(line: string) {
  const turn = deferred<void>();
  const serving = globalThis.fetch;
  globalThis.fetch = (async (input: Request) => {
    const copy = input.clone();
    const answer = await serving(input);
    const kind = copy.method === "POST" ? ` ${(await copy.json()).kind}` : "";
    if (`${copy.method} ${new URL(copy.url).pathname}${kind}` === line) await turn.promise;
    return answer;
  }) as typeof fetch;
  return () => turn.resolve();
}
/** The same on the way there: a call to `line` reaches the API, and changes anything, only once `go` is called. */
function holdTheCallTo(line: string) {
  const turn = deferred<void>();
  const serving = globalThis.fetch;
  globalThis.fetch = (async (input: Request) => {
    if (`${input.method} ${new URL(input.url).pathname}` === line) await turn.promise;
    return serving(input);
  }) as typeof fetch;
  return () => turn.resolve();
}

beforeEach(async () => {
  await saveSession(sessionOf("a"));
  // What the module keeps between the save and onboarding: each test starts with none.
  globalThis.fetch = jest.fn() as unknown as typeof fetch;
  await saveHeldAnswers(null);
  takeArrival();
  files.clear();
});
afterEach(async () => {
  await clearSession();
  jest.restoreAllMocks();
});

describe("saveHeldAnswers (#863, ADR-010 §23)", () => {
  it("saves everything held through the routes that exist, the consent before any sensitive answer", async () => {
    const calls = serve();
    await saveHeldAnswers(ALL);
    expect(lines(calls)).toEqual([
      "GET /onboarding",
      "PUT /account/gender",
      "POST /consents special_category",
      "PUT /preferences",
      "PUT /account/home",
      "GET /profile",
      "PUT /profile",
    ]);
    expect(sent(calls, "PUT /account/gender")).toEqual({ gender: "woman" });
    // The version read and the language it was read in, as the screen held them.
    expect(sent(calls, "POST /consents special_category")).toEqual({
      kind: "special_category",
      version: SPECIAL,
      locale: "fi",
    });
    expect(sent(calls, "PUT /preferences")).toEqual({
      seeks: ["man"],
      ageWindow: { min: 28, max: 40 },
    });
    expect(sent(calls, "PUT /profile")).toEqual({
      educationBox: true,
      refusalBox: true,
      displayName: "Aino",
      bio: "I bake.",
      fields: { ...CHOICES, ...SENSITIVE },
      prompts: [{ key: "sunday", answer: "Rye bread" }],
      hiddenFields: ["nicotine", "smoking"],
    });
    // The digits go in the home's body alone.
    expect(sent(calls, "PUT /account/home")).toEqual({ postalCode: "00530" });
    expect(calls.filter((call) => JSON.stringify(call).includes("00530"))).toHaveLength(1);
  });

  // Asked where the code is, before the bank (the maintainer, 28/12/2026).
  it("saves with the home that the card is to name its area, chosen before the bank", async () => {
    const calls = serve();
    await saveHeldAnswers({ ...ALL, showArea: true });
    expect(sent(calls, "PUT /account/home")).toEqual({ postalCode: "00530", showArea: true });
  });

  it("keeps the photos for onboarding to upload, and says the answers came from the phone, each once", async () => {
    for (const photo of PHOTOS) files.set(photo.uri, "resized");
    const calls = serve();
    await saveHeldAnswers(ALL);
    // Nothing here sends a photo, or where it lies.
    expect(JSON.stringify(calls)).not.toContain("kumpa-held-photos");
    expect([...files.keys()]).toEqual(PHOTOS.map((photo) => photo.uri));
    expect(takeHeldPhotos()).toEqual(PHOTOS);
    expect(takeHeldPhotos()).toEqual([]);
    expect(takeArrival()).toBe(true);
    expect(takeArrival()).toBe(false);
  });

  it("takes no photo for an account that has its photos, and removes their files at once", async () => {
    // Onboarding, which uploads them, never opens for a complete account: nothing else would remove them.
    new Directory(Paths.cache, "kumpa-held-photos").create({ idempotent: true });
    for (const photo of PHOTOS) files.set(photo.uri, "resized");
    files.set("file:///cache/other.zip", "another file of the app's");
    serve({ photos: true });
    await saveHeldAnswers(ALL);
    expect(takeHeldPhotos()).toEqual([]);
    expect([...files.keys()]).toEqual(["file:///cache/other.zip"]);
  });

  it.each([
    ["the status cannot be read", () => serve({}, (line) => line === "GET /onboarding")],
    ["the terms are not the account's yet", () => serve({ terms: null, photos: true })],
  ])("keeps the photos and their files while %s, and says that answers wait", async (_, api) => {
    for (const photo of PHOTOS) files.set(photo.uri, "resized");
    expect(answersWaiting()).toBe(false);
    api();
    await saveHeldAnswers(ALL);
    expect(answersWaiting()).toBe(true);
    expect([...files.keys()]).toEqual(PHOTOS.map((photo) => photo.uri));

    serve();
    await saveWaitingAnswers();
    expect(answersWaiting()).toBe(false);
    expect(takeHeldPhotos()).toEqual(PHOTOS);
  });

  it("saves the word after a non-binary gender with the gender, and left off the card as it was", async () => {
    const calls = serve();
    await saveHeldAnswers({
      ...ALL,
      gender: "non_binary",
      fields: { ...CHOICES, identityLabel: ["transmasculine", "questioning"] },
      hiddenFields: ["identityLabel"],
    });
    expect(sent(calls, "PUT /account/gender")).toEqual({ gender: "non_binary" });
    expect(sent(calls, "PUT /profile")).toMatchObject({
      fields: { identityLabel: ["transmasculine", "questioning"] },
      hiddenFields: ["religion", "politics", "nicotine", "identityLabel"],
    });
  });

  it("offers no word with a gender that is not non-binary, nor its place on the card", async () => {
    const calls = serve();
    await saveHeldAnswers({
      ...ALL,
      fields: { height: 172, identityLabel: ["agender"] },
      hiddenFields: ["identityLabel"],
    });
    expect(sent(calls, "PUT /profile")).toMatchObject({
      fields: { height: 172 },
      hiddenFields: OFF,
    });
  });

  describe("only what the account lacks", () => {
    const THEIRS = {
      displayName: "Iida",
      bio: "Mine already.",
      fields: {
        intent: "casual",
        height: 160,
        education: "tohtori",
        smoking: "regularly",
        religion: "lutheran",
        politics: ["kok"],
      },
      prompts: [{ key: "ask_me", answer: "Boats" }],
    };

    it("The save after the bank fills only what the account lacks", async () => {
      const calls = serve({
        profile: THEIRS,
        gender: "man",
        seeks: ["woman"],
        ageWindow: { min: 50, max: 60 },
        specialCategory: true,
        home: KALLIO,
      });
      // A gender changes once in 30 days (#147): the held one never overwrites it, nor its word.
      await saveHeldAnswers({
        ...ALL,
        gender: "non_binary",
        fields: { ...ALL.fields, identityLabel: ["agender"] },
        hiddenFields: ["smoking", "religion", "occupationTitle"],
      });
      expect(lines(calls)).toEqual(["GET /onboarding", "GET /profile", "PUT /profile"]);
      // The job title is all the account had not answered; its place on the card goes with it.
      expect(sent(calls, "PUT /profile")).toEqual({
        educationBox: true,
        refusalBox: true,
        ...EMPTY,
        ...THEIRS,
        fields: { ...THEIRS.fields, occupationTitle: "Baker" },
        hiddenFields: ["nicotine", "occupationTitle"],
      });
    });

    // Each one alone: the account has this one and nothing else.
    it.each<[string, Partial<Account>, (calls: ReturnType<typeof serve>) => void]>([
      [
        "a name",
        { profile: { displayName: "Iida" } },
        (calls) =>
          expect(sent(calls, "PUT /profile")).toMatchObject({
            displayName: "Iida",
            bio: "I bake.",
            fields: CHOICES,
          }),
      ],
      [
        "a gender",
        { gender: "man" },
        (calls) => expect(lines(calls)).not.toContain("PUT /account/gender"),
      ],
      [
        "whom one seeks",
        { seeks: ["woman"] },
        (calls) =>
          expect(sent(calls, "PUT /preferences")).toEqual({ ageWindow: { min: 28, max: 40 } }),
      ],
      [
        "the ages",
        { ageWindow: { min: 50, max: 60 } },
        (calls) => expect(sent(calls, "PUT /preferences")).toEqual({ seeks: ["man"] }),
      ],
      [
        "a home",
        { home: KALLIO },
        (calls) => expect(lines(calls)).not.toContain("PUT /account/home"),
      ],
      [
        "words of its own",
        { profile: { bio: "Mine already." } },
        (calls) =>
          expect(sent(calls, "PUT /profile")).toMatchObject({
            displayName: "Aino",
            bio: "Mine already.",
            prompts: ALL.prompts,
          }),
      ],
      [
        "an answered question",
        { profile: { prompts: [{ key: "ask_me", answer: "Boats" }] } },
        (calls) =>
          expect(sent(calls, "PUT /profile")).toMatchObject({
            bio: "I bake.",
            prompts: [{ key: "ask_me", answer: "Boats" }],
          }),
      ],
      [
        "one of the profile's answers",
        { profile: { fields: { smoking: "regularly" } } },
        (calls) =>
          expect(sent(calls, "PUT /profile")).toMatchObject({
            fields: { smoking: "regularly", intent: "long_term" },
            hiddenFields: ["nicotine"],
          }),
      ],
      [
        "the other nicotine, on their card",
        { profile: { fields: { nicotine: ["vaping"] } } },
        (calls) =>
          expect(sent(calls, "PUT /profile")).toMatchObject({
            fields: { ...CHOICES, nicotine: ["vaping"] },
            hiddenFields: ["smoking"],
          }),
      ],
      [
        "the consent",
        { specialCategory: true },
        (calls) => {
          expect(lines(calls)).not.toContain("POST /consents special_category");
          expect(sent(calls, "PUT /preferences")).toMatchObject({ seeks: ["man"] });
          expect(sent(calls, "PUT /profile")).toMatchObject({ fields: SENSITIVE });
        },
      ],
    ])("leaves %s as the account has it, and fills the rest", async (_, account, holds) => {
      const calls = serve(account);
      await saveHeldAnswers(ALL);
      holds(calls);
    });

    // An account is made with the whole range (#958): that is nobody's choice,
    // and the ages an app from before then asked are.
    it.each([
      ["held ages over the 18 to 99", { min: 18, max: 99 }, { ageWindow: { min: 28, max: 40 } }],
      ["account's own over the held, from 18 on", { min: 18, max: 98 }, {}],
      ["account's own over the held, up to 99", { min: 19, max: 99 }, {}],
    ])("takes the %s", async (_, ageWindow, saved) => {
      const calls = serve({ ageWindow });
      await saveHeldAnswers(ALL);
      expect(sent(calls, "PUT /preferences")).toEqual({ seeks: ["man"], ...saved });
    });

    it("leaves the ages an account starts with where none are held, as every walk since leaves them", async () => {
      const calls = serve({ ageWindow: { min: 18, max: 99 } });
      await saveHeldAnswers({ ...ALL, ageWindow: undefined });
      expect(sent(calls, "PUT /preferences")).toEqual({ seeks: ["man"] });
    });

    it("writes no profile when nothing of it is held", async () => {
      const calls = serve();
      await saveHeldAnswers({ at: NOW, gender: "woman", photos: PHOTOS });
      expect(lines(calls)).toEqual(["GET /onboarding", "PUT /account/gender"]);
    });

    it.each([
      ["a name", { name: "Aino" }, { displayName: "Aino" }],
      ["words", { bio: "I bake." }, { bio: "I bake." }],
      ["questions", { prompts: ALL.prompts }, { prompts: ALL.prompts }],
      ["an answer", { fields: { height: 172 } }, { fields: { height: 172 } }],
    ])("writes the profile for %s alone", async (_, held, saved) => {
      const calls = serve();
      await saveHeldAnswers({ at: NOW, ...held } as HeldAnswers);
      expect(lines(calls)).toEqual(["GET /onboarding", "GET /profile", "PUT /profile"]);
      expect(sent(calls, "PUT /profile")).toEqual({
        ...EMPTY,
        educationBox: true,
        refusalBox: true,
        hiddenFields: OFF,
        ...saved,
      });
    });

    it.each([
      ["of spaces", "   "],
      ["none", undefined],
    ])("saves no name for one %s", async (_, name) => {
      const calls = serve();
      await saveHeldAnswers({ ...ALL, name });
      expect(sent(calls, "PUT /profile")).toMatchObject({ displayName: "", bio: "I bake." });
    });

    it("trims the name it saves", async () => {
      const calls = serve();
      await saveHeldAnswers({ ...ALL, name: "  Aino " });
      expect(sent(calls, "PUT /profile")).toMatchObject({ displayName: "Aino" });
    });
  });

  describe("the sensitive answers and their consent", () => {
    const nothingSensitive = (calls: ReturnType<typeof serve>) => {
      expect(lines(calls)).toContain("PUT /account/home");
      expect(sent(calls, "PUT /preferences")).toEqual({ ageWindow: { min: 28, max: 40 } });
      expect(sent(calls, "PUT /profile")).toMatchObject({ displayName: "Aino", fields: CHOICES });
      // Off the card, as everybody's are who has not answered: it says nothing of theirs (#960).
      expect(sent(calls, "PUT /profile")).toMatchObject({
        hiddenFields: ["religion", "politics", "nicotine", "smoking"],
      });
      const all = JSON.stringify(calls, (key, value) =>
        key === "hiddenFields" ? undefined : value,
      );
      for (const word of ["seeks", "religion", "agnostic", "politics", "vihr"]) {
        expect(all).not.toContain(word);
      }
    };

    // The nicotine, which nobody answered here, is off whatever they chose (the maintainer, 01/01/2027).
    it.each([
      ["off the card as they start", OFF],
      ["on it, their boxes ticked", []],
      ["one of them on it", ["politics"]],
    ])("are saved %s (#960)", async (_, hiddenFields) => {
      const calls = serve();
      await saveHeldAnswers({ ...ALL, hiddenFields } as HeldAnswers);
      const saved = sent(calls, "PUT /profile");
      expect(saved).toMatchObject({ fields: SENSITIVE });
      expect(new Set(saved?.hiddenFields as string[])).toEqual(
        new Set([...hiddenFields, "nicotine"]),
      );
    });

    it("Sensitive answers are saved only under the consent", async () => {
      const calls = serve();
      await saveHeldAnswers({ ...ALL, specialCategory: undefined });
      expect(lines(calls)).not.toContain("POST /consents special_category");
      nothingSensitive(calls);
    });

    it("are not sent when the API refuses the consent", async () => {
      const calls = serve({}, (line) => line === "POST /consents special_category");
      await saveHeldAnswers(ALL);
      expect(lines(calls)).toContain("POST /consents special_category");
      nothingSensitive(calls);
    });

    it.each([
      ["whom one seeks", { seeks: ["man"] }],
      ["a religion", { fields: { religion: "agnostic" } }],
      ["parties", { fields: { politics: ["vihr"] } }],
    ])("have the consent recorded for %s alone", async (_, held) => {
      const calls = serve();
      await saveHeldAnswers({
        at: NOW,
        specialCategory: ALL.specialCategory,
        ...held,
      } as HeldAnswers);
      expect(lines(calls)[1]).toBe("POST /consents special_category");
      expect(lines(calls).length).toBeGreaterThan(2);
    });

    it("record no consent with nothing sensitive to save under it", async () => {
      const calls = serve();
      await saveHeldAnswers({ ...ALL, seeks: undefined, fields: CHOICES });
      expect(lines(calls)).not.toContain("POST /consents special_category");
    });
  });

  describe("an API stricter about texts than this build", () => {
    const strict = (line: string, body?: Record<string, unknown>) =>
      line === "PUT /profile" &&
      (body?.bio !== null || JSON.stringify(body).includes("occupationTitle"))
        ? refused("text_contact_details", 400)
        : false;

    it("keeps every choice without the words", async () => {
      const calls = serve({}, strict);
      await saveHeldAnswers(ALL);
      const puts = calls.filter((call) => call.line === "PUT /profile");
      expect(puts).toHaveLength(2);
      const { occupationTitle: _title, ...choices } = CHOICES;
      expect(puts[1]?.body).toEqual({
        educationBox: true,
        refusalBox: true,
        ...EMPTY,
        displayName: "Aino",
        fields: { ...choices, ...SENSITIVE },
        hiddenFields: ["nicotine", "smoking"],
      });
      expect(lines(calls)).toContain("PUT /account/home");
    });

    it("gives them up when the choices are refused too, and home says what is missing (#922)", async () => {
      const calls = serve({}, (line) =>
        line === "PUT /profile" ? refused("text_contact_details", 400) : false,
      );
      await expect(saveHeldAnswers(ALL)).resolves.toBeUndefined();
      expect(lines(calls).filter((line) => line === "PUT /profile")).toHaveLength(2);
      expect(lines(calls)).toContain("PUT /account/home");
      expect(answersWaiting()).toBe(false);
    });

    it("does not try again without the words for any other refusal", async () => {
      const calls = serve({}, (line) => line === "PUT /profile");
      await saveHeldAnswers(ALL);
      expect(lines(calls).filter((line) => line === "PUT /profile")).toHaveLength(1);
    });
  });

  it.each([
    "PUT /account/gender",
    "PUT /preferences",
    "PUT /account/home",
    "GET /profile",
    "PUT /profile",
  ])("goes on past %s when it fails, and keeps it for another try (#922)", async (failing) => {
    const calls = serve({}, (line) => line === failing);
    await expect(saveHeldAnswers(ALL)).resolves.toBeUndefined();
    const all = [
      "GET /onboarding",
      "PUT /account/gender",
      "POST /consents special_category",
      "PUT /preferences",
      "PUT /account/home",
      "GET /profile",
      "PUT /profile",
    ];
    expect(lines(calls)).toEqual(
      failing === "GET /profile" ? all.filter((line) => line !== "PUT /profile") : all,
    );
    expect(answersWaiting()).toBe(true);
  });

  // What did not get through is not asked again: the phone keeps it and sends
  // it by itself, while the person is somewhere in the app (#922).
  describe("what did not save, tried again (#922)", () => {
    const down = (...failing: string[]) => {
      const broken = new Set(failing);
      return {
        refuse: (line: string) => broken.has(line),
        mend: () => broken.clear(),
      };
    };
    /** The clock moved on, and everything that starts on it finished. */
    const pass = async (ms: number) => {
      await jest.advanceTimersByTimeAsync(ms);
    };
    const tries = (calls: ReturnType<typeof serve>) =>
      lines(calls).filter((line) => line === "GET /onboarding").length;
    beforeEach(() => jest.useFakeTimers({ doNotFake: ["performance"] }));
    afterEach(() => jest.useRealTimers());

    it("What did not save after the bank goes up by itself", async () => {
      const api = down("PUT /account/home", "PUT /preferences");
      const calls = serve({}, api.refuse);
      const told = jest.fn();
      const stop = onBrought(told);
      await saveHeldAnswers({ ...ALL, photos: undefined });
      told.mockClear();
      api.mend();
      calls.length = 0;
      await pass(3_000);
      // Those two alone, and the screens open hear of it.
      expect(calls.filter((call) => !call.line.startsWith("GET"))).toEqual([
        {
          line: "PUT /preferences",
          body: { seeks: ["man"], ageWindow: { min: 28, max: 40 } },
        },
        { line: "PUT /account/home", body: { postalCode: "00530" } },
      ]);
      expect(told).toHaveBeenCalledTimes(1);
      stop();
    });

    it("keeps what an app from before #958 asked besides, and saves it once it can", async () => {
      // No screen asks these before the bank any more, so nobody else would bring them.
      const optional: HeldAnswers["fields"] = {
        monogamy: "monogamous",
        pets: ["cat"],
        nicotine: ["vaping"],
        hobbies: ["yoga", "other"],
        hobbyOther: "Beekeeping",
      };
      const api = down("PUT /profile", "PUT /preferences");
      serve({ ageWindow: { min: 18, max: 99 } }, api.refuse);
      await saveHeldAnswers({
        ...ALL,
        fields: { ...CHOICES, ...optional },
        hiddenFields: ["education", "nicotine"],
      });
      expect(answersWaiting()).toBe(true);
      const calls = serve({
        gender: "woman",
        home: KALLIO,
        specialCategory: true,
        ageWindow: { min: 18, max: 99 },
      });
      await pass(3_000);
      expect(sent(calls, "PUT /preferences")).toEqual({
        seeks: ["man"],
        ageWindow: { min: 28, max: 40 },
      });
      expect(sent(calls, "PUT /profile")).toEqual({
        educationBox: true,
        refusalBox: true,
        displayName: "Aino",
        bio: "I bake.",
        fields: { ...CHOICES, ...optional },
        prompts: ALL.prompts,
        hiddenFields: ["religion", "politics", "education", "nicotine"],
      });
      expect(answersWaiting()).toBe(false);
    });

    it("waits longer each time nothing gets through, and begins anew once something has", async () => {
      const api = down("GET /onboarding");
      const calls = serve({}, api.refuse);
      await saveHeldAnswers(ALL);
      expect(tries(calls)).toBe(1);
      for (const [wait, made] of [
        [2_999, 1],
        [1, 2],
        [14_999, 2],
        [1, 3],
        [60_000, 4],
        [299_999, 4],
        [1, 5],
        [300_000, 6],
      ] as const) {
        await pass(wait);
        expect(tries(calls)).toBe(made);
      }
      expect(answersWaiting()).toBe(true);
      api.mend();
      await pass(300_000);
      expect(answersWaiting()).toBe(false);
      const { length } = calls;
      await pass(3_600_000);
      expect(calls).toHaveLength(length);
    });

    it("begins anew as well where one of two got through and the other did not", async () => {
      const broken = new Set(["PUT /preferences", "PUT /account/home"]);
      const calls = serve({}, (line) => broken.has(line));
      await saveHeldAnswers(ALL);
      await pass(3_000);
      expect(tries(calls)).toBe(2);
      broken.delete("PUT /preferences");
      await pass(15_000);
      expect(tries(calls)).toBe(3);
      // The ages are in, the home is not: three seconds again, not a minute.
      await pass(3_000);
      expect(tries(calls)).toBe(4);
      expect(sent(calls, "PUT /preferences")).toMatchObject({ seeks: ["man"] });
    });

    it("keeps every answer of two saves that failed at once", async () => {
      const api = down("PUT /account/gender", "POST /consents special_category");
      serve({}, api.refuse);
      await saveHeldAnswers({
        ...ALL,
        gender: "non_binary",
        fields: { ...ALL.fields, identityLabel: ["agender"] },
      });
      const calls = serve({ profile: { displayName: "Aino", fields: CHOICES } });
      await pass(3_000);
      // The label waited for the gender, the religion and the parties for the consent.
      expect(sent(calls, "PUT /profile")).toMatchObject({
        fields: { ...CHOICES, ...SENSITIVE, identityLabel: ["agender"] },
      });
    });

    it("asks nothing again of what the API would not have", async () => {
      const calls = serve({}, (line) =>
        line === "PUT /account/home" ? refused("postal_code_unknown", 400) : false,
      );
      await saveHeldAnswers(ALL);
      expect(answersWaiting()).toBe(false);
      const { length } = calls;
      await pass(3_600_000);
      expect(calls).toHaveLength(length);
    });

    it("fills only what the account lacks by then", async () => {
      const api = down("PUT /account/home", "PUT /profile", "PUT /account/gender");
      serve({}, api.refuse);
      await saveHeldAnswers(ALL);
      // Filled in from the profile meanwhile, by the person's own hand.
      const calls = serve({
        gender: "man",
        home: KALLIO,
        specialCategory: true,
        profile: { displayName: "Aino K", fields: { smoking: "regularly" } },
      });
      await pass(3_000);
      expect(lines(calls)).not.toContain("PUT /account/gender");
      expect(lines(calls)).not.toContain("PUT /account/home");
      expect(sent(calls, "PUT /profile")).toMatchObject({
        displayName: "Aino K",
        fields: { ...CHOICES, ...SENSITIVE, smoking: "regularly" },
        // Left as the person has it: the answer it hid was not taken.
        hiddenFields: ["nicotine"],
      });
    });

    it("gives the consent before what needs it, and hides what was to be hidden", async () => {
      const api = down("POST /consents special_category");
      serve({}, api.refuse);
      await saveHeldAnswers({ ...ALL, hiddenFields: ["religion"] });
      const calls = serve({
        gender: "woman",
        home: KALLIO,
        ageWindow: { min: 28, max: 40 },
        profile: { displayName: "Aino", bio: "I bake.", fields: CHOICES },
      });
      await pass(3_000);
      expect(lines(calls)).toEqual([
        "GET /onboarding",
        "POST /consents special_category",
        "PUT /preferences",
        "GET /profile",
        "PUT /profile",
      ]);
      expect(sent(calls, "PUT /preferences")).toEqual({ seeks: ["man"] });
      expect(sent(calls, "PUT /profile")).toMatchObject({
        fields: { ...CHOICES, ...SENSITIVE },
        hiddenFields: ["nicotine", "religion"],
      });
    });

    it("gives no consent that was taken back while it waited, nor what needs it", async () => {
      const api = down("POST /consents special_category", "PUT /account/home");
      serve({}, api.refuse);
      await saveHeldAnswers(ALL);
      forgetWaitingConsent();
      const calls = serve({ gender: "woman" });
      await pass(3_000);
      expect(lines(calls)).toEqual(["GET /onboarding", "PUT /account/home"]);
      expect(answersWaiting()).toBe(false);
    });

    it("gives no consent that is taken back while a try is on its way to give it", async () => {
      const api = down("POST /consents special_category", "PUT /account/home");
      serve({}, api.refuse);
      await saveHeldAnswers(ALL);
      const calls = serve({ gender: "woman" });
      const go = holdTheAnswerTo("GET /onboarding");
      await pass(3_000);
      forgetWaitingConsent();
      go();
      await pass(0);
      expect(lines(calls)).toEqual(["GET /onboarding", "PUT /account/home"]);
      expect(answersWaiting()).toBe(false);
    });

    it("gives once what it has given: taken back on another phone, it is not given again", async () => {
      const api = down("PUT /preferences", "PUT /account/home");
      serve({}, api.refuse);
      await saveHeldAnswers(ALL);
      const calls = serve({ gender: "woman", ageWindow: { min: 28, max: 40 } });
      await pass(3_000);
      expect(lines(calls)).toEqual(["GET /onboarding", "PUT /account/home"]);
    });

    it("gives it no later either, where that try could not read the account", async () => {
      const api = down("POST /consents special_category", "PUT /account/home");
      serve({}, api.refuse);
      await saveHeldAnswers(ALL);
      serve({}, () => true);
      const go = holdTheAnswerTo("GET /onboarding");
      await pass(3_000);
      forgetWaitingConsent();
      go();
      await pass(0);
      expect(answersWaiting()).toBe(true);
      const calls = serve({ gender: "woman" });
      await pass(15_000);
      expect(lines(calls)).toEqual(["GET /onboarding", "PUT /account/home"]);
    });

    it("lets a withdrawal wait for the consent already on its way, so that the withdrawal is the last word", async () => {
      const api = down("POST /consents special_category");
      serve({}, api.refuse);
      await saveHeldAnswers({ ...ALL, fields: undefined, bio: undefined, prompts: undefined });
      const calls = serve({ gender: "woman", home: KALLIO, profile: { displayName: "Aino" } });
      const go = holdTheAnswerTo("POST /consents special_category");
      await pass(3_000);
      forgetWaitingConsent();
      const withdrawn = withdrawConsent("special_category");
      await pass(0);
      expect(lines(calls)).not.toContain("DELETE /consents/special_category");
      go();
      await withdrawn;
      expect(lines(calls)).toEqual([
        "GET /onboarding",
        "POST /consents special_category",
        "PUT /preferences",
        "DELETE /consents/special_category",
      ]);
      await pass(3_600_000);
      expect(calls).toHaveLength(4);
    });

    describe("beside an answer the person gives from the profile meanwhile", () => {
      const theirs = {
        gender: {
          line: "PUT /account/gender",
          save: () => saveGender("non_binary"),
          body: { gender: "non_binary" },
        },
        "whom one seeks": {
          line: "PUT /preferences",
          save: () => savePreferences({ seeks: ["woman"] }),
          body: { seeks: ["woman"] },
        },
        "the ages": {
          line: "PUT /preferences",
          save: () => savePreferences({ ageWindow: { min: 50, max: 60 } }),
          body: { ageWindow: { min: 50, max: 60 } },
        },
        home: {
          line: "PUT /account/home",
          save: () => saveHome({ postalCode: "20100" }),
          body: { postalCode: "20100" },
        },
      };
      const bodies = (calls: ReturnType<typeof serve>, line: string) =>
        calls.filter((call) => call.line === line).map((call) => call.body);
      const everything = ["PUT /account/gender", "PUT /preferences", "PUT /account/home"];

      it.each(Object.entries(theirs))("leaves %s as they gave it", async (_, given) => {
        const api = down(...everything);
        serve({}, api.refuse);
        await saveHeldAnswers(ALL);
        const calls = serve({ specialCategory: true });
        const go = holdTheCallTo(given.line);
        const saving = given.save();
        await pass(3_000);
        go();
        await saving;
        await pass(0);
        const [first, ...later] = bodies(calls, given.line);
        expect(first).toEqual(given.body);
        // What the same route takes besides goes up still, without the answer they gave.
        for (const body of later) {
          for (const key of Object.keys(given.body)) expect(body).not.toHaveProperty(key);
        }
        expect(answersWaiting()).toBe(false);
      });

      it.each(Object.entries(theirs))("lets theirs be the last for %s", async (_, given) => {
        const api = down(...everything);
        serve({}, api.refuse);
        await saveHeldAnswers(ALL);
        const calls = serve({ specialCategory: true });
        const go = holdTheAnswerTo("GET /onboarding");
        await pass(3_000);
        const saving = given.save();
        go();
        await saving;
        expect(bodies(calls, given.line).at(-1)).toEqual(given.body);
        expect(bodies(calls, given.line)).toHaveLength(2);
      });
    });

    it("saves the rest where the consent went between the read and the save", async () => {
      serve({ specialCategory: true }, (line) =>
        line === "PUT /profile" ? refused("consent_required", 403) : false,
      );
      await saveHeldAnswers({ ...ALL, specialCategory: undefined });
      expect(answersWaiting()).toBe(true);
      const calls = serve({ gender: "woman", seeks: ["man"], home: KALLIO });
      await pass(3_000);
      const saved = sent(calls, "PUT /profile");
      expect(saved).toMatchObject({ displayName: "Aino", fields: CHOICES });
      expect(JSON.stringify(saved)).not.toContain("agnostic");
    });

    it("sends the word for one's gender with the gender alone, once that is saved", async () => {
      const held: HeldAnswers = {
        name: "Noa",
        gender: "non_binary",
        fields: { height: 170, identityLabel: ["genderfluid"] },
        at: NOW,
      };
      const api = down("PUT /account/gender");
      const calls = serve({}, api.refuse);
      await saveHeldAnswers(held);
      expect(sent(calls, "PUT /profile")).toMatchObject({ fields: { height: 170 } });
      expect(JSON.stringify(sent(calls, "PUT /profile"))).not.toContain("genderfluid");
      api.mend();
      calls.length = 0;
      await pass(3_000);
      expect(sent(calls, "PUT /account/gender")).toEqual({ gender: "non_binary" });
      expect(sent(calls, "PUT /profile")).toMatchObject({
        fields: { height: 170, identityLabel: ["genderfluid"] },
      });
    });

    it("keeps the word where the gender was saved and the profile was not", async () => {
      const api = down("PUT /profile");
      serve({}, api.refuse);
      await saveHeldAnswers({
        gender: "non_binary",
        fields: { identityLabel: ["genderfluid"] },
        at: NOW,
      });
      const calls = serve({ gender: "non_binary" });
      await pass(3_000);
      expect(lines(calls)).not.toContain("PUT /account/gender");
      expect(sent(calls, "PUT /profile")).toMatchObject({
        fields: { identityLabel: ["genderfluid"] },
      });
    });

    it.each<[string, () => Promise<void>]>([
      ["somebody else has signed in", () => saveSession(sessionOf("b"))],
      ["the person has signed out", () => clearSession()],
    ])("sends nothing once %s", async (_, change) => {
      const api = down("PUT /account/home");
      const calls = serve({}, api.refuse);
      await saveHeldAnswers(ALL);
      const { length } = calls;
      await change();
      await pass(3_600_000);
      expect(calls).toHaveLength(length);
    });

    it("leaves no timer behind a sign-out", async () => {
      serve({}, () => true);
      await saveHeldAnswers(ALL);
      expect(jest.getTimerCount()).toBe(1);
      await clearSession();
      expect(jest.getTimerCount()).toBe(0);
    });
  });

  describe("what onboarding asks nobody again (#922)", () => {
    const FIELDS = { height: 172, education: "maisteri", languages: ["fi"], intent: "casual" };
    const three = ["sunday", "teach_me", "overrated"].map((key) => ({ key, answer: "x" }));

    it("is what the phone brought, saved or not", async () => {
      serve({}, () => true);
      await saveHeldAnswers({ ...ALL, fields: FIELDS, prompts: three } as HeldAnswers);
      expect([...givenBeforeBank()].sort()).toEqual([
        "age_window",
        "education",
        "gender",
        "height",
        "home",
        "intent",
        "languages",
        "name",
        "photos",
        "prompts",
        "seeks",
      ]);
    });

    it.each<[string, Partial<HeldAnswers>, string[]]>([
      ["nothing", {}, []],
      ["a name of spaces", { name: "  " }, []],
      ["whom one seeks without its consent", { seeks: ["man"] }, []],
      ["an answer that is no step", { bio: "I bake.", fields: { drinking: "never" } }, []],
      ["two questions of the three", { prompts: three.slice(1) } as Partial<HeldAnswers>, []],
      ["one photo", { photos: PHOTOS.slice(1) }, ["photos"]],
      ["the word that the photos could not be opened", { withoutPhotos: true }, ["photos"]],
    ])("with %s", async (_, held, steps) => {
      serve();
      await saveHeldAnswers({ ...held, at: NOW });
      expect([...givenBeforeBank()]).toEqual(steps);
    });

    it("is nothing for a sign-in with nothing held, and for the next person", async () => {
      serve();
      await saveHeldAnswers(null);
      expect(givenBeforeBank().size).toBe(0);
      await saveHeldAnswers(ALL);
      expect(givenBeforeBank().size).toBeGreaterThan(0);
      await saveSession(sessionOf("b"));
      expect(givenBeforeBank().size).toBe(0);
    });
  });

  // The sign-in says so before home opens (SignInScreen): their profile was kept (the maintainer, 01/01/2027).
  describe("whether whoever brought the answers had a profile already", () => {
    it.each<[string, Partial<Account>, boolean]>([
      ["nobody with a new account", {}, false],
      ["nobody whose account has answers and no name", { gender: "man", home: KALLIO }, false],
      ["nobody with a profile begun and no name in it", { profile: { bio: "Mine." } }, false],
      ["somebody with a name on the account", { profile: { displayName: "Iida" } }, true],
      [
        "somebody who owes the terms a yes",
        { profile: { displayName: "Iida" }, terms: null },
        true,
      ],
    ])("says it of %s", async (_, account, had) => {
      serve(account);
      await saveHeldAnswers(ALL);
      expect(hadProfile()).toBe(had);
    });

    it("says nothing while the account cannot be read, and what the first read finds once it can", async () => {
      serve({}, () => true);
      await saveHeldAnswers(ALL);
      expect(hadProfile()).toBe(false);
      serve({ profile: { displayName: "Iida" } });
      await saveWaitingAnswers();
      expect(hadProfile()).toBe(true);
    });

    it("takes no name this sign-in saved for one that was there", async () => {
      const calls = serve({}, (line) => line === "PUT /account/home");
      await saveHeldAnswers(ALL);
      expect(sent(calls, "PUT /profile")).toMatchObject({ displayName: "Aino" });
      // The home waits for another try, which reads an account with the name on it.
      expect(answersWaiting()).toBe(true);
      await saveWaitingAnswers();
      expect(lines(calls).filter((line) => line === "GET /onboarding")).toHaveLength(2);
      expect(hadProfile()).toBe(false);
    });

    it("says it of nobody who signs in next, nor of a sign-in that brought nothing", async () => {
      serve({ profile: { displayName: "Iida" } });
      await saveHeldAnswers(ALL);
      await saveSession(sessionOf("b"));
      expect(hadProfile()).toBe(false);
      await saveHeldAnswers(null);
      expect(hadProfile()).toBe(false);
    });
  });

  describe("before the terms are the account's", () => {
    it.each([
      ["the terms", { terms: null }],
      ["the privacy notice", { privacy: null }],
    ])(
      "saves nothing until the account has accepted %s, then everything, once",
      async (_, account) => {
        // An acceptance that did not land: onboarding's welcome step asks it first, then the rest.
        const calls = serve(account);
        await saveHeldAnswers(ALL);
        expect(lines(calls)).toEqual(["GET /onboarding"]);

        const after = serve();
        await saveWaitingAnswers();
        expect(lines(after)).toContain("PUT /profile");
        expect(lines(after)).toContain("PUT /account/home");
        const count = after.length;
        await saveWaitingAnswers();
        expect(after).toHaveLength(count);
      },
    );

    it("does not save twice when asked again while a save runs", async () => {
      const calls = serve();
      await Promise.all([saveHeldAnswers(ALL), saveWaitingAnswers()]);
      expect(lines(calls).filter((line) => line === "GET /onboarding")).toHaveLength(1);
    });
  });

  it("with nothing held saves nothing, and forgets what the person who signed in before left", async () => {
    let calls = serve({ terms: null });
    await saveHeldAnswers(ALL);
    calls = serve();
    await saveHeldAnswers(null);
    await saveWaitingAnswers();
    expect(calls).toEqual([]);
    expect(takeHeldPhotos()).toEqual([]);
    expect(takeArrival()).toBe(false);
  });

  // What waits in memory for onboarding, which can open before the next sign-in
  // has saved anything of its own: the photos to upload, the answers the terms
  // held back, and that the sign-in brought any (#880, #863).
  describe.each<[string, () => Promise<void>]>([
    ["somebody else has signed in", () => saveSession(sessionOf("b"))],
    ["the person has signed out", () => clearSession()],
  ])("once %s", (_, change) => {
    it("gives the photos, the waiting answers and the arrival of the sign-in before to nobody", async () => {
      let calls = serve({ terms: null });
      await saveHeldAnswers(ALL);
      await change();
      expect(takeHeldPhotos()).toEqual([]);
      expect(takeArrival()).toBe(false);
      expect(answersWaiting()).toBe(false);
      // Nor are they saved from the welcome step of whoever is here now.
      calls = serve();
      await saveWaitingAnswers();
      expect(calls).toEqual([]);
    });
  });

  it("still gives them to the person who brought them", async () => {
    serve({ terms: null });
    await saveHeldAnswers(ALL);
    expect(answersWaiting()).toBe(true);
    expect(takeArrival()).toBe(true);
    expect(takeHeldPhotos()).toEqual(PHOTOS);
  });

  it.each([
    ["refused", () => refused()],
    [
      "unreachable",
      () => {
        throw new TypeError("Network request failed");
      },
    ],
  ])(
    "never throws when the account's status is %s, and saves once it can be read",
    async (_, answer) => {
      const fetchMock = jest.fn(async () => answer());
      globalThis.fetch = fetchMock as unknown as typeof fetch;
      await expect(saveHeldAnswers(ALL)).resolves.toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const calls = serve();
      await saveWaitingAnswers();
      expect(lines(calls)).toContain("PUT /profile");
    },
  );

  // Each save takes the session of the moment it is sent, and a phone's request
  // has no time limit: one that hung past a sign-out let the rest of one
  // person's answers go to the next person's account (#880).
  describe("when the session it saves for ends under it", () => {
    const ALL_LINES = [
      "GET /onboarding",
      "PUT /account/gender",
      "POST /consents special_category",
      "PUT /preferences",
      "PUT /account/home",
      "GET /profile",
      "PUT /profile",
    ];
    describe.each<[string, () => Promise<void>]>([
      ["and somebody else signs in", () => saveSession(sessionOf("b"))],
      ["and nobody signs in", () => clearSession()],
    ])("%s", (_, change) => {
      it.each(ALL_LINES.map((line, at) => [line, ALL_LINES.slice(0, at + 1)] as const))(
        "sends nothing after %s",
        async (line, sent) => {
          const calls = serve();
          const go = holdTheAnswerTo(line);
          const saving = saveHeldAnswers(ALL);
          await waitFor(() => expect(lines(calls)).toEqual(sent));
          await change();
          go();
          await expect(saving).resolves.toBeUndefined();
          expect(lines(calls)).toEqual(sent);
        },
      );

      it("sends the profile no second time, without the words, after a refusal that came once the session was over", async () => {
        const calls = serve({}, (line) =>
          line === "PUT /profile" ? refused("text_contact_details", 422) : false,
        );
        const go = holdTheAnswerTo("PUT /profile");
        const saving = saveHeldAnswers(ALL);
        await waitFor(() => expect(lines(calls)).toContain("PUT /profile"));
        await change();
        go();
        await saving;
        expect(lines(calls).filter((line) => line === "PUT /profile")).toHaveLength(1);
        expect(lines(calls).at(-1)).toBe("PUT /profile");
      });

      it("leaves the photo files alone when the account turns out to have its photos", async () => {
        new Directory(Paths.cache, "kumpa-held-photos").create({ idempotent: true });
        for (const photo of PHOTOS) files.set(photo.uri, "resized");
        const calls = serve({ photos: true });
        const go = holdTheAnswerTo("GET /onboarding");
        const saving = saveHeldAnswers(ALL);
        await waitFor(() => expect(lines(calls)).toEqual(["GET /onboarding"]));
        await change();
        go();
        await saving;
        // They may be the next person's by now, picked before their bank login.
        expect(files.size).toBe(PHOTOS.length);
      });
    });

    it("leaves the home the next person saved meanwhile as they saved it", async () => {
      const calls = serve();
      const go = holdTheAnswerTo("POST /consents special_category");
      const first = saveHeldAnswers(ALL);
      await waitFor(() => expect(lines(calls)).toContain("POST /consents special_category"));
      await saveSession(sessionOf("b"));
      await saveHeldAnswers({ at: NOW, postalCode: "00530" });
      go();
      await first;
      // Asked for once only: a second save would have put the first person's home over it.
      expect(lines(calls).filter((line) => line === "PUT /account/home")).toHaveLength(1);
    });

    it("sends nothing of the first person's when their own wait ends after the next sign-in", async () => {
      serve({ terms: null });
      await saveHeldAnswers(ALL);
      // Onboarding's welcome step, the terms in by now, waits for the account's status.
      const calls = serve();
      const go = holdTheAnswerTo("GET /onboarding");
      const late = saveWaitingAnswers();
      await waitFor(() => expect(lines(calls)).toEqual(["GET /onboarding"]));
      await saveSession(sessionOf("b"));
      const theirs = serve();
      await saveHeldAnswers({ at: NOW, postalCode: "00530" });
      go();
      await late;
      expect(lines(theirs)).toEqual(["GET /onboarding", "PUT /account/home"]);
    });

    it("leaves what the next person brought from the phone, for their onboarding", async () => {
      const calls = serve({ terms: null });
      const go = holdTheAnswerTo("GET /onboarding");
      const first = saveHeldAnswers(ALL);
      await waitFor(() => expect(lines(calls)).toEqual(["GET /onboarding"]));
      await saveSession(sessionOf("b"));
      // The next person's own sign-in is answered at once, and finds the terms missing too.
      serve({ terms: null });
      await saveHeldAnswers({ at: NOW, name: "Eino", photos: [PHOTOS[1]] } as HeldAnswers);
      go();
      await first;
      // The first person's late answer puts nothing of theirs in the way.
      expect(takeHeldPhotos()).toEqual([PHOTOS[1]]);
      expect(takeArrival()).toBe(true);
      const later = serve();
      await saveWaitingAnswers();
      expect(sent(later, "PUT /profile")).toMatchObject({ displayName: "Eino" });
    });
  });

  // A person who swipes back while "Signing you in…" stands opens onboarding
  // before the sign-in has handed over what it brought. Its clean-up took the
  // photos then, and they had to be picked again (#898).
  describe("the photos on their way from a sign-in", () => {
    /** The two photos as files of the app's own, in the folder a removal takes whole. */
    const onThePhone = () => {
      new Directory(Paths.cache, "kumpa-held-photos").create({ idempotent: true });
      for (const photo of PHOTOS) files.set(photo.uri, "resized");
    };
    const kept = () => files.size === PHOTOS.length;

    it("removes files left behind when no sign-in is bringing any", () => {
      onThePhone();
      forgetStrayFiles();
      expect(files.size).toBe(0);
    });

    it("leaves them alone from before the sign-in's first request until it brings nothing after all", () => {
      onThePhone();
      const bringsNothing = expectHeldAnswers();
      forgetStrayFiles();
      expect(kept()).toBe(true);
      bringsNothing();
      forgetStrayFiles();
      expect(files.size).toBe(0);
    });

    it("leaves them alone for the latest sign-in when one before it ends", () => {
      onThePhone();
      const first = expectHeldAnswers();
      const latest = expectHeldAnswers();
      first();
      forgetStrayFiles();
      expect(kept()).toBe(true);
      latest();
      forgetStrayFiles();
      expect(files.size).toBe(0);
    });

    it("leaves them alone once handed over, while they go up too, until they are done with", async () => {
      onThePhone();
      serve();
      expectHeldAnswers();
      await saveHeldAnswers(ALL);
      expect(heldPhotosWait()).toBe(true);
      forgetStrayFiles();
      expect(kept()).toBe(true);
      // Onboarding has them: they wait for nobody any more, and their files still do.
      expect(takeHeldPhotos()).toEqual(PHOTOS);
      expect(heldPhotosWait()).toBe(false);
      forgetStrayFiles();
      expect(kept()).toBe(true);
      forgetHeldPhotos();
      expect(files.size).toBe(0);
      // And what is left behind after that is nobody's.
      onThePhone();
      forgetStrayFiles();
      expect(files.size).toBe(0);
    });

    it("gives the photos handed back to the next screen, and tells one already open", async () => {
      onThePhone();
      serve();
      await saveHeldAnswers(ALL);
      takeHeldPhotos();
      const look = jest.fn();
      const stop = onBrought(look);
      returnHeldPhotos(sessionGeneration(), []);
      expect(look).not.toHaveBeenCalled();
      expect(heldPhotosWait()).toBe(false);
      returnHeldPhotos(sessionGeneration(), PHOTOS.slice(1));
      expect(look).toHaveBeenCalledTimes(1);
      expect(takeHeldPhotos()).toEqual(PHOTOS.slice(1));
      stop();
    });

    it("gives photos handed back to nobody once their session is over", async () => {
      serve();
      await saveHeldAnswers(ALL);
      takeHeldPhotos();
      const theirs = sessionGeneration();
      await saveSession(sessionOf("b"));
      returnHeldPhotos(theirs, PHOTOS);
      expect(heldPhotosWait()).toBe(false);
      expect(takeHeldPhotos()).toEqual([]);
    });

    it("never puts one person's photos handed back late among the next person's", async () => {
      serve();
      await saveHeldAnswers(ALL);
      takeHeldPhotos();
      const theirs = sessionGeneration();
      await saveSession(sessionOf("b"));
      const next = PHOTOS.slice(0, 1).map((photo) => ({ ...photo, uri: "file:///next.jpg" }));
      await saveHeldAnswers({ ...ALL, photos: next });
      returnHeldPhotos(theirs, PHOTOS);
      expect(takeHeldPhotos()).toEqual(next);
      // Nor once the next person's own are on their way up.
      returnHeldPhotos(theirs, PHOTOS);
      expect(heldPhotosWait()).toBe(false);
    });

    it("removes what a sign-in brought once its session is over", async () => {
      onThePhone();
      serve();
      await saveHeldAnswers(ALL);
      await clearSession();
      expect(heldPhotosWait()).toBe(false);
      forgetStrayFiles();
      expect(files.size).toBe(0);
    });

    it("removes files left behind after a sign-in that held nothing", async () => {
      expectHeldAnswers();
      await saveHeldAnswers(null);
      expect(heldPhotosWait()).toBe(false);
      onThePhone();
      forgetStrayFiles();
      expect(files.size).toBe(0);
    });

    it("hands everything over before the acceptances are in, and saves the answers after them", async () => {
      const agreed = deferred<void>();
      const calls = serve();
      const saving = saveHeldAnswers(ALL, agreed.promise);
      expect(heldPhotosWait()).toBe(true);
      expect(answersWaiting()).toBe(true);
      expect(takeArrival()).toBe(true);
      expect(calls).toEqual([]);
      agreed.resolve();
      await saving;
      expect(lines(calls)[0]).toBe("GET /onboarding");
      expect(lines(calls)).toContain("PUT /profile");
      expect(answersWaiting()).toBe(false);
    });

    it("saves nothing when the session ends while the acceptances are on their way", async () => {
      const agreed = deferred<void>();
      const calls = serve();
      const saving = saveHeldAnswers(ALL, agreed.promise);
      await saveSession(sessionOf("b"));
      agreed.resolve();
      await saving;
      expect(calls).toEqual([]);
    });

    it("tells a screen already open twice: that they are here, and that the answers are saved", async () => {
      const agreed = deferred<void>();
      const calls = serve();
      const told: [boolean, number][] = [];
      const stop = onBrought(() => told.push([heldPhotosWait(), calls.length]));
      const saving = saveHeldAnswers(ALL, agreed.promise);
      expect(told).toEqual([[true, 0]]);
      agreed.resolve();
      await saving;
      expect(told).toEqual([
        [true, 0],
        [true, calls.length],
      ]);
      expect(calls.length).toBeGreaterThan(0);
      stop();
      await saveHeldAnswers(null);
      expect(told).toHaveLength(2);
    });

    it("tells the next person's screen nothing of a save that ends under their session", async () => {
      const calls = serve();
      const go = holdTheAnswerTo("GET /onboarding");
      const saving = saveHeldAnswers(ALL);
      await waitFor(() => expect(lines(calls)).toEqual(["GET /onboarding"]));
      await saveSession(sessionOf("b"));
      const look = jest.fn();
      const stop = onBrought(look);
      go();
      await saving;
      expect(look).not.toHaveBeenCalled();
      stop();
    });

    it("leaves the files of an account that has its photos to onboarding, when that is sending them", async () => {
      onThePhone();
      const calls = serve({ photos: true });
      const go = holdTheAnswerTo("GET /onboarding");
      const saving = saveHeldAnswers(ALL);
      await waitFor(() => expect(lines(calls)).toEqual(["GET /onboarding"]));
      // The first two went up while the status was read: that is why none is missing.
      expect(takeHeldPhotos()).toEqual(PHOTOS);
      go();
      await saving;
      expect(kept()).toBe(true);
    });
  });
});

// The question answered aloud before the bank (ADR-086 §2): up by itself once
// the terms are the account's, behind whatever the person is reading.
describe("the voice answer brought from before the bank", () => {
  const SAID = {
    uri: "file:///cache/kumpa-voice/1-1.wav",
    question: "worst_joke",
    durationMs: 4200,
  } as const;
  const stored = {
    id: "0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a01",
    question: "worst_joke",
    durationMs: 4200,
    state: "pending",
    rejectionReason: null,
    createdAt: "2026-12-29T12:00:00.000Z",
  };
  const up = { status: 200, body: JSON.stringify(stored) };
  const turned = (status: number, code = "x") => ({
    status,
    body: JSON.stringify({ error: { code, message: "x", requestId: "r" } }),
  });
  /** The account's own answer as `GET /voice` gives it, each call in turn, the last one for good. */
  const has =
    (...answers: (object | null | "down")[]) =>
    (line: string) => {
      if (line !== "GET /voice") return false;
      const voice = answers.length > 1 ? answers.shift() : answers[0];
      return voice === "down" ? refused() : json({ voice: voice ?? null });
    };
  /** A turn of the clock: the upload stands on timers of its own. */
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 20));
  const RealXhr = globalThis.XMLHttpRequest;
  const RealFormData = globalThis.FormData;
  beforeEach(() => {
    FakeXhr.install();
    files.set(SAID.uri, "sound");
    new Directory(Paths.cache, "kumpa-voice").create({ idempotent: true });
  });
  afterAll(() => {
    globalThis.XMLHttpRequest = RealXhr;
    globalThis.FormData = RealFormData;
  });

  it("goes up once, after the other answers, and its file goes", async () => {
    FakeXhr.answers = [up];
    const calls = serve({}, has(null));
    await saveHeldAnswers({ ...ALL, voice: SAID });
    await settle();
    expect(lines(calls).at(-1)).toBe("GET /voice");
    expect(partsOf(FakeXhr.sent[0])).toEqual([
      expect.objectContaining({ string: "worst_joke" }),
      expect.objectContaining({ uri: SAID.uri }),
    ]);
    expect(files.has(SAID.uri)).toBe(false);
    await sendHeldVoice();
    expect(FakeXhr.sent).toHaveLength(1);
  });

  it("leaves an account's own as it is, and drops the one brought", async () => {
    serve({}, has(stored));
    await saveHeldAnswers({ ...ALL, voice: SAID });
    await settle();
    expect(FakeXhr.sent).toEqual([]);
    expect(files.has(SAID.uri)).toBe(false);
  });

  it("waits for the terms, and is still there once they are the account's", async () => {
    FakeXhr.answers = [up];
    const calls = serve({ terms: null }, has(null));
    await saveHeldAnswers({ ...ALL, voice: SAID });
    await sendHeldVoice();
    expect(lines(calls)).not.toContain("GET /voice");
    // The clean-up as a screen opens leaves what waits.
    forgetStrayFiles();
    expect(files.has(SAID.uri)).toBe(true);
    serve({}, has(null));
    await saveWaitingAnswers();
    await settle();
    expect(FakeXhr.sent).toHaveLength(1);
  });

  it.each<[string, () => ReturnType<typeof has>, { status: number; body: string }[]]>([
    ["the account could not be read", () => has("down", null), [up]],
    ["the store was down", () => has(null), [turned(503), up]],
  ])("is kept when %s, and goes up on the second try", async (_, answers, uploads) => {
    FakeXhr.answers = uploads;
    serve({}, answers());
    await saveHeldAnswers({ ...ALL, voice: SAID });
    await settle();
    expect(files.has(SAID.uri)).toBe(true);
    const before = FakeXhr.sent.length;
    await sendHeldVoice();
    expect(FakeXhr.sent).toHaveLength(before + 1);
    expect(files.has(SAID.uri)).toBe(false);
  });

  it("goes up by itself after a while, with nothing else left to save (#922)", async () => {
    jest.useFakeTimers({ doNotFake: ["performance"] });
    try {
      FakeXhr.answers = [turned(503), up];
      serve({}, has(null));
      await saveHeldAnswers({ ...ALL, voice: SAID });
      await jest.advanceTimersByTimeAsync(100);
      expect(FakeXhr.sent).toHaveLength(1);
      expect(files.has(SAID.uri)).toBe(true);
      await jest.advanceTimersByTimeAsync(3_000);
      expect(FakeXhr.sent).toHaveLength(2);
      expect(files.has(SAID.uri)).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([400, 413, 415, 422])(
    "is given up on when the API would not have it: %i",
    async (status) => {
      FakeXhr.answers = [turned(status)];
      serve({}, has(null));
      await saveHeldAnswers({ ...ALL, voice: SAID });
      await settle();
      expect(files.has(SAID.uri)).toBe(false);
      await sendHeldVoice();
      expect(FakeXhr.sent).toHaveLength(1);
    },
  );

  it("is sent once when it is asked for twice at a time", async () => {
    FakeXhr.answers = [up];
    serve({}, has(null));
    await saveHeldAnswers({ ...ALL, voice: SAID });
    await sendHeldVoice();
    await settle();
    expect(FakeXhr.sent).toHaveLength(1);
  });

  it.each<[string, () => Promise<void>]>([
    ["somebody else has signed in", () => saveSession(sessionOf("b"))],
    ["the person has signed out", () => clearSession()],
  ])("goes to nobody once %s, and its file goes", async (_, change) => {
    const calls = serve({}, has(null));
    const go = holdTheAnswerTo("GET /voice");
    await saveHeldAnswers({ ...ALL, voice: SAID });
    await waitFor(() => expect(lines(calls)).toContain("GET /voice"));
    await change();
    go();
    await settle();
    expect(FakeXhr.sent).toEqual([]);
    expect(files.has(SAID.uri)).toBe(false);
  });

  it("goes with the clean-up as a screen opens where no sign-in brings it", async () => {
    const over = expectHeldAnswers();
    forgetStrayFiles();
    expect(files.has(SAID.uri)).toBe(true);
    over();
    forgetStrayFiles();
    expect(files.has(SAID.uri)).toBe(false);
  });
});
