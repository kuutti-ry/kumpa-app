import { act, screen, userEvent } from "@testing-library/react-native";
import { ConversationScreen } from "@/features/chat";
import { clearSession, saveSession } from "@/lib/session";
import { matchOpened } from "@/lib/store-rating";
import { FAILED_TO_LOAD } from "@/test/failed";
import { renderWithTheme } from "@/test/render";
import { HomeScreen } from "./HomeScreen";

// The phone's star dialog where it comes (#886): the real conversation says
// that a match was opened, the real home screen has the dialog asked for at
// the return, and an unread notice, the offer of notifications or a home that
// could not be read keeps it for a later one. The moment's own rules are
// StoreRating.test.tsx's, and which builds ask lib/store-rating.test.ts's.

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
let mockGate: { status: string };
jest.mock("@/features/identity", () => ({
  ...jest.requireActual("@/features/identity"),
  useOnboardingGate: () => ({ ...mockGate, retry: jest.fn() }),
}));

const { __focus: focus, __blur: blur } = jest.requireMock("expo-router") as {
  __focus: () => void;
  __blur: () => void;
};
const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);

const MATCH = "3f9a2c1e-5b7d-4f01-8a2b-1c3d4e5f6a70";
const NOTICE = "00000000-0000-4000-8000-000000000001";
const warning = {
  id: NOTICE,
  kind: "warning",
  at: "2026-10-18T09:00:00.000Z",
  readAt: null,
  reason: "harassment",
};
const conversation = {
  id: MATCH,
  state: "open",
  closedHow: null,
  counterpart: { deleted: false, name: "Sanna", age: 31, thumb: null },
  lastMessage: null,
  unread: 0,
  yourTurn: true,
  limits: { maxLength: 2000 },
  counterpartReadUpTo: 0,
  contacts: { mine: [], theirs: [] },
  reportable: true,
};

/** The API behind both screens, by path; the rest is not found, as for a phone with nothing to tell. */
function api(answers: Record<string, () => Response>) {
  globalThis.fetch = jest.fn(async (input: Request | string) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    return answers[pathname]?.() ?? json({ error: { code: "not_found" } }, 404);
  }) as unknown as typeof fetch;
}
const closed = { "/gate": () => json({ state: "closed" }) };

const PAUSE = 3_000;
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
/** The pause at a return to home, on a clock of the test's own. */
async function returnHome({ opened = false, now = new Date() } = {}) {
  jest.useFakeTimers({ now });
  try {
    await act(() => {
      blur();
      if (opened) matchOpened();
      focus();
    });
    await act(() => jest.advanceTimersByTimeAsync(PAUSE));
  } finally {
    jest.useRealTimers();
  }
}

beforeEach(async () => {
  mockRequest.mockClear();
  mockGate = { status: "complete" };
  store.clear();
  await saveSession({
    sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
    accessToken: token("access"),
    accessExpiresAt: "2030-01-01T00:15:00.000Z",
    refreshToken: `${token("family")}.${token("refresh")}`,
    refreshExpiresAt: "2030-04-01T00:00:00.000Z",
  });
});
afterEach(async () => {
  await clearSession();
  matchOpened();
});

it("asks back on home once the match's conversation was on the screen", async () => {
  api({
    ...closed,
    [`/conversations/${MATCH}`]: () => json(conversation),
    [`/conversations/${MATCH}/messages`]: () => json({ messages: [] }),
  });
  const chat = await renderWithTheme(<ConversationScreen id={MATCH} />);
  await screen.findByRole("button", { name: "Send" });
  await settle();
  await chat.unmount();
  await renderWithTheme(<HomeScreen />);
  await screen.findByText("Your profile is finished. Matching has not opened yet.");
  expect(mockRequest).not.toHaveBeenCalled();
  await returnHome();
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

it.each([
  ["made since the first request", "2026-08-02T10:00:00.000Z", 1],
  ["from before it", "2026-07-30T10:00:00.000Z", 0],
])("asks a phone asked long ago again for a match %s alone", async (_, matchedAt, times) => {
  store.set("kuutti.preference.ratingAsked", "2026-08-01T10:00:00.000Z");
  api({
    ...closed,
    [`/conversations/${MATCH}`]: () => json({ ...conversation, matchedAt }),
    [`/conversations/${MATCH}/messages`]: () => json({ messages: [] }),
  });
  const chat = await renderWithTheme(<ConversationScreen id={MATCH} />);
  await screen.findByRole("button", { name: "Send" });
  await settle();
  await chat.unmount();
  await renderWithTheme(<HomeScreen />);
  await screen.findByText("Your profile is finished. Matching has not opened yet.");
  await returnHome({ now: new Date("2026-12-31T10:00:00.000Z") });
  expect(mockRequest).toHaveBeenCalledTimes(times);
});

it.each([
  ["is gone", 404],
  ["could not be read", 500],
])("asks nothing for a conversation that %s: the person saw no match", async (_, status) => {
  api({
    ...closed,
    [`/conversations/${MATCH}`]: () => json({ error: { code: "x", message: "x" } }, status),
    [`/conversations/${MATCH}/messages`]: () => json({ messages: [] }),
  });
  const chat = await renderWithTheme(<ConversationScreen id={MATCH} />);
  await settle();
  await chat.unmount();
  await renderWithTheme(<HomeScreen />);
  await screen.findByText("Your profile is finished. Matching has not opened yet.");
  await returnHome();
  expect(mockRequest).not.toHaveBeenCalled();
});

it("keeps it for the return after an unread notice was read", async () => {
  api({
    ...closed,
    "/notices": () => json({ notices: [warning] }),
    [`/notices/${NOTICE}/read`]: () => new Response(null, { status: 204 }),
  });
  await renderWithTheme(<HomeScreen />);
  const gotIt = await screen.findByRole("button", { name: "Got it" });
  await returnHome({ opened: true });
  expect(mockRequest).not.toHaveBeenCalled();
  await userEvent.setup().press(gotIt);
  await settle();
  expect(screen.queryByRole("button", { name: "Got it" })).toBeNull();
  expect(mockRequest).not.toHaveBeenCalled();
  api(closed);
  await returnHome();
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

it("keeps it for the return after the offer of notifications was answered", async () => {
  api({ "/gate": () => json({ state: "open" }) });
  await renderWithTheme(<HomeScreen />);
  const no = await screen.findByRole("button", { name: "No thanks" });
  await returnHome({ opened: true });
  expect(mockRequest).not.toHaveBeenCalled();
  await userEvent.setup().press(no);
  await settle();
  expect(screen.queryByRole("button", { name: "No thanks" })).toBeNull();
  expect(mockRequest).not.toHaveBeenCalled();
  await returnHome();
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

it("asks nothing over a home that could not be read", async () => {
  mockGate = { status: "unknown" };
  api(closed);
  await renderWithTheme(<HomeScreen />);
  expect(screen.getByText(FAILED_TO_LOAD)).toBeTruthy();
  await returnHome({ opened: true });
  expect(mockRequest).not.toHaveBeenCalled();
});
