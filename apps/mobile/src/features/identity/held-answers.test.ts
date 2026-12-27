import * as SecureStore from "expo-secure-store";
import fc from "fast-check";
import { Platform } from "react-native";
import { deferred } from "@/test/deferred";
import {
  answeredAll,
  bindHeldAnswers,
  consentHeld,
  dropHeldAnswers,
  dropUnboundConsent,
  HELD_ANSWERS_FOR_MS,
  type HeldAnswers,
  heldAnswersNow,
  holdAnswers,
  readHeldAnswers,
  reclaimConsent,
  releaseConsent,
  takeHeldAnswers,
  withdrawHeldConsent,
} from "./held-answers";

const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};
const KEY = "kuutti.heldAnswers";
const NOW = Date.parse("2026-11-19T10:00:00.000Z");
const CONSENT = { version: "2026-10-1", locale: "fi" } as const;
/** All four answers as the keychain keeps them: the consent is never there. */
const STORED: Omit<HeldAnswers, "at"> = {
  name: "Aino",
  gender: "woman",
  seeks: ["man"],
  postalCode: "00530",
};
const ALL: Omit<HeldAnswers, "at"> = { ...STORED, specialCategory: CONSENT };
const A = "a".repeat(64);
const B = "b".repeat(64);
const stored = () => {
  const raw = store.get(KEY);
  return raw === undefined ? undefined : (JSON.parse(raw) as Record<string, unknown>);
};
const keep = (value: unknown) => store.set(KEY, JSON.stringify(value));

