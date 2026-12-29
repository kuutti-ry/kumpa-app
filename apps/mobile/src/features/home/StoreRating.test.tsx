import { act } from "@testing-library/react-native";
import { AppState, type AppStateStatus } from "react-native";
import { clearSession, saveSession } from "@/lib/session";
import { matchOpened } from "@/lib/store-rating";
import { renderWithTheme, underProviders } from "@/test/render";
import { StoreRating } from "./StoreRating";

// When the phone's star dialog comes (#886): at a return to home after a match
// was opened, once the person has stayed a few seconds with the app in front;
// never at a start on home, nor over something there that waits for an answer.
// Which builds and phones ask at all is lib/store-rating.test.ts's.

const mockRequest = jest.fn(async () => undefined);
jest.mock("expo", () => {
  const actual = jest.requireActual("expo");
  return {
    ...actual,
    requireOptionalNativeModule: (name: string) =>
      name === "ExpoStoreReview"
        ? { isAvailableAsync: async () => true, requestReview: mockRequest }
        : actual.requireOptionalNativeModule(name),
  };
});
jest.mock("@/lib/environment", () => ({
  ...jest.requireActual("@/lib/environment"),
  isProduction: () => true,
}));

const { __focus: focus, __blur: blur } = jest.requireMock("expo-router") as {
  __focus: () => void;
  __blur: () => void;
};
const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);

let appIs: Set<(next: AppStateStatus) => void>;
const pass = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));
/** The pause as the person meets it. */
const PAUSE = 3_000;
/** Home left for the match's conversation, and home again. */
const openMatchAndReturn = () =>
  act(() => {
    blur();
    matchOpened();
    focus();
  });

beforeEach(async () => {
  store.clear();
  mockRequest.mockClear();
  appIs = new Set();
  jest.spyOn(AppState, "addEventListener").mockImplementation((_event, listener) => {
    appIs.add(listener);
    return { remove: () => appIs.delete(listener) } as never;
  });
  await saveSession({
    sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
    accessToken: token("access"),
    accessExpiresAt: "2030-01-01T00:15:00.000Z",
    refreshToken: `${token("family")}.${token("refresh")}`,
    refreshExpiresAt: "2030-04-01T00:00:00.000Z",
  });
  jest.useFakeTimers();
});
afterEach(async () => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  // The session goes, and the word of a match opened in it.
  await clearSession();
  matchOpened();
});

it("asks a few seconds after the return from the match, not before, and once", async () => {
  await renderWithTheme(<StoreRating waiting={false} />);
  await openMatchAndReturn();
  await pass(PAUSE - 1);
  expect(mockRequest).not.toHaveBeenCalled();
  await pass(1);
  expect(mockRequest).toHaveBeenCalledTimes(1);
  await openMatchAndReturn();
  await pass(PAUSE);
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

it("asks nothing at a start on home, nor at a return with no match opened", async () => {
  await renderWithTheme(<StoreRating waiting={false} />);
  await pass(PAUSE);
  await act(() => {
    blur();
    focus();
  });
  await pass(PAUSE);
  expect(mockRequest).not.toHaveBeenCalled();
});

it("asks on a home first drawn at the way back, as after a push opened the conversations", async () => {
  matchOpened();
  await renderWithTheme(<StoreRating waiting={false} />);
  await pass(PAUSE);
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

it("waits for the next return when home is left before the pause is over", async () => {
  await renderWithTheme(<StoreRating waiting={false} />);
  await openMatchAndReturn();
  await pass(PAUSE - 1);
  await act(() => blur());
  await pass(PAUSE);
  expect(mockRequest).not.toHaveBeenCalled();
  await act(() => focus());
  await pass(PAUSE);
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

it.each(["inactive", "background"] as const)(
  "waits for the next return when the app goes %s before the pause is over",
  async (next) => {
    await renderWithTheme(<StoreRating waiting={false} />);
    await openMatchAndReturn();
    await pass(PAUSE - 1);
    for (const listener of appIs) listener(next);
    for (const listener of appIs) listener("active");
    await pass(PAUSE);
    expect(mockRequest).not.toHaveBeenCalled();
    await act(() => {
      blur();
      focus();
    });
    await pass(PAUSE);
    expect(mockRequest).toHaveBeenCalledTimes(1);
  },
);

it("asks nothing once the screen has gone, and leaves no listener", async () => {
  const { unmount } = await renderWithTheme(<StoreRating waiting={false} />);
  await openMatchAndReturn();
  await unmount();
  await pass(PAUSE);
  expect(mockRequest).not.toHaveBeenCalled();
  expect(appIs.size).toBe(0);
});

it.each([
  ["stood there before the return", true],
  ["came during the pause", false],
])("waits for the next return after what %s was answered", async (_, before) => {
  const { rerender } = await renderWithTheme(<StoreRating waiting={before} />);
  await openMatchAndReturn();
  await pass(PAUSE - 1);
  if (!before) await rerender(underProviders(<StoreRating waiting />));
  await pass(PAUSE);
  // Answered: the dialog does not come for that tap.
  await rerender(underProviders(<StoreRating waiting={false} />));
  await pass(PAUSE);
  expect(mockRequest).not.toHaveBeenCalled();
  await act(() => {
    blur();
    focus();
  });
  await pass(PAUSE);
  expect(mockRequest).toHaveBeenCalledTimes(1);
});
