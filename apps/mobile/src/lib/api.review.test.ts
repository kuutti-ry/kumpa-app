import type { SessionTokens } from "@kuutti/schema";
import { REVIEW_MARK } from "./api-url";

// After the turn nothing reaches the API the build was made for (#560,
// ADR-081 §4): the client is built as its module loads, and the session's
// store refreshes by an address of its own asking, so each is tried here as a
// start of the app loads it, on a phone turned and on one that never was.

jest.mock("./app-attest", () => ({ assert: jest.fn() }));

const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};

const OWN = "https://api.example.test";
const REVIEW = "https://api.staging.example.test";

const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const session = (accessExpiresAt: string): SessionTokens => ({
  sessionId: "0b5d7c1a-3e2f-4a6b-8c9d-1e2f3a4b5c6d",
  accessToken: token("access"),
  accessExpiresAt,
  refreshToken: `${token("family")}.${token("refresh")}`,
  refreshExpiresAt: "2099-04-01T00:00:00.000Z",
});
const health = {
  status: "ok",
  version: "0.0.0-test",
  commit: "abc1234",
  builtAt: "2026-09-13T00:00:00.000Z",
  source: "https://github.com/kuutti-ry/kuutti-app",
  db: "ok",
  migrations: "current",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const original = {
  url: process.env.EXPO_PUBLIC_API_URL,
  review: process.env.EXPO_PUBLIC_REVIEW_API_URL,
  fetch: globalThis.fetch,
};
const set = (name: string, value: string | undefined) => {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
};

/** Every address asked, as its origin and path, in order. */
const asked: string[] = [];
const fetchMock = jest.fn<Promise<Response>, [Request | string, RequestInit?]>();

beforeEach(() => {
  store.clear();
  asked.length = 0;
  process.env.EXPO_PUBLIC_API_URL = OWN;
  process.env.EXPO_PUBLIC_REVIEW_API_URL = REVIEW;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input) => {
    const url = new URL(input instanceof Request ? input.url : input);
    asked.push(`${url.origin}${url.pathname}`);
    if (url.pathname === "/auth/refresh") return json(session("2099-01-01T00:15:00.000Z"));
    return json(health);
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(() => {
  set("EXPO_PUBLIC_API_URL", original.url);
  set("EXPO_PUBLIC_REVIEW_API_URL", original.review);
  globalThis.fetch = original.fetch;
  store.clear();
});

/** The client and the session's store as a start of the app loads them. */
function started(turned: boolean) {
  if (turned) store.set(REVIEW_MARK, "1");
  else store.delete(REVIEW_MARK);
  let loaded: { api: typeof import("./api"); session: typeof import("./session") } | undefined;
  jest.isolateModules(() => {
    loaded = {
      api: require("./api") as typeof import("./api"),
      session: require("./session") as typeof import("./session"),
    };
  });
  return loaded as NonNullable<typeof loaded>;
}

describe("a phone turned to the test environment", () => {
  it("asks the test environment alone: a request, and the refresh before it", async () => {
    const app = started(true);
    // An access token past its time: the next request refreshes first.
    await app.session.saveSession(session("2020-01-01T00:15:00.000Z"));
    const { response } = await app.api.api.GET("/consents");
    expect(response.status).toBe(200);
    expect(asked).toEqual([`${REVIEW}/auth/refresh`, `${REVIEW}/consents`]);
  });

  it("asks it with no session too, as the signed-out screens do", async () => {
    const app = started(true);
    await app.api.fetchHealth();
    expect(asked).toEqual([`${REVIEW}/health`]);
  });

  it("goes on asking it when the mark goes while the app runs: only a start changes the address", async () => {
    const app = started(true);
    store.delete(REVIEW_MARK);
    await app.api.fetchHealth();
    expect(asked).toEqual([`${REVIEW}/health`]);
  });
});

describe("a phone never turned", () => {
  it("asks the build's own API alone: a request, and the refresh before it", async () => {
    const app = started(false);
    await app.session.saveSession(session("2020-01-01T00:15:00.000Z"));
    const { response } = await app.api.api.GET("/consents");
    expect(response.status).toBe(200);
    expect(asked).toEqual([`${OWN}/auth/refresh`, `${OWN}/consents`]);
  });

  it("goes on asking it when a mark appears while the app runs: the turn restarts the app", async () => {
    const app = started(false);
    store.set(REVIEW_MARK, "1");
    await app.api.fetchHealth();
    expect(asked).toEqual([`${OWN}/health`]);
  });
});

describe("a build that names no test environment", () => {
  it("asks its own API, whatever mark the phone holds", async () => {
    delete process.env.EXPO_PUBLIC_REVIEW_API_URL;
    const globals = globalThis as unknown as { __DEV__: boolean };
    const dev = globals.__DEV__;
    // A release build: a development build without the variable uses its own API as the test environment.
    globals.__DEV__ = false;
    try {
      const app = started(true);
      await app.api.fetchHealth();
      expect(asked).toEqual([`${OWN}/health`]);
    } finally {
      globals.__DEV__ = dev;
    }
  });
});