beforeEach(async () => {
  // The consent lives in the module: each test starts with none.
  await dropHeldAnswers();
  store.delete(KEY);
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

describe("held answers (#681, ADR-010 §22)", () => {
  it("keeps each answer in this phone's keychain only, with the time of the last", async () => {
    await holdAnswers({ name: "Aino" }, NOW);
    await holdAnswers({ gender: "woman" }, NOW + 1000);
    expect(stored()).toEqual({ name: "Aino", gender: "woman", at: NOW + 1000 });
    // Readable while the phone is unlocked, never in a backup or on another phone.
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
    keep({ ...STORED, gender: "non_binary", identityLabel: "agender", at: NOW });
    const next = await holdAnswers({ identityLabel: undefined }, NOW + 1);
    expect(next).not.toHaveProperty("identityLabel");
    expect(stored()).toEqual({ ...STORED, gender: "non_binary", at: NOW + 1 });
  });

  it("Held answers go an hour after the last answer", async () => {
    keep({ ...ALL, at: NOW });
    // Each answer moves the hour on.
    await holdAnswers({ name: "Aino K" }, NOW + HELD_ANSWERS_FOR_MS - 1);
    expect(await readHeldAnswers(NOW + 2 * HELD_ANSWERS_FOR_MS - 1)).toMatchObject({
      name: "Aino K",
    });
    // An hour and a millisecond after the last, they are removed as they are read.
    expect(await readHeldAnswers(NOW + 2 * HELD_ANSWERS_FOR_MS)).toBeNull();
    expect(store.has(KEY)).toBe(false);
  });

  it("keeps them at an hour exactly, and removes answers from the future, a clock turned back", async () => {
    keep({ ...ALL, at: NOW });
    expect(await readHeldAnswers(NOW + HELD_ANSWERS_FOR_MS)).not.toBeNull();
    keep({ ...ALL, at: NOW + 1 });
    expect(await readHeldAnswers(NOW)).toBeNull();
    expect(store.has(KEY)).toBe(false);
  });

  it("holds the first answer from now when the earlier ones are an hour old", async () => {
    keep({ ...ALL, at: NOW });
    const next = await holdAnswers({ name: "Sam" }, NOW + HELD_ANSWERS_FOR_MS + 1);
    expect(next).toEqual({ name: "Sam", at: NOW + HELD_ANSWERS_FOR_MS + 1 });
  });

  it.each([
    ["nothing at all", undefined],
    ["text that is not JSON", "{"],
    ["a number", "7"],
    ["null", "null"],
    ["a list", "[]"],
    ["an object with no time", JSON.stringify(ALL)],
    ["a time that is text", JSON.stringify({ ...ALL, at: String(NOW) })],
    ["a time that is no number", '{"at": 1e999}'],
  ])("reads %s as no answers", async (_, raw) => {
    if (raw !== undefined) store.set(KEY, raw);
    expect(await readHeldAnswers(NOW)).toBeNull();
    // What cannot be read is removed.
    expect(store.has(KEY)).toBe(false);
  });

  it("leaves out each answer that does not read, and keeps the rest", async () => {
    keep({
      at: NOW,
      name: "x".repeat(41),
      gender: "robot",
      identityLabel: "nope",
      seeks: ["man", "man"],
      specialCategory: { version: "v1", locale: "de" },
      postalCode: "123",
      attempt: 42,
    });
    expect(await readHeldAnswers(NOW)).toEqual({ at: NOW });
    // Whom one seeks is a hard filter: one value no longer known leaves it all
    // out, to be asked again, rather than narrowing it.
    keep({ at: NOW, name: "Aino", seeks: ["man", "robot", "woman"], attempt: "a".repeat(129) });
    expect(await readHeldAnswers(NOW)).toEqual({ at: NOW, name: "Aino" });
    expect(stored()?.seeks).toEqual(["man", "robot", "woman"]);
    await holdAnswers({ postalCode: "00530" }, NOW);
    expect(stored()).toEqual({ at: NOW, name: "Aino", postalCode: "00530" });
    keep({ at: NOW, seeks: [] });
    expect(await readHeldAnswers(NOW)).toEqual({ at: NOW });
    keep({ at: NOW, seeks: ["man", "woman", "non_binary", "man"] });
    expect(await readHeldAnswers(NOW)).toEqual({ at: NOW });
    // A consent in the store is no consent given in this run.
    keep({ ...ALL, at: NOW });
    expect(await readHeldAnswers(NOW)).toEqual({ ...STORED, at: NOW });
  });

  it("reads every answer the app writes", async () => {
    const all = {
      ...STORED,
      gender: "non_binary",
      identityLabel: "genderqueer",
      seeks: ["woman", "man", "non_binary"],
      at: NOW,
      attempt: "f".repeat(64),
    };
    keep(all);
    expect(await readHeldAnswers(NOW)).toEqual(all);
  });

  it("reads anything the keychain may hold as answers the app could write, or as none, and never as a consent", async () => {
    const KEYS = ["at", "name", "gender", "identityLabel", "seeks", "postalCode", "attempt"];
    // Any value in each place, often one the app writes, so the reads that keep something are many.
    const answer = fc.oneof(
      fc.jsonValue(),
      fc.constantFrom<unknown>(
        "Aino",
        "woman",
        "non_binary",
        "genderqueer",
        ["man"],
        ["woman", "man"],
        "00530",
        A,
        CONSENT,
      ),
    );
    const shaped = fc.record(
      {
        at: fc.oneof(fc.constant(NOW), fc.jsonValue()),
        name: answer,
        gender: answer,
        identityLabel: answer,
        seeks: answer,
        specialCategory: answer,
        postalCode: answer,
        attempt: answer,
      },
      { requiredKeys: [] },
    );
    // With keys of no answer beside them, which no read keeps.
    const withOthers = fc
      .tuple(shaped, fc.dictionary(fc.string({ maxLength: 12 }), fc.jsonValue(), { maxKeys: 3 }))
      .map(([answers, others]) => ({ ...others, ...answers }));
    await fc.assert(
      fc.asyncProperty(fc.oneof(fc.jsonValue(), shaped, withOthers), async (value) => {
        keep(value);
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
        expect(Object.keys(read).filter((key) => !KEYS.includes(key))).toEqual([]);
        // Written back, it reads the same: nothing the parser keeps is one it would refuse.
        keep(read);
        expect(await readHeldAnswers(NOW)).toEqual(read);
      }),
      { seed: 681, numRuns: 300 },
    );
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

    it("take no new answer with them when they went for being an hour old", async () => {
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
    it("gives them to the hour and no longer, with the consent of this run, and removes nothing", async () => {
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

  it("gives an exchange nothing of answers never bound to an attempt, or an hour old", async () => {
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

      // An hour old: the answers go as they are read, the consent with them.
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

  describe("whether all four are answered", () => {
    it("is so with a name, a gender, whom one seeks with its consent, and a home", () => {
      expect(answeredAll({ ...ALL, at: NOW })).toBe(true);
    });

    it.each([
      ["nothing held", null],
      ["no name", { ...ALL, name: undefined, at: NOW }],
      ["a name of spaces", { ...ALL, name: "   ", at: NOW }],
      ["no gender", { ...ALL, gender: undefined, at: NOW }],
      ["nobody sought", { ...ALL, seeks: undefined, at: NOW }],
      ["no consent for the sensitive answer", { ...ALL, specialCategory: undefined, at: NOW }],
      ["no home", { ...ALL, postalCode: undefined, at: NOW }],
    ])("is not so with %s", (_, answers) => {
      expect(answeredAll(answers as HeldAnswers | null)).toBe(false);
    });
  });
});
