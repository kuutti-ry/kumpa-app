import * as Sentry from "@sentry/react-native";
import { requireOptionalNativeModule } from "expo";
import { clearSession, saveSession } from "./session";
import { askForRating, matchOpened } from "./store-rating";

// The phone's star dialog (#886): asked for by the store's own build alone,
// after a match was opened in this session, and twice at most on a phone: the
// second for a match made after the first request, four months after it at the
// earliest. Where the build holds no module, or the phone has no store to ask,
// nothing is asked and nothing kept; a request that fails is reported, shown to
// nobody, and counts as one of the two.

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
/** The first request, and the same day and time four calendar months on. */
const FIRST = "2027-01-10T18:00:00.000Z";
const DUE = "2027-05-10T18:00:00.000Z";
const justBefore = (at: string) => new Date(Date.parse(at) - 1).toISOString();
const justAfter = (at: string) => new Date(Date.parse(at) + 1).toISOString();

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

// The date alone is the test's: what waits on a timer or a promise runs as it is.
beforeEach(() => {
  jest.useFakeTimers({
    now: new Date(FIRST),
    doNotFake: [
      "hrtime",
      "nextTick",
      "performance",
      "queueMicrotask",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "requestIdleCallback",
      "cancelIdleCallback",
      "setImmediate",
      "clearImmediate",
      "setInterval",
      "clearInterval",
      "setTimeout",
      "clearTimeout",
    ],
  });
});
afterEach(() => {
  jest.useRealTimers();
});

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
  // With nobody signed in, this forgets the matches the test opened.
  matchOpened();
});

it("asks, and keeps on the phone when it did before it asks", async () => {
  const native = module();
  await askForRating();
  expect(lookup).toHaveBeenCalledWith("ExpoStoreReview");
  expect(native.requestReview).toHaveBeenCalledTimes(1);
  expect(native.kept).toEqual([FIRST]);
  // The next match opened, and the next return to home.
  matchOpened(justAfter(FIRST));
  await askForRating();
  expect(native.requestReview).toHaveBeenCalledTimes(1);
  expect(captured).not.toHaveBeenCalled();
});

describe("the second time", () => {
  /** A phone first asked at `first`, whose person opens these matches, the last of them at `now`. */
  const open = (matches: Array<string | undefined>, { first = FIRST, now = DUE } = {}) => {
    store.set(ASKED, first);
    jest.setSystemTime(new Date(now));
    for (const madeAt of matches) matchOpened(madeAt);
    return module();
  };

  it("asks four months on, after a match made since the first, and never again", async () => {
    const native = open([justAfter(FIRST)]);
    await askForRating();
    expect(native.requestReview).toHaveBeenCalledTimes(1);
    // Kept before it asks, as the first is.
    expect(native.kept).toEqual(["twice"]);
    jest.setSystemTime(new Date("2032-01-10T18:00:00.000Z"));
    matchOpened("2032-01-09T18:00:00.000Z");
    await askForRating();
    expect(native.requestReview).toHaveBeenCalledTimes(1);
    expect(store.get(ASKED)).toBe("twice");
    expect(captured).not.toHaveBeenCalled();
  });

  it("goes by the newest match opened, whichever was opened last", async () => {
    const native = open([justAfter(FIRST), "2026-12-24T18:00:00.000Z", undefined]);
    await askForRating();
    expect(native.requestReview).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "31 October has no such day in February",
      "2027-10-31T12:00:00.000Z",
      "2028-03-02T12:00:00.000Z",
    ],
    ["the year turns", "2027-11-15T12:00:00.000Z", "2028-03-15T12:00:00.000Z"],
  ])("counts calendar months: %s", async (_, first, due) => {
    const early = open([justAfter(first)], { first, now: justBefore(due) });
    await askForRating();
    expect(early.requestReview).not.toHaveBeenCalled();
    const native = open([justAfter(first)], { first, now: due });
    await askForRating();
    expect(native.requestReview).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["before the four months are over", [justAfter(FIRST)], { now: justBefore(DUE) }],
    ["for a match made before the first", [justBefore(FIRST)], {}],
    ["for a match made as the first came", [FIRST], {}],
    ["while the API does not say when the match was made", [undefined], {}],
    ["on a phone that keeps no date", [justAfter(FIRST)], { first: "true" }],
  ])("does not come %s", async (_, matches, at) => {
    const native = open(matches, at);
    const kept = store.get(ASKED);
    await askForRating();
    expect(native.isAvailableAsync).not.toHaveBeenCalled();
    expect(native.requestReview).not.toHaveBeenCalled();
    expect(store.get(ASKED)).toBe(kept);
    expect(captured).not.toHaveBeenCalled();
  });

  it("does not come for the match of whoever was signed in before", async () => {
    const native = open([justAfter(FIRST)]);
    await clearSession();
    await saveSession(session(2));
    // Their own, from before the first request.
    matchOpened(justBefore(FIRST));
    await askForRating();
    expect(native.requestReview).not.toHaveBeenCalled();
  });

  it("waits, still due, while the phone has no store to ask", async () => {
    const native = open([justAfter(FIRST)]);
    native.isAvailableAsync.mockResolvedValueOnce(false);
    await askForRating();
    expect(native.requestReview).not.toHaveBeenCalled();
    expect(store.get(ASKED)).toBe(FIRST);
    await askForRating();
    expect(native.requestReview).toHaveBeenCalledTimes(1);
  });

  it("is not made again when it fails", async () => {
    const failure = new Error("no window to show it in");
    open([justAfter(FIRST)]);
    const native = module({ requestReview: jest.fn(async () => Promise.reject(failure)) });
    await expect(askForRating()).resolves.toBeUndefined();
    expect(captured.mock.calls).toEqual([[failure]]);
    await askForRating();
    expect(native.requestReview).toHaveBeenCalledTimes(1);
  });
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
