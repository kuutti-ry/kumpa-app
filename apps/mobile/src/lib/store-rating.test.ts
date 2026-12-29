import * as Sentry from "@sentry/react-native";
import { requireOptionalNativeModule } from "expo";
import { clearSession, saveSession } from "./session";
import { askForRating, matchOpened } from "./store-rating";

// The phone's star dialog (#886): asked for by the store's own build alone,
// after a match was opened in this session, once on a phone. Where the build
// holds no module, or the phone has no store to ask, nothing is asked and
// nothing kept; a request that fails is reported, shown to nobody, and counts
// as the one there is.

let mockChannel: string | null = "production";
let mockReview = false;
jest.mock("expo", () => ({ requireOptionalNativeModule: jest.fn() }));
jest.mock("expo-updates", () => ({
  get channel() {
    return mockChannel;
  },
}));
jest.mock("./api-url", () => ({
  ...jest.requireActual("./api-url"),
  inReview: () => mockReview,
}));

const lookup = requireOptionalNativeModule as jest.Mock;
const captured = Sentry.captureException as jest.Mock;
const secure = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
  getItemAsync: jest.Mock;
};
const store = secure.__store;
const ASKED = "kuutti.preference.ratingAsked";

const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const session = (n: number, access = "access") => ({
  sessionId: `6f1c1c4e-9a8e-4a0b-9c3a-${String(n).padStart(12, "0")}`,
  accessToken: token(access),
  accessExpiresAt: "2030-01-01T00:15:00.000Z",
  refreshToken: `${token("family")}.${token("refresh")}`,
  refreshExpiresAt: "2030-04-01T00:00:00.000Z",
});

/** The module as a phone's store has it; what the phone kept as each request came is in `kept`. */
function module(over: Record<string, unknown> = {}) {
  const kept: Array<string | undefined> = [];
  const native = {
    isAvailableAsync: jest.fn(async () => true),
    requestReview: jest.fn(async () => {
      kept.push(store.get(ASKED));
    }),
    ...over,
  };
  lookup.mockReturnValue(native);
  return { ...native, kept };
}

beforeEach(async () => {
  mockChannel = "production";
  mockReview = false;
  lookup.mockReset();
  captured.mockClear();
  store.clear();
  await saveSession(session(1));
  matchOpened();
});
afterEach(async () => {
  await clearSession();
});

it("asks once, and keeps on the phone that it did before it asks", async () => {
  const native = module();
  await askForRating();
  expect(lookup).toHaveBeenCalledWith("ExpoStoreReview");
  expect(native.requestReview).toHaveBeenCalledTimes(1);
  expect(native.kept).toEqual(["true"]);
  // The next match opened, and the next return to home.
  matchOpened();
  await askForRating();
  expect(native.requestReview).toHaveBeenCalledTimes(1);
  expect(captured).not.toHaveBeenCalled();
});

it("asks nothing on a phone that was asked before the app was last started", async () => {
  store.set(ASKED, "true");
  const native = module();
  await askForRating();
  expect(native.isAvailableAsync).not.toHaveBeenCalled();
  expect(native.requestReview).not.toHaveBeenCalled();
});

describe("nothing is due", () => {
  const nothing = async () => {
    const native = module();
    await askForRating();
    expect(native.requestReview).not.toHaveBeenCalled();
    expect(store.has(ASKED)).toBe(false);
  };

  it("before a match was opened", async () => {
    // The word of an opened match goes with the session it was opened in.
    await clearSession();
    await saveSession(session(2));
    await nothing();
  });

  it("once the person has signed out", async () => {
    await clearSession();
    await nothing();
  });

  it("for a match said opened with nobody signed in", async () => {
    await clearSession();
    matchOpened();
    await nothing();
  });

  it.each([
    ["a development build", null],
    ["staging", "staging"],
  ])("in %s", async (_, channel) => {
    mockChannel = channel;
    await nothing();
  });

  it("on a phone the reviewers' password turned to the test environment", async () => {
    mockReview = true;
    await nothing();
  });
});

it("still asks after the session's tokens were renewed", async () => {
  const native = module();
  await saveSession(session(1, "renewed"));
  await askForRating();
  expect(native.requestReview).toHaveBeenCalledTimes(1);
});

it("asks nothing in a build that holds no such module, and keeps nothing", async () => {
  lookup.mockReturnValue(null);
  await askForRating();
  expect(store.has(ASKED)).toBe(false);
  expect(captured).not.toHaveBeenCalled();
});

it("asks nothing while the phone has no store to ask, and asks once it has", async () => {
  const native = module();
  native.isAvailableAsync.mockResolvedValueOnce(false);
  await askForRating();
  expect(native.requestReview).not.toHaveBeenCalled();
  expect(store.has(ASKED)).toBe(false);
  await askForRating();
  expect(native.requestReview).toHaveBeenCalledTimes(1);
});

it("reports a phone that cannot say whether it can ask, and asks at a later return", async () => {
  const failure = new Error("no answer");
  const native = module();
  native.isAvailableAsync.mockRejectedValueOnce(failure);
  await expect(askForRating()).resolves.toBeUndefined();
  expect(captured.mock.calls).toEqual([[failure]]);
  expect(store.has(ASKED)).toBe(false);
  await askForRating();
  expect(native.requestReview).toHaveBeenCalledTimes(1);
});

it("reports a request that fails, and does not make it again", async () => {
  const failure = new Error("no window to show it in");
  const native = module({ requestReview: jest.fn(async () => Promise.reject(failure)) });
  await expect(askForRating()).resolves.toBeUndefined();
  expect(captured.mock.calls).toEqual([[failure]]);
  await askForRating();
  expect(native.requestReview).toHaveBeenCalledTimes(1);
});
