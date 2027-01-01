import { otherGuildOf, PROFILE_FIELDS, PROMPTS_MAX } from "@kuutti/schema";
import { Directory, File } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import * as fc from "fast-check";
import { Platform } from "react-native";
import { deferred } from "@/test/deferred";
import {
  bindHeldAnswers,
  consentHeld,
  dropHeldAnswers,
  dropUnboundConsent,
  forgetPhoto,
  forgetPhotos,
  HELD_ANSWERS_FOR_MS,
  HELD_PHOTOS_MAX,
  type HeldAnswers,
  type HeldPhoto,
  heldAnswersNow,
  holdAnswers,
  keepPhoto,
  readHeldAnswers,
  reclaimConsent,
  releaseConsent,
  takeHeldAnswers,
  withdrawHeldConsent,
} from "./held-answers";

const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};
const { __files: files } = jest.requireMock("expo-file-system") as { __files: Map<string, string> };
const KEY = "kuutti.heldAnswers";
const FOLDER = "file:///cache/kumpa-held-photos/";
const NOW = Date.parse("2026-11-19T10:00:00.000Z");
const CONSENT = { version: "2026-10-1", locale: "fi" } as const;
/** Every answer an app has asked before the bank, as the keychain keeps them: the consent is never there. */
const STORED = {
  name: "Aino",
  gender: "non_binary",
  seeks: ["man"],
  ageWindow: { min: 28, max: 40 },
  postalCode: "00530",
  showArea: true,
  fields: {
    intent: "long_term",
    identityLabel: ["agender", "questioning"],
    monogamy: "monogamous",
    height: 172,
    religion: "agnostic",
    politics: ["vihr"],
    smoking: "while_drinking",
    education: "maisteri",
    university: ["aalto"],
    status: ["student", "at_work"],
    occupationTitle: "Baker",
    languages: ["fi", "sv"],
  },
  hiddenFields: ["religion", "smoking"],
  bio: "I bake and I row.",
  prompts: [{ key: "sunday", answer: "Rye bread" }],
  step: "photos",
} satisfies Omit<HeldAnswers, "at">;
const ALL: Omit<HeldAnswers, "at"> = { ...STORED, specialCategory: CONSENT };
const picked = (n: number): HeldPhoto => ({
  uri: `file:///picker/${n}.jpg`,
  width: 1200,
  height: 1600,
  mimeType: "image/jpeg",
});
const SIX = ["sunday", "ask_me", "overrated", "first_date", "never_again", "bad_day"];
const AALTO_GUILD = otherGuildOf("aalto");
const HELSINKI_GUILD = otherGuildOf("helsinki");
/** The question answered aloud, with where its file would lie (ADR-086). */
const SAID = {
  uri: "file:///cache/kumpa-voice/1-1.wav",
  question: "worst_joke",
  durationMs: 4200,
} as const;
const A = "a".repeat(64);
const B = "b".repeat(64);
/** The mark of the shape the store's answers are in (#958). */
const MARK = { version: 2 };
/** What the store holds, without the mark that every write leaves. */
const stored = () => {
  const raw = store.get(KEY);
  if (raw === undefined) return undefined;
  const { version, ...answers } = JSON.parse(raw) as Record<string, unknown>;
  expect({ version }).toEqual(MARK);
  return answers;
};
const keepAsIs = (value: unknown) => store.set(KEY, JSON.stringify(value));
const keep = (answers: object) => keepAsIs({ ...MARK, ...answers });

beforeEach(async () => {
  // The consent lives in the module: each test starts with none.
  await dropHeldAnswers();
  store.delete(KEY);
  files.clear();
  jest.clearAllMocks();
});
afterEach(() => jest.restoreAllMocks());

/** The keychain's next answer to `call`, held until the test lets it go. */
function holdNext(call: unknown) {
  const [asked, turn] = [deferred<void>(), deferred<void>()];
  const mock = call as jest.Mock;
  const plain = mock.getMockImplementation() as (...args: unknown[]) => Promise<void>;
  mock.mockImplementationOnce(async (...args: unknown[]) => {
    asked.resolve();
    await turn.promise;
    return plain(...args);
  });
  return { asked: asked.promise, letGo: () => turn.resolve() };
}

