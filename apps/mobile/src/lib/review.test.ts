import { reloadAppAsync } from "expo";
import { Platform } from "react-native";
import { deferred } from "@/test/deferred";
import { REVIEW_MARK } from "./api-url";
import { leaveReview, turnToReview } from "./review";
import { clearSession, currentSession, loadSession, saveSession } from "./session";

// Turning a phone to the test environment and back (#560, ADR-081): the mark
// and a restart of the JavaScript, always together and in that order, since
// everything that asks for the API's address took it as it loaded.

jest.mock("expo", () => ({ reloadAppAsync: jest.fn() }));
const restart = reloadAppAsync as jest.Mock;

const secureStore = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
  getItemAsync: jest.Mock;
  setItemAsync: jest.Mock;
  deleteItemAsync: jest.Mock;
};
const store = secureStore.__store;

const deletes = secureStore.deleteItemAsync.getMockImplementation() as (
  key: string,
) => Promise<void>;
/** The keychain keeps this one item, however often it is asked, until the next test. */
const refuseToDelete = (kept: string, why: string) =>
  secureStore.deleteItemAsync.mockImplementation(async (key: string) => {
    if (key === kept) throw new Error(why);
    await deletes(key);
  });

/** What happened, in order: the phone's store and the restart. */
let order: string[];
beforeEach(() => {
  order = [];
  store.delete(REVIEW_MARK);
  restart.mockReset().mockImplementation(async () => void order.push("restart"));
  secureStore.setItemAsync.mockClear();
  secureStore.deleteItemAsync.mockReset().mockImplementation(deletes);
});
afterEach(() => jest.restoreAllMocks());

describe("turnToReview", () => {
  it("marks the phone, for this device alone, and then restarts", async () => {
    restart.mockImplementation(async () => {
      // The mark is there by the time the app starts again.
      order.push(store.has(REVIEW_MARK) ? "restart with the mark" : "restart without");
    });
    await expect(turnToReview()).resolves.toBe(true);
    expect(order).toEqual(["restart with the mark"]);
    // Never in a backup or a transfer: another phone would start turned, with
    // nobody having typed anything on it.
    expect(secureStore.setItemAsync.mock.calls).toEqual([
      [REVIEW_MARK, "1", { keychainAccessible: "AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY" }],
    ]);
    expect(restart.mock.calls).toEqual([["review"]]);
  });

  it("holds nothing of the password: the mark is one character, whatever was typed", async () => {
    await turnToReview();
    expect(store.get(REVIEW_MARK)).toBe("1");
    expect(turnToReview).toHaveLength(0);
  });

  it("answers false when the phone would not restart: the mark is kept for the next start", async () => {
    restart.mockRejectedValue(new Error("no bridge"));
    await expect(turnToReview()).resolves.toBe(false);
    expect(store.get(REVIEW_MARK)).toBe("1");
  });

  it("fails, and restarts nothing, when the mark cannot be written", async () => {
    secureStore.setItemAsync.mockRejectedValueOnce(new Error("the keychain is locked"));
    await expect(turnToReview()).rejects.toThrow("the keychain is locked");
    expect(restart).not.toHaveBeenCalled();
    expect(store.has(REVIEW_MARK)).toBe(false);
  });
});

describe("leaveReview", () => {
  it("removes the mark and then restarts", async () => {
    store.set(REVIEW_MARK, "1");
    restart.mockImplementation(async () => {
      order.push(store.has(REVIEW_MARK) ? "restart with the mark" : "restart without");
    });
    await expect(leaveReview()).resolves.toBe(true);
    expect(order).toEqual(["restart without"]);
    // Whatever session this environment's phone still kept goes before the mark.
    expect(secureStore.deleteItemAsync.mock.calls).toEqual([["kuutti.session"], [REVIEW_MARK]]);
    expect(restart.mock.calls).toEqual([["review"]]);
  });

  it("is the same on a phone that holds no mark", async () => {
    await expect(leaveReview()).resolves.toBe(true);
    expect(store.has(REVIEW_MARK)).toBe(false);
  });

  it("answers false when the phone would not restart: the mark is gone for the next start", async () => {
    store.set(REVIEW_MARK, "1");
    restart.mockRejectedValue(new Error("no bridge"));
    await expect(leaveReview()).resolves.toBe(false);
    expect(store.has(REVIEW_MARK)).toBe(false);
  });

  it("fails, and restarts nothing, when the mark cannot be removed", async () => {
    store.set(REVIEW_MARK, "1");
    refuseToDelete(REVIEW_MARK, "the keychain is locked");
    await expect(leaveReview()).rejects.toThrow("the keychain is locked");
    expect(restart).not.toHaveBeenCalled();
    expect(store.get(REVIEW_MARK)).toBe("1");
  });
});

