import { clearSession, saveSession } from "@/lib/session";
import type * as LetIn from "./let-in";

const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};
const KEY = "kuutti.preference.letIn";
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const sessionOf = (who: "a" | "b") => ({
  sessionId: `6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4${who}`,
  accessToken: token(who),
  accessExpiresAt: "2030-01-01T00:15:00.000Z",
  refreshToken: `${token("family")}.${token("refresh")}`,
  refreshExpiresAt: "2030-04-01T00:00:00.000Z",
});
/** The module as another run of the app has it: with nothing in memory, over the same phone and session. */
const nextRun = (): typeof LetIn => {
  let again: typeof LetIn | undefined;
  const session = jest.requireActual("@/lib/session");
  jest.isolateModules(() => {
    jest.doMock("@/lib/session", () => session);
    again = require("./let-in");
  });
  return again as typeof LetIn;
};

beforeEach(async () => {
  store.delete(KEY);
  await saveSession(sessionOf("a"));
});
afterEach(async () => {
  await nextRun().forgetLetIn();
  await clearSession();
});

describe("who came through onboarding with an answer missing (#922)", () => {
  it("is nobody until it is said", async () => {
    expect(await nextRun().wasLetIn()).toBe(false);
  });

  it("is remembered over a restart, for the session it was said in", async () => {
    await nextRun().letIn();
    expect(store.get(KEY)).toBe(sessionOf("a").sessionId);
    expect(await nextRun().wasLetIn()).toBe(true);
  });

  it("is nobody who signs in after them, nor a phone signed out", async () => {
    const run = nextRun();
    await run.letIn();
    await clearSession();
    expect(await run.wasLetIn()).toBe(false);
    await saveSession(sessionOf("b"));
    expect(await run.wasLetIn()).toBe(false);
    expect(await nextRun().wasLetIn()).toBe(false);
  });

  it("is not said of a phone signed out", async () => {
    await clearSession();
    await nextRun().letIn();
    expect(store.has(KEY)).toBe(false);
  });

  it("holds for this run where the phone keeps nothing", async () => {
    const run = nextRun();
    await run.letIn();
    store.delete(KEY);
    expect(await run.wasLetIn()).toBe(true);
    expect(await nextRun().wasLetIn()).toBe(false);
  });

  it("is forgotten once nothing is missing, in this run and the next", async () => {
    const run = nextRun();
    await run.letIn();
    await run.forgetLetIn();
    expect(await run.wasLetIn()).toBe(false);
    expect(store.has(KEY)).toBe(false);
  });

  it("leaves the mark of another session alone", async () => {
    await nextRun().letIn();
    await saveSession(sessionOf("b"));
    await nextRun().forgetLetIn();
    expect(store.get(KEY)).toBe(sessionOf("a").sessionId);
  });
});