describe("held answers (#863, ADR-010 §23)", () => {
  it("keeps each answer in this phone's keychain only, with the time of the last", async () => {
    await holdAnswers({ name: "Aino" }, NOW);
    await holdAnswers({ gender: "woman" }, NOW + 1000);
    expect(stored()).toEqual({ name: "Aino", gender: "woman", at: NOW + 1000 });
    // Readable while the phone is unlocked, never on another phone.
    for (const call of (SecureStore.setItemAsync as jest.Mock).mock.calls) {
      expect(call[0]).toBe(KEY);
      expect(call[2]).toEqual({ keychainAccessible: "WHEN_UNLOCKED_THIS_DEVICE_ONLY" });
    }
    expect(await readHeldAnswers(NOW + 2000)).toEqual({
      name: "Aino",
      gender: "woman",
      at: NOW + 1000,
    });
  });

  it("removes an answer set to nothing, and leaves the others", async () => {
    keep({ ...STORED, at: NOW });
    const next = await holdAnswers({ bio: undefined, name: "Aino K" }, NOW + 1);
    expect(next).not.toHaveProperty("bio");
    const { bio: _bio, ...rest } = STORED;
    expect(stored()).toEqual({ ...rest, name: "Aino K", at: NOW + 1 });
  });

  it("Held answers go thirty days after the last answer", async () => {
    expect(HELD_ANSWERS_FOR_MS).toBe(30 * 24 * 60 * 60 * 1000);
    const photo = await keepPhoto(picked(1), NOW);
    await holdAnswers({ ...ALL, photos: [photo] }, NOW);
    // Each new answer moves the thirty days on.
    const later = NOW + HELD_ANSWERS_FOR_MS;
    await holdAnswers({ name: "Aino K" }, later);
    // At thirty days exactly they are read, with the photo and its file.
    expect(await readHeldAnswers(later + HELD_ANSWERS_FOR_MS)).toMatchObject({
      name: "Aino K",
      photos: [photo],
    });
    expect([...files.keys()]).toEqual([photo.uri]);
    // A millisecond past them they are removed as they are read, the file with them.
    expect(await readHeldAnswers(later + HELD_ANSWERS_FOR_MS + 1)).toBeNull();
    expect(store.has(KEY)).toBe(false);
    expect(files.size).toBe(0);
  });

  it("removes answers from the future, a clock turned back", async () => {
    keep({ ...STORED, at: NOW });
    expect(await readHeldAnswers(NOW)).not.toBeNull();
    keep({ ...STORED, at: NOW + 1 });
    expect(await readHeldAnswers(NOW)).toBeNull();
    expect(store.has(KEY)).toBe(false);
  });

  it("holds the first answer from now when the earlier ones are thirty days old", async () => {
    keep({ ...STORED, at: NOW });
    const next = await holdAnswers({ name: "Sam" }, NOW + HELD_ANSWERS_FOR_MS + 1);
    expect(next).toEqual({ name: "Sam", at: NOW + HELD_ANSWERS_FOR_MS + 1 });
  });

  it.each([
    ["nothing at all", undefined],
    ["text that is not JSON", "{"],
    ["a number", "7"],
    ["null", "null"],
    ["a list", "[]"],
    ["an object with no time", JSON.stringify(STORED)],
    ["a time that is text", JSON.stringify({ ...STORED, at: String(NOW) })],
    ["a time that is no number", '{"at": 1e999}'],
  ])("reads %s as no answers", async (_, raw) => {
    if (raw !== undefined) store.set(KEY, raw);
    expect(await readHeldAnswers(NOW)).toBeNull();
    // What cannot be read is removed.
    expect(store.has(KEY)).toBe(false);
  });

  it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    ["a name longer than a name may be", { name: "x".repeat(21) }, {}],
    ["a name at the limit", { name: "x".repeat(20) }, { name: "x".repeat(20) }],
    ["a gender no longer known", { gender: "robot" }, {}],
    // Whom one seeks is a hard filter: one value no longer known leaves it all out.
    ["somebody sought no longer known", { seeks: ["man", "robot"] }, {}],
    ["somebody sought twice", { seeks: ["man", "man"] }, {}],
    ["more sought than there are", { seeks: ["man", "woman", "non_binary", "man"] }, {}],
    ["nobody sought", { seeks: [] }, {}],
    ["whom one seeks as text", { seeks: "man" }, {}],
    ["ages the wrong way round", { ageWindow: { min: 40, max: 28 } }, {}],
    ["an age under eighteen", { ageWindow: { min: 17, max: 28 } }, {}],
    ["a postal code of three digits", { postalCode: "123" }, {}],
    ["the profile's answers as a list", { fields: ["long_term"] }, {}],
    ["no answer that reads", { fields: { intent: "nope" } }, {}],
    [
      "one of the profile's answers that does not read, beside one that does",
      { fields: { intent: "casual", height: 300, smoking: "nope", madeUp: "x" } },
      { fields: { intent: "casual" } },
    ],
    [
      "a guild of a school that is not named",
      { fields: { university: ["helsinki"], guild: [AALTO_GUILD] } },
      { fields: { university: ["helsinki"] } },
    ],
    [
      "a guild with no school at all",
      { fields: { height: 172, guild: [AALTO_GUILD] } },
      { fields: { height: 172 } },
    ],
    [
      "one guild of a school named, one of another",
      { fields: { university: ["helsinki"], guild: [AALTO_GUILD, HELSINKI_GUILD] } },
      { fields: { university: ["helsinki"], guild: [HELSINKI_GUILD] } },
    ],
    [
      "an answer no card carries, and one twice, among those left off the card",
      { hiddenFields: ["smoking", "drinking", "smoking", 7] },
      { hiddenFields: ["smoking"] },
    ],
    [
      "a height an earlier build left off the card, which is always on it (#960)",
      { hiddenFields: ["height", "smoking"] },
      { hiddenFields: ["smoking"] },
    ],
    [
      "the name of a school abroad with that school",
      { fields: { university: ["abroad"], universityAbroad: "Tartu" } },
      { fields: { university: ["abroad"], universityAbroad: "Tartu" } },
    ],
    [
      "the name of a school abroad with another school alone",
      { fields: { university: ["aalto"], universityAbroad: "Tartu" } },
      { fields: { university: ["aalto"] } },
    ],
    [
      "the name of a school abroad with no school",
      { fields: { height: 172, universityAbroad: "Tartu" } },
      { fields: { height: 172 } },
    ],
    [
      "a hobby in the person's words with Something else",
      { fields: { hobbies: ["yoga", "other"], hobbyOther: "Beekeeping" } },
      { fields: { hobbies: ["yoga", "other"], hobbyOther: "Beekeeping" } },
    ],
    [
      "a hobby in the person's words with others alone",
      { fields: { hobbies: ["yoga"], hobbyOther: "Beekeeping" } },
      { fields: { hobbies: ["yoga"] } },
    ],
    [
      "a hobby in the person's words with no hobby",
      { fields: { height: 172, hobbyOther: "Beekeeping" } },
      { fields: { height: 172 } },
    ],
    [
      "an answer on the relationship structure from before there were four (#960)",
      { fields: { height: 172, monogamy: "non_monogamous" } },
      { fields: { height: 172 } },
    ],
    ["words longer than they may be", { bio: "x".repeat(501) }, {}],
    ["words of spaces", { bio: "   " }, {}],
    ["the ready line an earlier build held", { bioPreset: "photos_speak" }, {}],
    [
      "the area of a home",
      { postalCode: "00530", showArea: true },
      { postalCode: "00530", showArea: true },
    ],
    ["the area of no home", { showArea: true }, {}],
    ["an area in a word", { postalCode: "00530", showArea: "yes" }, { postalCode: "00530" }],
    [
      "the town, which a card shows unasked",
      { postalCode: "00530", showArea: false },
      { postalCode: "00530" },
    ],
    [
      "questions that do not read, and one twice",
      {
        prompts: [
          { key: "sunday", answer: "Rye" },
          { key: "sunday", answer: "Oats" },
          { key: "nope", answer: "x" },
          { key: "ask_me", answer: " " },
          "sunday",
        ],
      },
      { prompts: [{ key: "sunday", answer: "Rye" }] },
    ],
    [
      "more questions than a profile takes",
      {
        prompts: [...SIX, "teach_me"].map((key) => ({ key, answer: "x" })),
      },
      { prompts: SIX.map((key) => ({ key, answer: "x" })) },
    ],
    ["a screen's name longer than any", { step: "x".repeat(41) }, {}],
    ["the photos gone past without", { withoutPhotos: true }, { withoutPhotos: true }],
    ["the photos gone past in a word", { withoutPhotos: "yes" }, {}],
    ["the photos not gone past", { withoutPhotos: false }, {}],
    ["an attempt that is no text", { attempt: 42 }, {}],
    ["an attempt longer than any", { attempt: "a".repeat(129) }, {}],
    // A consent in the store is no consent given in this run.
    ["a recording the phone no longer has", { voice: SAID }, {}],
    ["a recording of no question", { voice: { ...SAID, question: "nope" } }, {}],
    ["a recording as a list", { voice: [SAID] }, {}],
    ["a consent", { specialCategory: CONSENT }, {}],
    ["a key of no answer", { madeUp: "x" }, {}],
  ])("reads, of %s, what is left", async (_, value, read) => {
    keep({ at: NOW, step: "home", ...value });
    const step = "step" in value ? {} : { step: "home" };
    expect(await readHeldAnswers(NOW)).toEqual({ at: NOW, ...step, ...read });
  });

  it("reads each answer the walk writes back as it was held, and any one of them missing", async () => {
    const all = { ...STORED, at: NOW, attempt: A };
    keep(all);
    expect(await readHeldAnswers(NOW)).toEqual(all);
    for (const key of Object.keys(STORED)) {
      const { [key as keyof typeof STORED]: _gone, ...rest } = all;
      keep(rest);
      // The area is a home's, and goes with it.
      const { showArea: _area, ...without } = rest as typeof all;
      expect(await readHeldAnswers(NOW)).toEqual(key === "postalCode" ? without : rest);
    }
  });

  it("reads anything the keychain may hold as answers the app could write, or as none, and never as a consent", async () => {
    const KEYS = [...Object.keys(STORED), "photos", "at", "attempt"];
    // Any value in each place, often one the app writes, so the reads that keep something are many.
    const answer = fc.oneof(
      fc.jsonValue(),
      fc.constantFrom<unknown>(...Object.values(STORED), A, CONSENT),
    );
    const field = fc.oneof(
      fc.jsonValue(),
      fc.constantFrom<unknown>(...Object.values(STORED.fields)),
    );
    const fields = fc.record(
      Object.fromEntries(Object.keys(PROFILE_FIELDS).map((key) => [key, field])),
      { requiredKeys: [] },
    );
    const shaped = fc.record(
      {
        ...Object.fromEntries([...KEYS, "specialCategory"].map((key) => [key, answer])),
        // Marked as this app marks them, in another way, or not at all.
        version: fc.oneof(fc.constant<unknown>(MARK.version), fc.jsonValue()),
        at: fc.oneof({ weight: 4, arbitrary: fc.constant<unknown>(NOW) }, fc.jsonValue()),
        fields: fc.oneof(fields, answer),
      },
      { requiredKeys: [] },
    );
    // With keys of no answer beside them, which no read keeps.
    const withOthers = fc
      .tuple(shaped, fc.dictionary(fc.string({ maxLength: 12 }), fc.jsonValue(), { maxKeys: 3 }))
      .map(([answers, others]) => ({ ...others, ...answers }));
    let kept = 0;
    await fc.assert(
      fc.property(fc.oneof(fc.jsonValue(), shaped, withOthers), async (value) => {
        keepAsIs(value);
        // The read that does not wait says the same, and leaves the store as it is.
        const now = heldAnswersNow(NOW);
        expect(store.get(KEY)).toBe(JSON.stringify(value));
        const read = await readHeldAnswers(NOW);
        expect(now).toEqual(read);
        if (read === null) {
          // What does not read is removed as it is read.
          expect(store.has(KEY)).toBe(false);
          return;
        }
        kept += 1;
        expect(Object.keys(read).filter((key) => !KEYS.includes(key))).toEqual([]);
        expect(Object.keys(read.fields ?? {}).filter((key) => !(key in PROFILE_FIELDS))).toEqual(
          [],
        );
        expect(read.prompts?.length ?? 0).toBeLessThanOrEqual(PROMPTS_MAX);
        // Written back, it reads the same: nothing the parser keeps is one it would refuse.
        keep(read);
        expect(await readHeldAnswers(NOW)).toEqual(read);
      }),
      { seed: 863, numRuns: 400 },
    );
    // Not a property of reads that all came to nothing.
    expect(kept).toBeGreaterThan(50);
  });

  // What the app of 31/12/2026 and before wrote: no mark, and the answers in
  // the words of its own questions (#958; migration 0033 does the same to the
  // API's).
  describe("answers an app from before #958 held", () => {
    const older = async (answers: object) => {
      keepAsIs({ at: NOW, ...answers });
      const now = heldAnswersNow(NOW);
      const read = await readHeldAnswers(NOW);
      expect(now).toEqual(read);
      return read;
    };

    it("are all read, those it asked and this app asks after the bank among them", async () => {
      files.set(SAID.uri, "sound");
      const fields = {
        ...STORED.fields,
        drinking: "rarely",
        hobbies: ["yoga"],
        zodiac: "leo",
        nicotine: ["snus"],
      };
      const answers = { ...STORED, step: "bio", voice: SAID };
      const read = await older({
        ...answers,
        passed: true,
        fields: { ...fields, identityLabel: "agender" },
      });
      expect(read).toEqual({
        ...answers,
        fields: { ...fields, identityLabel: ["agender"] },
        hiddenFields: [...STORED.hiddenFields, "education"],
        at: NOW,
      });
    });

    it.each<[string, object, object]>([
      [
        "one's gender in more detail as a word of its own",
        { identityLabel: "non_binary" },
        { identityLabel: ["non_binary"] },
      ],
      ["a word that left the list, as no answer", { identityLabel: "two_spirit" }, {}],
      ["no such word at all", { identityLabel: 7 }, {}],
      [
        "vaping as other nicotine, and smoking unanswered",
        { smoking: "vaping" },
        { nicotine: ["vaping"] },
      ],
      [
        "vaping beside what was said of other nicotine",
        { smoking: "vaping", nicotine: ["snus", "pouches"] },
        { nicotine: ["vaping", "snus", "pouches"] },
      ],
      [
        "vaping in the place of no other nicotine",
        { smoking: "vaping", nicotine: ["none"] },
        { nicotine: ["vaping"] },
      ],
      [
        "how one smokes as it was",
        { smoking: "quitting", nicotine: ["none"] },
        { smoking: "quitting", nicotine: ["none"] },
      ],
    ])("read %s", async (_, was, is) => {
      const read = await older({ fields: { height: 172, ...was } });
      // And so once it is written in today's shape.
      await holdAnswers({ name: "Aino" }, NOW);
      expect(read?.fields).toEqual({ height: 172, ...is });
      expect((await readHeldAnswers(NOW))?.fields).toEqual(read?.fields);
    });

    it("keep the level of education off the card, which no card of that app had", async () => {
      expect((await older({ fields: { education: "kandi" } }))?.hiddenFields).toEqual([
        "education",
      ]);
      // A box ticked since is the person's word, and no later read unticks it.
      await holdAnswers({ hiddenFields: ["religion"] }, NOW);
      expect((await readHeldAnswers(NOW))?.hiddenFields).toEqual(["religion"]);
    });

    it.each<[string, string[], string[]]>([
      ["with smoking", ["smoking"], ["smoking", "education", "nicotine"]],
      [
        "once where it was off already",
        ["smoking", "nicotine"],
        ["smoking", "nicotine", "education"],
      ],
      ["not at all where smoking is on it", [], ["education"]],
    ])("keep vaping off the card %s", async (_, was, is) => {
      const read = await older({ fields: { smoking: "vaping" }, hiddenFields: was });
      expect(read?.hiddenFields).toEqual(is);
    });

    it("lose nothing else to an answer this app refuses", async () => {
      const read = await older({
        name: "Aino",
        bio: "I bake.",
        fields: { identityLabel: "two_spirit", intent: "casual", zodiac: "ophiuchus" },
        hiddenFields: "smoking",
      });
      expect(read).toEqual({
        name: "Aino",
        bio: "I bake.",
        fields: { intent: "casual" },
        hiddenFields: ["education"],
        at: NOW,
      });
    });
  });

  describe("the voice answer held before the bank (ADR-086)", () => {
    const sound = "kumpa-voice";
    beforeEach(() => files.set(SAID.uri, "sound"));

    it("is held with its question while its file is there, and found where an update of the app moved it", async () => {
      await holdAnswers({ name: "Aino", voice: SAID }, NOW);
      expect(await readHeldAnswers(NOW)).toEqual({ name: "Aino", voice: SAID, at: NOW });
      keep({ at: NOW, voice: { ...SAID, uri: `file:///before/${sound}/1-1.wav` } });
      expect(await readHeldAnswers(NOW)).toEqual({ voice: SAID, at: NOW });
      // Nothing is remembered of what else was stored with it.
      keep({ at: NOW, voice: { ...SAID, said: "my joke" } });
      expect(await readHeldAnswers(NOW)).toEqual({ voice: SAID, at: NOW });
      files.delete(SAID.uri);
      expect(await readHeldAnswers(NOW)).toEqual({ at: NOW });
    });

    it.each([
      ["nothing long", 0],
      ["shorter than nothing", -1],
      ["longer than thirty seconds", 30_001],
      ["as long as a word", "4200"],
      ["of no length at all", null],
    ])("is none where it is %s", async (_, durationMs) => {
      keep({ at: NOW, name: "Aino", voice: { ...SAID, durationMs } });
      expect(await readHeldAnswers(NOW)).toEqual({ name: "Aino", at: NOW });
    });

    it("goes with its file when the answers go, thirty days later or at once", async () => {
      await holdAnswers({ voice: SAID }, NOW);
      expect(await readHeldAnswers(NOW + HELD_ANSWERS_FOR_MS + 1)).toBeNull();
      expect(files.size).toBe(0);
      files.set(SAID.uri, "sound");
      await holdAnswers({ voice: SAID }, NOW);
      await dropHeldAnswers();
      expect(files.size).toBe(0);
    });

    it("is not said to be held for this run when the keychain refuses, since its file went", async () => {
      await holdAnswers({ voice: SAID }, NOW);
      (SecureStore.setItemAsync as jest.Mock).mockRejectedValueOnce(new Error("full"));
      expect(await holdAnswers({ name: "Aino" }, NOW + 1)).toEqual({ name: "Aino", at: NOW + 1 });
      expect(files.size).toBe(0);
    });

    it("goes to the exchange its attempt was bound to, with its file still there", async () => {
      await holdAnswers({ voice: SAID }, NOW);
      await bindHeldAnswers(A, NOW);
      expect(await takeHeldAnswers(A, NOW)).toEqual({ voice: SAID, at: NOW, attempt: A });
      expect(files.has(SAID.uri)).toBe(true);
      // Another attempt's gets nothing, and the file goes with the answers.
      await holdAnswers({ voice: SAID }, NOW);
      await bindHeldAnswers(A, NOW);
      expect(await takeHeldAnswers(B, NOW)).toBeNull();
      expect(files.size).toBe(0);
    });
  });

  describe("the photos held before the bank", () => {
    it("moves a picked photo into the app's own folder, under a name that says nothing, and the picked file goes", async () => {
      files.set("file:///picker/1.jpg", "one");
      files.set("file:///picker/2.jpg", "two");
      const one = await keepPhoto(picked(1), NOW);
      const two = await keepPhoto(picked(2), NOW);
      expect(one).toEqual({ ...picked(1), uri: one.uri });
      expect(one.uri).toMatch(/^file:\/\/\/cache\/kumpa-held-photos\/\d+-\d+\.jpg$/);
      expect(two.uri).not.toBe(one.uri);
      expect(Object.fromEntries(files)).toEqual({ [one.uri]: "one", [two.uri]: "two" });
    });

    it("keeps the copy when the picked file will not go", async () => {
      // Nothing lies at the picked address: the removal throws, as a phone's does.
      const photo = await keepPhoto(picked(1), NOW);
      expect([...files.keys()]).toEqual([photo.uri]);
    });

    it.each(["copy", "create"] as const)(
      "says so when the picture cannot be kept (%s), and the picked file goes too",
      async (step) => {
        const no = () => {
          throw new Error("no room");
        };
        if (step === "copy")
          jest.spyOn(File.prototype, "copy").mockImplementationOnce(async () => no());
        else jest.spyOn(Directory.prototype, "create").mockImplementationOnce(no);
        files.set("file:///picker/1.jpg", "one");
        await expect(keepPhoto(picked(1), NOW)).rejects.toThrow("no room");
        expect(files.size).toBe(0);
      },
    );

    it("a kept photo is still there at the next read, whose folder's address ends with a slash on a phone", async () => {
      const photos = [await keepPhoto(picked(1), NOW), await keepPhoto(picked(2), NOW)];
      await holdAnswers({ photos }, NOW);
      // Each answer reads what is held first, so a read that lost them would take them for good.
      await holdAnswers({ name: "Aino" }, NOW);
      expect(await readHeldAnswers(NOW)).toEqual({ name: "Aino", photos, at: NOW });
    });

    it("finds a photo by its file's name where the app's folder has another address than the one stored", async () => {
      // An update of the app can move its folders: the keychain's address is the old one.
      const here = await keepPhoto(picked(1), NOW);
      const name = here.uri.slice(FOLDER.length);
      keep({
        at: NOW,
        photos: [{ ...here, uri: `file:///before-the-update/kumpa-held-photos/${name}` }],
      });
      expect(await readHeldAnswers(NOW)).toEqual({ at: NOW, photos: [here] });
      // Removed where it lies today, by the old address too.
      forgetPhoto({ ...here, uri: `file:///before-the-update/kumpa-held-photos/${name}` });
      expect(files.size).toBe(0);
    });

    it("reads no more than the six the phone holds", async () => {
      expect(HELD_PHOTOS_MAX).toBe(6);
      const photos: HeldPhoto[] = [];
      for (let n = 1; n <= 7; n += 1) photos.push(await keepPhoto(picked(n), NOW));
      keep({ at: NOW, photos });
      expect((await readHeldAnswers(NOW))?.photos).toEqual(photos.slice(0, 6));
    });

    it("leaves out a photo the phone's cache has lost, a file elsewhere, and one that does not read", async () => {
      const here = await keepPhoto(picked(1), NOW);
      files.set("file:///picker/9.jpg", "elsewhere");
      // In the folder, and no photo this app kept there.
      files.set(`${FOLDER}notes.txt`, "something else");
      keep({
        at: NOW,
        photos: [
          { ...here, uri: `${FOLDER}gone.jpg` },
          { ...here, uri: "file:///picker/9.jpg" },
          { ...here, uri: `${FOLDER}notes.txt` },
          { ...here, uri: 7 },
          null,
          here,
        ],
      });
      expect(await readHeldAnswers(NOW)).toEqual({ at: NOW, photos: [here] });
      for (const wrong of [
        { width: 0 },
        { height: -1 },
        { width: "1200" },
        { height: null },
        { mimeType: 7 },
      ]) {
        keep({ at: NOW, photos: [{ ...here, ...wrong }] });
        expect(await readHeldAnswers(NOW)).toEqual({ at: NOW });
      }
    });

    it("keeps a photo's caption with it, and leaves out one that is no line of the list, the photo kept", async () => {
      files.set("file:///picker/1.jpg", "one");
      const here = await keepPhoto({ ...picked(1), caption: "travelling" }, NOW);
      expect(here).toEqual({ ...picked(1), uri: here.uri, caption: "travelling" });
      const { caption: _line, ...without } = here;
      await holdAnswers({ photos: [here, { ...without, caption: undefined }] }, NOW);
      expect((await readHeldAnswers(NOW))?.photos).toStrictEqual([here, without]);
      // Another build's line, a person's own words, and what is no text at all.
      for (const wrong of ["a_later_line", "Me at the lake", "", 7, null, ["travelling"], {}]) {
        keep({ at: NOW, photos: [{ ...here, caption: wrong }] });
        expect((await readHeldAnswers(NOW))?.photos).toStrictEqual([without]);
      }
    });

    it("leaves out a photo whose file the phone cannot be asked about", async () => {
      const here = await keepPhoto(picked(1), NOW);
      keep({ at: NOW, name: "Aino", photos: [here] });
      jest.spyOn(File.prototype, "exists", "get").mockImplementationOnce(() => {
        throw new Error("no permission");
      });
      expect(await readHeldAnswers(NOW)).toEqual({ at: NOW, name: "Aino" });
    });

    it("removes one photo's file, and no file that is not the app's own", async () => {
      const one = await keepPhoto(picked(1), NOW);
      const two = await keepPhoto(picked(2), NOW);
      files.set("file:///picker/9.jpg", "elsewhere");
      forgetPhoto(one);
      // Gone already: nothing to remove, and no error.
      forgetPhoto(one);
      forgetPhoto(picked(9));
      expect([...files.keys()].sort()).toEqual([two.uri, "file:///picker/9.jpg"].sort());
    });

    it("removes them all at once, and a second time is nothing", async () => {
      await keepPhoto(picked(1), NOW);
      await keepPhoto(picked(2), NOW);
      files.set("file:///cache/other.zip", "another file of the app's");
      forgetPhotos();
      forgetPhotos();
      expect([...files.keys()]).toEqual(["file:///cache/other.zip"]);
    });

    it("leaves what it cannot remove to the phone, and throws nothing", async () => {
      const photo = await keepPhoto(picked(1), NOW);
      const busy = () => {
        throw new Error("busy");
      };
      jest.spyOn(File.prototype, "delete").mockImplementationOnce(busy);
      expect(() => forgetPhoto(photo)).not.toThrow();
      jest.spyOn(Directory.prototype, "delete").mockImplementationOnce(busy);
      expect(() => forgetPhotos()).not.toThrow();
      // The next removal tries again.
      forgetPhotos();
      expect(files.size).toBe(0);
    });

    it("leaves the files alone when nothing is stored: right after the exchange they are on their way up", async () => {
      const photo = await keepPhoto(picked(1), NOW);
      expect(await readHeldAnswers(NOW)).toBeNull();
      expect(files.has(photo.uri)).toBe(true);
    });

    it("go with the answers: dropped, unreadable, or refused by the keychain", async () => {
      await keepPhoto(picked(1), NOW);
      await dropHeldAnswers();
      expect(files.size).toBe(0);

      await keepPhoto(picked(2), NOW);
      store.set(KEY, "{");
      await readHeldAnswers(NOW);
      expect(files.size).toBe(0);

      await keepPhoto(picked(3), NOW);
      (SecureStore.setItemAsync as jest.Mock).mockRejectedValueOnce(new Error("full"));
      await holdAnswers({ name: "Aino" }, NOW);
      expect(files.size).toBe(0);
    });

    it("stay for the upload when their attempt takes the answers, and go when another does", async () => {
      const photos = [await keepPhoto(picked(1), NOW)];
      await holdAnswers({ photos }, NOW);
      await bindHeldAnswers(A, NOW);
      expect(await takeHeldAnswers(A, NOW)).toMatchObject({ photos });
      expect(files.size).toBe(1);

      await holdAnswers({ photos }, NOW);
      await bindHeldAnswers(A, NOW);
      expect(await takeHeldAnswers(B, NOW)).toBeNull();
      expect(files.size).toBe(0);
    });
  });

  it("asks the questions again when the keychain cannot be read", async () => {
    keep({ ...STORED, at: NOW });
    (SecureStore.getItemAsync as jest.Mock).mockRejectedValueOnce(new Error("locked"));
    expect(await readHeldAnswers(NOW)).toBeNull();
    expect(await readHeldAnswers(NOW)).toEqual({ ...STORED, at: NOW });
  });

  // Answers wait their turn in the phone's queue, and the first screen can be
  // back before it comes (#867): what was started over from stays gone.
  describe("answers removed while an answer still waits for the keychain", () => {
    it.each([
      ["its read", SecureStore.getItemAsync],
      ["its write", SecureStore.setItemAsync],
    ])("are not brought back by %s, nor is the consent given with it", async (_what, call) => {
      keep({ ...STORED, at: NOW });
      const turn = holdNext(call);
      const holding = holdAnswers({ seeks: ["woman"], specialCategory: CONSENT }, NOW);
      await turn.asked;
      const removal = holdNext(SecureStore.deleteItemAsync);
      const gone = dropHeldAnswers();
      turn.letGo();
      removal.letGo();
      expect(await holding).toBeNull();
      await gone;
      expect(store.has(KEY)).toBe(false);
      // The next person's first answer stands alone.
      expect(await holdAnswers({ name: "Eino" }, NOW)).toEqual({ name: "Eino", at: NOW });
    });

    it("are not given back by a read that still waited", async () => {
      keep({ ...STORED, at: NOW });
      const read = holdNext(SecureStore.getItemAsync);
      const reading = readHeldAnswers(NOW);
      await read.asked;
      const removal = holdNext(SecureStore.deleteItemAsync);
      const gone = dropHeldAnswers();
      // The keychain answers the read with what it held before the removal reached it.
      read.letGo();
      removal.letGo();
      expect(await reading).toBeNull();
      await gone;
      expect(store.has(KEY)).toBe(false);
    });

    it("are not bound to a bank attempt", async () => {
      keep({ ...STORED, at: NOW });
      const read = holdNext(SecureStore.getItemAsync);
      const binding = bindHeldAnswers(A, NOW);
      const removal = holdNext(SecureStore.deleteItemAsync);
      const gone = dropHeldAnswers();
      read.letGo();
      removal.letGo();
      expect(await binding).toBe(false);
      await gone;
      expect(store.has(KEY)).toBe(false);
    });

    it("are not brought back once the exchange of their attempt took them", async () => {
      keep({ ...STORED, at: NOW, attempt: A });
      const read = holdNext(SecureStore.getItemAsync);
      const holding = holdAnswers({ name: "Eino" }, NOW);
      await read.asked;
      const taken = await takeHeldAnswers(A, NOW);
      read.letGo();
      expect(taken).toEqual({ ...STORED, at: NOW, attempt: A });
      expect(await holding).toBeNull();
      expect(store.has(KEY)).toBe(false);
    });

    it("take no new answer with them when they went for being thirty days old", async () => {
      keep({ ...STORED, at: NOW - HELD_ANSWERS_FOR_MS - 1 });
      const [read, kept] = await Promise.all([
        readHeldAnswers(NOW),
        holdAnswers({ name: "Eino" }, NOW),
      ]);
      expect(read).toBeNull();
      expect(kept).toEqual({ name: "Eino", at: NOW });
      expect(stored()).toEqual({ name: "Eino", at: NOW });
    });
  });

  describe("the read that does not wait, for the first screen as it opens (#867)", () => {
    it("gives them to the thirtieth day and no longer, with the consent of this run, and removes nothing", async () => {
      expect(heldAnswersNow(NOW)).toBeNull();
      await holdAnswers(ALL, NOW);
      expect(heldAnswersNow(NOW)).toEqual({ ...ALL, at: NOW });
      expect(heldAnswersNow(NOW + HELD_ANSWERS_FOR_MS)).toEqual({ ...ALL, at: NOW });
      expect(heldAnswersNow(NOW + HELD_ANSWERS_FOR_MS + 1)).toBeNull();
      expect(heldAnswersNow(NOW - 1)).toBeNull();
      dropUnboundConsent();
      expect(heldAnswersNow(NOW)).toEqual({ ...STORED, at: NOW });
      expect(stored()).toEqual({ ...STORED, at: NOW });
    });

    it("gives nothing that a removal on its way takes", async () => {
      keep({ ...STORED, at: NOW });
      const removal = holdNext(SecureStore.deleteItemAsync);
      const gone = dropHeldAnswers();
      expect(stored()).toEqual({ ...STORED, at: NOW });
      expect(heldAnswersNow(NOW)).toBeNull();
      removal.letGo();
      await gone;
      expect(heldAnswersNow(NOW)).toBeNull();
      // Once it landed, the store is asked again.
      keep({ ...STORED, at: NOW });
      expect(heldAnswersNow(NOW)).toEqual({ ...STORED, at: NOW });
    });

    it("gives the last of the writes on their way, also once an earlier one landed", async () => {
      keep({ ...STORED, at: NOW });
      const first = holdNext(SecureStore.setItemAsync);
      const binding = bindHeldAnswers(A, NOW);
      await first.asked;
      expect(heldAnswersNow(NOW)).toEqual({ ...STORED, at: NOW, attempt: A });
      const second = holdNext(SecureStore.deleteItemAsync);
      const gone = dropHeldAnswers();
      first.letGo();
      await binding;
      expect(stored()).toEqual({ ...STORED, at: NOW, attempt: A });
      expect(heldAnswersNow(NOW)).toBeNull();
      second.letGo();
      await gone;
      expect(store.has(KEY)).toBe(false);
    });

    it("goes back to what the keychain holds when it refuses a write", async () => {
      keep({ ...STORED, at: NOW });
      (SecureStore.setItemAsync as jest.Mock).mockRejectedValueOnce(new Error("full"));
      expect(await bindHeldAnswers(A, NOW)).toBe(false);
      expect(heldAnswersNow(NOW)).toEqual({ ...STORED, at: NOW });
    });

    it("gives none when the keychain cannot be read, and leaves them there", () => {
      keep({ ...STORED, at: NOW });
      (SecureStore.getItem as jest.Mock).mockImplementationOnce(() => {
        throw new Error("locked");
      });
      expect(heldAnswersNow(NOW)).toBeNull();
      expect(heldAnswersNow(NOW)).toEqual({ ...STORED, at: NOW });
    });
  });

  it("holds an answer for this run when the keychain refuses it, and keeps nothing older a bank attempt could take", async () => {
    (SecureStore.setItemAsync as jest.Mock).mockRejectedValueOnce(new Error("full"));
    await expect(holdAnswers({ name: "Aino" }, NOW)).resolves.toEqual({ name: "Aino", at: NOW });
    expect(store.has(KEY)).toBe(false);
    // The screen shows men; the store would still say women, with the consent.
    await holdAnswers({ ...STORED, seeks: ["woman"], specialCategory: CONSENT }, NOW);
    (SecureStore.setItemAsync as jest.Mock).mockRejectedValueOnce(new Error("full"));
    await expect(holdAnswers({ seeks: ["man"] }, NOW + 1)).resolves.toMatchObject({
      seeks: ["man"],
    });
    expect(store.has(KEY)).toBe(false);
    expect(await bindHeldAnswers(A, NOW + 2)).toBe(false);
    expect(await readHeldAnswers(NOW + 2)).toBeNull();
  });

  it("lists no photo for this run when the keychain refuses, since their files went with what was held", async () => {
    const photos = [await keepPhoto(picked(1), NOW), await keepPhoto(picked(2), NOW)];
    await holdAnswers({ name: "Aino", photos }, NOW);
    (SecureStore.setItemAsync as jest.Mock).mockRejectedValueOnce(new Error("full"));
    expect(await holdAnswers({ name: "Aino K" }, NOW + 1)).toEqual({ name: "Aino K", at: NOW + 1 });
    expect(files.size).toBe(0);
  });

  it("goes with one bank attempt, and only that attempt's exchange takes them", async () => {
    await holdAnswers(ALL, NOW);
    expect(await bindHeldAnswers(A, NOW)).toBe(true);
    expect(stored()).toEqual({ ...STORED, attempt: A, at: NOW });
    // Another attempt's exchange gets nothing, and the answers go all the same.
    expect(await takeHeldAnswers(B, NOW)).toBeNull();
    expect(store.has(KEY)).toBe(false);
    expect(await readHeldAnswers(NOW)).toBeNull();

    await holdAnswers(ALL, NOW);
    await bindHeldAnswers(A, NOW);
    expect(await takeHeldAnswers(A, NOW)).toEqual({ ...ALL, at: NOW, attempt: A });
    expect(store.has(KEY)).toBe(false);
    // Taken once: the consent went with them.
    keep({ ...STORED, at: NOW, attempt: A });
    expect(await takeHeldAnswers(A, NOW)).toEqual({ ...STORED, at: NOW, attempt: A });
  });

  it("gives an exchange nothing of answers never bound to an attempt, or thirty days old", async () => {
    keep({ ...STORED, at: NOW });
    expect(await takeHeldAnswers(A, NOW)).toBeNull();
    keep({ ...STORED, at: NOW, attempt: A });
    expect(await takeHeldAnswers(A, NOW + HELD_ANSWERS_FOR_MS + 1)).toBeNull();
    expect(store.has(KEY)).toBe(false);
  });

  it("binds nothing when there is nothing held, or the keychain refuses", async () => {
    expect(await bindHeldAnswers(A, NOW)).toBe(false);
    keep({ ...STORED, at: NOW });
    (SecureStore.setItemAsync as jest.Mock).mockRejectedValueOnce(new Error("full"));
    expect(await bindHeldAnswers(A, NOW)).toBe(false);
    expect(stored()).toEqual({ ...STORED, at: NOW });
    expect(await takeHeldAnswers(A, NOW)).toBeNull();
  });

  describe("The consent for sensitive answers is the person's at the phone", () => {
    it("is held in memory for this run, never in the keychain", async () => {
      const next = await holdAnswers({ seeks: ["man"], specialCategory: CONSENT }, NOW);
      expect(next).toEqual({ seeks: ["man"], specialCategory: CONSENT, at: NOW });
      expect(stored()).toEqual({ seeks: ["man"], at: NOW });
      expect(await readHeldAnswers(NOW)).toEqual(next);
    });

    it("goes when the app leaves the screen, unless a bank attempt carries it", async () => {
      await holdAnswers(ALL, NOW);
      expect(consentHeld()).toBe(true);
      dropUnboundConsent();
      expect(consentHeld()).toBe(false);
      expect(await readHeldAnswers(NOW)).toEqual({ ...STORED, at: NOW });

      await holdAnswers({ specialCategory: CONSENT }, NOW);
      await bindHeldAnswers(A, NOW);
      dropUnboundConsent();
      expect(await takeHeldAnswers(A, NOW)).toMatchObject({ specialCategory: CONSENT });
    });

    it("goes as it is taken back, before the keychain answers", async () => {
      await holdAnswers(ALL, NOW);
      withdrawHeldConsent();
      expect(consentHeld()).toBe(false);
      expect(await readHeldAnswers(NOW)).toEqual({ ...STORED, at: NOW });

      // One an attempt carries, which no screen shows once the app was left, goes too.
      await holdAnswers(ALL, NOW);
      await bindHeldAnswers(A, NOW);
      dropUnboundConsent();
      withdrawHeldConsent();
      expect(await takeHeldAnswers(A, NOW)).toEqual({ ...STORED, at: NOW, attempt: A });
    });

    it("goes with the next try after a link back from the bank, and is asked again once another attempt carried it", async () => {
      await holdAnswers(ALL, NOW);
      await bindHeldAnswers(A, NOW);
      releaseConsent();
      await bindHeldAnswers(B, NOW);
      expect(await takeHeldAnswers(B, NOW)).toEqual({ ...ALL, at: NOW, attempt: B });

      // Back in the app with no link: the next attempt binds the answers alone.
      await holdAnswers(ALL, NOW);
      await bindHeldAnswers(A, NOW);
      expect(await bindHeldAnswers(B, NOW)).toBe(true);
      expect(await takeHeldAnswers(B, NOW)).toEqual({ ...STORED, at: NOW, attempt: B });
      // Freed with none held is nothing.
      releaseConsent();
      expect(await readHeldAnswers(NOW)).toBeNull();
    });

    it("is freed by the end of the attempt that carried it, not by another's", async () => {
      await holdAnswers(ALL, NOW);
      await bindHeldAnswers(B, NOW);
      releaseConsent(A);
      expect(await takeHeldAnswers(B, NOW)).toEqual({ ...ALL, at: NOW, attempt: B });

      await holdAnswers(ALL, NOW);
      await bindHeldAnswers(A, NOW);
      releaseConsent(A);
      await bindHeldAnswers(B, NOW);
      expect(await takeHeldAnswers(B, NOW)).toEqual({ ...ALL, at: NOW, attempt: B });
      // Freed with none held is nothing.
      releaseConsent(A);
      expect(await readHeldAnswers(NOW)).toBeNull();
    });

    it("goes to the exchange of the attempt that carried it, never of one bound before it was given", async () => {
      // Answers bound to an attempt of an earlier run, the bank's tab left open;
      // somebody at the phone now gives the consent, and that old attempt's
      // link comes back before they open the bank.
      await holdAnswers(STORED, NOW);
      await bindHeldAnswers(A, NOW);
      await holdAnswers({ specialCategory: CONSENT }, NOW);
      expect(await takeHeldAnswers(A, NOW)).toEqual({ ...STORED, at: NOW, attempt: A });

      // Freed by a link back that was no session, it goes with no exchange of that attempt.
      await holdAnswers(ALL, NOW);
      await bindHeldAnswers(A, NOW);
      releaseConsent();
      expect(await takeHeldAnswers(A, NOW)).toEqual({ ...STORED, at: NOW, attempt: A });
    });

    it("goes at a removal, and when the answers are gone", async () => {
      await holdAnswers({ specialCategory: CONSENT }, NOW);
      await dropHeldAnswers();
      keep({ ...STORED, at: NOW });
      expect(await readHeldAnswers(NOW)).toEqual({ ...STORED, at: NOW });

      // Thirty days old: the answers go as they are read, the consent with them.
      await holdAnswers({ specialCategory: CONSENT }, NOW);
      expect(await readHeldAnswers(NOW + HELD_ANSWERS_FOR_MS + 1)).toBeNull();
      keep({ ...STORED, at: NOW });
      expect(await readHeldAnswers(NOW)).toEqual({ ...STORED, at: NOW });

      // Removed from the store under it (the bank's screen at a refusal that lasts).
      await holdAnswers({ specialCategory: CONSENT }, NOW);
      store.delete(KEY);
      expect(await readHeldAnswers(NOW)).toBeNull();
      keep({ ...STORED, at: NOW });
      expect(await readHeldAnswers(NOW)).toEqual({ ...STORED, at: NOW });
    });
  });

  describe("nothing of one person's goes with the next person on the phone", () => {
    it("lets go of an attempt left without an answer, and of its consent, when somebody signs in to an account", async () => {
      await holdAnswers(ALL, NOW);
      await bindHeldAnswers(A, NOW);
      expect(await bindHeldAnswers(null, NOW)).toBe(true);
      expect(stored()).toEqual({ ...STORED, at: NOW });
      // Their login comes back with a link and no session: there is nothing of the first person's to free.
      releaseConsent();
      expect(await readHeldAnswers(NOW)).toEqual({ ...STORED, at: NOW });
      expect(await takeHeldAnswers(A, NOW)).toBeNull();
    });

    it.each([
      ["an account's sign-in", null],
      ["another attempt", B],
    ])(
      "ends the consent an attempt carried at %s, though the keychain cannot be read",
      async (_what, attempt) => {
        await holdAnswers(ALL, NOW);
        await bindHeldAnswers(A, NOW);
        (SecureStore.getItemAsync as jest.Mock).mockRejectedValueOnce(new Error("locked"));
        expect(await bindHeldAnswers(attempt, NOW)).toBe(false);
        releaseConsent();
        // Whose they are could not be taken off them: an account's sign-in leaves none behind.
        const left = await readHeldAnswers(NOW);
        if (attempt === null) expect(left).toBeNull();
        else expect(left).toEqual({ ...STORED, at: NOW, attempt: A });
        expect(consentHeld()).toBe(false);
      },
    );

    it("keeps nothing an older attempt could still name when the keychain refuses to let go of it", async () => {
      await holdAnswers(ALL, NOW);
      await bindHeldAnswers(A, NOW);
      (SecureStore.setItemAsync as jest.Mock).mockRejectedValueOnce(new Error("full"));
      expect(await bindHeldAnswers(null, NOW)).toBe(false);
      expect(store.has(KEY)).toBe(false);
      expect(consentHeld()).toBe(false);
    });

    it("keeps a consent a bank attempt carries for its exchange alone once the app is left", async () => {
      await holdAnswers(ALL, NOW);
      await bindHeldAnswers(A, NOW);
      dropUnboundConsent();
      // Whoever comes back is not shown it, by a read or with an answer of their own.
      expect(consentHeld()).toBe(false);
      expect(heldAnswersNow(NOW)).toEqual({ ...STORED, at: NOW, attempt: A });
      expect(await readHeldAnswers(NOW)).toEqual({ ...STORED, at: NOW, attempt: A });
      expect(await holdAnswers({ name: "Eino" }, NOW)).toEqual({
        ...STORED,
        name: "Eino",
        at: NOW,
        attempt: A,
      });
      expect(await takeHeldAnswers(A, NOW)).toMatchObject({ specialCategory: CONSENT });
    });

    it("gives it back to the person whom a link brings back from the bank's own app", async () => {
      await holdAnswers(ALL, NOW);
      await bindHeldAnswers(A, NOW);
      dropUnboundConsent();
      releaseConsent();
      expect(await readHeldAnswers(NOW)).toEqual({ ...ALL, at: NOW, attempt: A });
      // Carried nowhere now: it goes the next time the app is left.
      dropUnboundConsent();
      expect(await takeHeldAnswers(A, NOW)).toEqual({ ...STORED, at: NOW, attempt: A });
    });

    it("gives it back to the person a code brings back, until the app is left again", async () => {
      await holdAnswers(ALL, NOW);
      await bindHeldAnswers(A, NOW);
      dropUnboundConsent();
      const reclaim = reclaimConsent();
      reclaim(B);
      expect(consentHeld()).toBe(false);
      reclaim(A);
      expect(consentHeld()).toBe(true);
      // Left while the keychain has yet to say whose the code is.
      dropUnboundConsent();
      reclaim(A);
      expect(consentHeld()).toBe(false);
      // Left while the code is exchanged, which is refused only then.
      releaseConsent(A);
      reclaimConsent()(A);
      expect(await readHeldAnswers(NOW)).toEqual({ ...STORED, at: NOW, attempt: A });
      expect(consentHeld()).toBe(false);
    });

    it.each([
      ["its read", SecureStore.getItemAsync],
      ["its write", SecureStore.setItemAsync],
    ])(
      "holds no consent the app was left with while %s waited for the keychain",
      async (_what, call) => {
        keep({ name: "Aino", at: NOW });
        const turn = holdNext(call);
        const holding = holdAnswers({ seeks: ["man"], specialCategory: CONSENT }, NOW);
        await turn.asked;
        dropUnboundConsent();
        turn.letGo();
        expect(await holding).toEqual({ name: "Aino", seeks: ["man"], at: NOW });
        expect(consentHeld()).toBe(false);
        expect(stored()).toEqual({ name: "Aino", seeks: ["man"], at: NOW });
        // Given again, it is held.
        expect(await holdAnswers({ specialCategory: CONSENT }, NOW)).toMatchObject({
          specialCategory: CONSENT,
        });
        expect(consentHeld()).toBe(true);
      },
    );
  });

  it("is gone once dropped, and a keychain that refuses the removal is no error", async () => {
    keep({ ...STORED, at: NOW });
    await dropHeldAnswers();
    expect(store.has(KEY)).toBe(false);
    (SecureStore.deleteItemAsync as jest.Mock).mockRejectedValueOnce(new Error("locked"));
    await expect(dropHeldAnswers()).resolves.toBeUndefined();
  });

  it("keeps them in memory alone on the web target", async () => {
    const os = jest.replaceProperty(Platform, "OS", "web");
    try {
      await holdAnswers({ name: "Aino" }, NOW);
      expect(await readHeldAnswers(NOW)).toEqual({ name: "Aino", at: NOW });
      expect(heldAnswersNow(NOW)).toEqual({ name: "Aino", at: NOW });
      expect(await bindHeldAnswers("a".repeat(64), NOW)).toBe(true);
      expect(await takeHeldAnswers("a".repeat(64), NOW)).toMatchObject({ name: "Aino" });
      expect(await readHeldAnswers(NOW)).toBeNull();
      expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
      expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
      expect(SecureStore.getItem).not.toHaveBeenCalled();
      expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
    } finally {
      await dropHeldAnswers();
      os.restore();
    }
  });

  it("leaves a photo where the browser has it on the web target", async () => {
    const os = jest.replaceProperty(Platform, "OS", "web");
    try {
      const photo = { ...picked(1), uri: "blob:photo" };
      expect(await keepPhoto(photo, NOW)).toBe(photo);
      await holdAnswers({ photos: [photo] }, NOW);
      expect(await readHeldAnswers(NOW)).toEqual({ photos: [photo], at: NOW });
      forgetPhoto(photo);
      forgetPhotos();
      expect(files.size).toBe(0);
    } finally {
      await dropHeldAnswers();
      os.restore();
    }
  });
});
