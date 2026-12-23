import type { SessionTokens } from "@kuutti/schema";
import { REVIEW_MARK } from "./api-url";

// A phone turned to the test environment keeps that session, and the mark of
// a sign-in it started, under names of their own (#560, ADR-081): a token is
// only ever read by the JavaScript that talks to the API which issued it. So
// the test environment never sees a production token and production never
// sees one of its, whatever becomes of the mark.

jest.mock("./app-attest", () => ({ assert: jest.fn() }));

const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};

const OWN = "kuutti.session";
const REVIEW = "kuutti.review.session";
const VERIFIER = "5a1e".repeat(16);
const OTHER_VERIFIER = "beef".repeat(16);

const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const tokens = (name: string, sessionId: string): SessionTokens => ({
  sessionId,
  accessToken: token(`access${name}`),
  accessExpiresAt: "2030-01-01T00:15:00.000Z",
  refreshToken: `${token(`family${name}`)}.${token(`refresh${name}`)}`,
  refreshExpiresAt: "2030-04-01T00:00:00.000Z",
});
const PRODUCTION = tokens("prod", "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b");
const TEST = tokens("test", "0b5d7c1a-3e2f-4a6b-8c9d-1e2f3a4b5c6d");

const original = {
  url: process.env.EXPO_PUBLIC_API_URL,
  review: process.env.EXPO_PUBLIC_REVIEW_API_URL,
};
const set = (name: string, value: string | undefined) => {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
};

beforeEach(() => {
  store.clear();
  process.env.EXPO_PUBLIC_API_URL = "https://api.example.test";
  process.env.EXPO_PUBLIC_REVIEW_API_URL = "https://api.staging.example.test";
});
afterEach(() => {
  set("EXPO_PUBLIC_API_URL", original.url);
  set("EXPO_PUBLIC_REVIEW_API_URL", original.review);
  store.clear();
});

/** The session's store as a start of the app loads it, on a phone turned or not. */
function started(turned: boolean): typeof import("./session") {
  if (turned) store.set(REVIEW_MARK, "1");
  else store.delete(REVIEW_MARK);
  let loaded: typeof import("./session") | undefined;
  jest.isolateModules(() => {
    loaded = require("./session") as typeof import("./session");
  });
  return loaded as typeof import("./session");
}

describe("the session of a phone turned to the test environment", () => {
  it("is kept under its own name, beside production's and never over it", async () => {
    await started(false).saveSession(PRODUCTION);
    expect(JSON.parse(store.get(OWN) ?? "null")).toEqual(PRODUCTION);

    const review = started(true);
    // Production's session is not read: the test environment's API never sees its tokens.
    await expect(review.loadSession()).resolves.toBeNull();
    await review.saveSession(TEST);
    expect(JSON.parse(store.get(REVIEW) ?? "null")).toEqual(TEST);
    expect(JSON.parse(store.get(OWN) ?? "null")).toEqual(PRODUCTION);

    // A sign-out there ends that session alone.
    await review.clearSession();
    expect(store.has(REVIEW)).toBe(false);
    expect(JSON.parse(store.get(OWN) ?? "null")).toEqual(PRODUCTION);
  });

  it("is read again by the next start of a phone still turned", async () => {
    await started(true).saveSession(TEST);
    await expect(started(true).loadSession()).resolves.toEqual(TEST);
  });

  it("is not read once the phone is turned back: production's is, as it was left", async () => {
    await started(false).saveSession(PRODUCTION);
    await started(true).saveSession(TEST);
    const own = started(false);
    await expect(own.loadSession()).resolves.toEqual(PRODUCTION);
    // What the test environment issued stays where it is, unread.
    expect(JSON.parse(store.get(REVIEW) ?? "null")).toEqual(TEST);
    await own.clearSession();
    expect(store.has(OWN)).toBe(false);
    expect(JSON.parse(store.get(REVIEW) ?? "null")).toEqual(TEST);
  });

  it("is not read by a build that names no test environment, whatever the phone holds", async () => {
    await started(true).saveSession(TEST);
    delete process.env.EXPO_PUBLIC_REVIEW_API_URL;
    // A release build: a development build without the name uses its own API as the test environment's.
    const globals = globalThis as unknown as { __DEV__: boolean };
    const dev = globals.__DEV__;
    globals.__DEV__ = false;
    try {
      // The mark is still on the phone, and ignored.
      await expect(started(true).loadSession()).resolves.toBeNull();
    } finally {
      globals.__DEV__ = dev;
    }
  });
});

describe("the mark of a sign-in a turned phone started", () => {
  it("is kept under its own name: a start in one environment is no start in the other", async () => {
    const own = started(false);
    await own.markLoginStarted(VERIFIER);
    expect(store.has(`${OWN}.pending`)).toBe(true);
    expect(store.has(`${REVIEW}.pending`)).toBe(false);

    // Turned before the bank answered: the return finds no start here, and is refused.
    const review = started(true);
    await expect(review.takeLoginStarted()).resolves.toBeNull();
    await review.markLoginStarted(OTHER_VERIFIER);
    expect(store.has(`${REVIEW}.pending`)).toBe(true);
    await expect(review.takeLoginStarted()).resolves.toBe(OTHER_VERIFIER);
    expect(store.has(`${REVIEW}.pending`)).toBe(false);

    // Production's start is still its own.
    await expect(started(false).takeLoginStarted()).resolves.toBe(VERIFIER);
  });
});