// No session is left alive behind a turn (ADR-081 §5). The screens read as
// signed out before the keychain has let the session go (lib/session.ts), and
// the other environment's start would take the app's lock from a session the
// keychain kept.
describe("a turn over a session that has ended", () => {
  const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
  const SESSION = {
    sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
    accessToken: token("access"),
    accessExpiresAt: "2099-01-01T00:15:00.000Z",
    refreshToken: `${token("family")}.${token("refresh")}`,
    refreshExpiresAt: "2099-04-01T00:00:00.000Z",
  };
  const TURNS = [
    { name: "the turn to the test environment", turn: turnToReview, marked: false },
    { name: "the way back", turn: leaveReview, marked: true },
  ];
  beforeEach(async () => {
    await saveSession(SESSION);
    secureStore.setItemAsync.mockClear();
    secureStore.deleteItemAsync.mockClear();
  });
  // A delete that is taken, so that the next test starts with nothing kept.
  afterEach(() => {
    secureStore.deleteItemAsync.mockImplementation(deletes);
    return clearSession();
  });

  it.each(TURNS)("$name waits for the keychain to let the session go", async ({ turn, marked }) => {
    if (marked) store.set(REVIEW_MARK, "1");
    const entered = deferred<void>();
    const release = deferred<void>();
    secureStore.deleteItemAsync.mockImplementationOnce(async (key: string) => {
      entered.resolve();
      await release.promise;
      store.delete(key);
    });
    const clearing = clearSession();
    await entered.promise;
    const turning = turn();
    for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
    const whilePending = { mark: store.has(REVIEW_MARK), restarts: restart.mock.calls.length };
    release.resolve();
    await clearing;

    await expect(turning).resolves.toBe(true);
    expect(whilePending).toEqual({ mark: marked, restarts: 0 });
    expect(store.has(REVIEW_MARK)).toBe(!marked);
    expect(order).toEqual(["restart"]);
  });

  it.each(TURNS)(
    "$name deletes again a session the keychain kept, and turns once it is gone",
    async ({ turn, marked }) => {
      if (marked) store.set(REVIEW_MARK, "1");
      secureStore.deleteItemAsync.mockRejectedValueOnce(
        new Error("synthetic secure-store failure"),
      );
      await expect(clearSession()).rejects.toThrow("synthetic secure-store failure");
      expect(store.has("kuutti.session")).toBe(true);
      restart.mockImplementation(async () => {
        order.push(store.has("kuutti.session") ? "restart over a session" : "restart over none");
      });

      await expect(turn()).resolves.toBe(true);
      expect(order).toEqual(["restart over none"]);
      expect(store.has(REVIEW_MARK)).toBe(!marked);
    },
  );

  it.each(TURNS)(
    "$name is refused for as long as the keychain keeps the session, and no longer",
    async ({ turn, marked }) => {
      if (marked) store.set(REVIEW_MARK, "1");
      refuseToDelete("kuutti.session", "synthetic secure-store failure");
      await expect(clearSession()).rejects.toThrow("synthetic secure-store failure");

      await expect(turn()).rejects.toThrow("synthetic secure-store failure");
      await expect(turn()).rejects.toThrow("synthetic secure-store failure");
      expect(store.has("kuutti.session")).toBe(true);
      expect(store.has(REVIEW_MARK)).toBe(marked);
      expect(restart).not.toHaveBeenCalled();

      // The words say to try again, and that works in the same run of the app.
      secureStore.deleteItemAsync.mockImplementation(deletes);
      await expect(turn()).resolves.toBe(true);
      expect(store.has("kuutti.session")).toBe(false);
      expect(store.has(REVIEW_MARK)).toBe(!marked);
      expect(order).toEqual(["restart"]);
    },
  );

  it.each(TURNS)(
    "$name leaves behind no session the start could not read",
    async ({ turn, marked }) => {
      if (marked) store.set(REVIEW_MARK, "1");
      // The start's read throws, so the screens are signed out over a session still stored.
      secureStore.getItemAsync.mockRejectedValueOnce(new Error("synthetic secure-store failure"));
      await expect(loadSession()).resolves.toBeNull();
      expect(store.has("kuutti.session")).toBe(true);

      await expect(turn()).resolves.toBe(true);
      expect(store.has("kuutti.session")).toBe(false);
      expect(order).toEqual(["restart"]);
    },
  );

  it.each(TURNS)(
    "$name is refused when a sign-in takes the session's place first",
    async ({ turn, marked }) => {
      if (marked) store.set(REVIEW_MARK, "1");
      const entered = deferred<void>();
      const release = deferred<void>();
      secureStore.deleteItemAsync.mockImplementationOnce(async (key: string) => {
        entered.resolve();
        await release.promise;
        await deletes(key);
      });
      const clearing = clearSession();
      await entered.promise;
      const turning = turn();
      const signedIn = { ...SESSION, sessionId: "0b9d7c1e-3f2a-4c5b-8d6e-1a2b3c4d5e6f" };
      const saving = saveSession(signedIn);
      release.resolve();

      await expect(turning).rejects.toThrow("the keychain still holds a session");
      await Promise.all([clearing, saving]);
      expect(currentSession()).toEqual(signedIn);
      expect(JSON.parse(store.get("kuutti.session") ?? "null")).toEqual(signedIn);
      expect(store.has(REVIEW_MARK)).toBe(marked);
      expect(restart).not.toHaveBeenCalled();
    },
  );

  it.each(TURNS)(
    "$name is refused over somebody signed in, whose session stays",
    async ({ turn, marked }) => {
      if (marked) store.set(REVIEW_MARK, "1");
      // The password was still being checked when a sign-in finished.
      await expect(turn()).rejects.toThrow("the keychain still holds a session");
      expect(currentSession()).toEqual(SESSION);
      expect(JSON.parse(store.get("kuutti.session") ?? "null")).toEqual(SESSION);
      expect(store.has(REVIEW_MARK)).toBe(marked);
      expect(restart).not.toHaveBeenCalled();
    },
  );

  it.each(TURNS)(
    "$name is refused when a sign-in is saved while its own delete is under way",
    async ({ turn, marked }) => {
      if (marked) store.set(REVIEW_MARK, "1");
      await clearSession();
      const entered = deferred<void>();
      const release = deferred<void>();
      secureStore.deleteItemAsync.mockImplementationOnce(async (key: string) => {
        entered.resolve();
        await release.promise;
        await deletes(key);
      });
      const turning = turn();
      await entered.promise;
      const saving = saveSession(SESSION);
      release.resolve();

      await expect(turning).rejects.toThrow("the keychain still holds a session");
      await saving;
      expect(JSON.parse(store.get("kuutti.session") ?? "null")).toEqual(SESSION);
      expect(store.has(REVIEW_MARK)).toBe(marked);
      expect(restart).not.toHaveBeenCalled();
    },
  );

  it.each(TURNS)(
    "$name is refused when a second one takes over its delete and the keychain refuses that",
    async ({ turn, marked }) => {
      if (marked) store.set(REVIEW_MARK, "1");
      const entered = deferred<void>();
      const release = deferred<void>();
      secureStore.deleteItemAsync.mockImplementation(async (key: string) => {
        if (key !== "kuutti.session") return deletes(key);
        entered.resolve();
        await release.promise;
        throw new Error("synthetic secure-store failure");
      });
      const refused = [clearSession()];
      await entered.promise;
      refused.push(turn().then(() => undefined));
      refused.push(turn().then(() => undefined));
      release.resolve();

      const answers = await Promise.allSettled(refused);
      expect(answers.map(({ status }) => status)).toEqual(["rejected", "rejected", "rejected"]);
      expect(store.has("kuutti.session")).toBe(true);
      expect(store.has(REVIEW_MARK)).toBe(marked);
      expect(restart).not.toHaveBeenCalled();
    },
  );
});

describe("on the web preview", () => {
  const storage = new Map<string, string>();
  const globals = globalThis as unknown as { localStorage?: unknown };
  beforeEach(() => {
    jest.replaceProperty(Platform, "OS", "web");
    storage.clear();
    globals.localStorage = {
      setItem: (key: string, value: string) => void storage.set(key, value),
      removeItem: (key: string) => void storage.delete(key),
    };
  });
  afterEach(() => {
    delete globals.localStorage;
  });

  it("keeps the mark in localStorage, and restarts the same way", async () => {
    await expect(turnToReview()).resolves.toBe(true);
    expect(storage.get(REVIEW_MARK)).toBe("1");
    await expect(leaveReview()).resolves.toBe(true);
    expect(storage.has(REVIEW_MARK)).toBe(false);
    expect(restart).toHaveBeenCalledTimes(2);
    // The phone's keychain is no part of it.
    expect(secureStore.setItemAsync).not.toHaveBeenCalled();
    expect(secureStore.deleteItemAsync).not.toHaveBeenCalled();
  });

  it("restarts all the same in a browser that keeps nothing", async () => {
    delete globals.localStorage;
    await expect(turnToReview()).resolves.toBe(true);
    await expect(leaveReview()).resolves.toBe(true);
  });
});
