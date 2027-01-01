import * as SecureStore from "expo-secure-store";
import { clearSession, saveSession } from "@/lib/session";
import { deferred } from "@/test/deferred";
import type * as Mark from "./mark";

const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};
const KEY = "kuutti.preference.afterBank";
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const sessionOf = (who: "a" | "b") => ({
  sessionId: `6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4${who}`,
  accessToken: token(who),
  accessExpiresAt: "2030-01-01T00:15:00.000Z",
  refreshToken: `${token("family")}.${token("refresh")}`,
  refreshExpiresAt: "2030-04-01T00:00:00.000Z",
});
/** The module as another run of the app has it: with nothing in memory, over the same phone and session. */
const nextRun = (): typeof Mark => {
  let again: typeof Mark | undefined;
  const session = jest.requireActual("@/lib/session");
  jest.isolateModules(() => {
    jest.doMock("@/lib/session", () => session);
    again = require("./mark");
  });
  return again as typeof Mark;
};

beforeEach(async () => {
  store.delete(KEY);
  await saveSession(sessionOf("a"));
});
afterEach(() => clearSession());

describe("where a new account stands after the bank (#958)", () => {
  it("is nowhere until the sign-in that made it says so", async () => {
    expect(await nextRun().afterAt()).toBeNull();
  });

  it("is remembered over a restart, at the screen it stood on, for the session it was said in", async () => {
    const run = nextRun();
    await run.markAfter("start");
    expect(await run.afterAt()).toBe("start");
    expect(await nextRun().afterAt()).toBe("start");
    await run.markAfter("politics");
    expect(store.get(KEY)).toBe(`${sessionOf("a").sessionId} politics`);
    expect(await run.afterAt()).toBe("politics");
    expect(await nextRun().afterAt()).toBe("politics");
  });

  it("is nowhere for who signs in after them, nor on a phone signed out", async () => {
    const run = nextRun();
    await run.markAfter("voice");
    await clearSession();
    expect(await run.afterAt()).toBeNull();
    await saveSession(sessionOf("b"));
    expect(await run.afterAt()).toBeNull();
    expect(await nextRun().afterAt()).toBeNull();
  });

  it("is not said of a phone signed out", async () => {
    await clearSession();
    await nextRun().markAfter("start");
    expect(store.has(KEY)).toBe(false);
  });

  it("holds for this run where the phone keeps nothing", async () => {
    const run = nextRun();
    await run.markAfter("bio");
    store.delete(KEY);
    expect(await run.afterAt()).toBe("bio");
    expect(await nextRun().afterAt()).toBeNull();
  });

  it("is over once they are through, in this run and the next", async () => {
    const run = nextRun();
    await run.markAfter("bio");
    await run.endAfter();
    expect(await run.afterAt()).toBeNull();
    expect(store.has(KEY)).toBe(false);
    expect(await nextRun().afterAt()).toBeNull();
  });

  it("is over for this run though the phone would not let go of it", async () => {
    const run = nextRun();
    await run.markAfter("bio");
    (SecureStore.deleteItemAsync as jest.Mock).mockRejectedValueOnce(new Error("keychain busy"));
    await run.endAfter();
    expect(store.has(KEY)).toBe(true);
    expect(await run.afterAt()).toBeNull();
  });

  it("is removed from a phone signed out", async () => {
    const run = nextRun();
    await run.markAfter("pets");
    await clearSession();
    await run.endAfter();
    expect(store.has(KEY)).toBe(false);
  });

  it("begins again at the first for a screen this app does not know", async () => {
    store.set(KEY, `${sessionOf("a").sessionId} lifestyle`);
    expect(await nextRun().afterAt()).toBe("ages");
  });

  // Onboarding can open before the sign-in has said that it made the account.
  it("is what was said while the phone was being read", async () => {
    const run = nextRun();
    const reading = deferred<string | null>();
    (SecureStore.getItemAsync as jest.Mock).mockReturnValueOnce(reading.promise);
    const asked = run.afterAt();
    await run.markAfter("start");
    reading.resolve(null);
    expect(await asked).toBe("start");
    expect(await run.afterAt()).toBe("start");
  });
});
