import type { ProfileCard, SentLikeCard } from "@kuutti/schema";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { AccessibilityInfo } from "react-native";
import { clearSession, saveSession } from "@/lib/session";
import { noProblems } from "@/test/a11y";
import { deferred } from "@/test/deferred";
import { FAILED_TO_LOAD } from "@/test/failed";
import { expectPinnedHeader } from "@/test/layout";
import { renderWithTheme, underProviders } from "@/test/render";
import { layOut, placePhotos } from "@/test/sight";
import { LikedCardScreen } from "./LikedCardScreen";

// The card of somebody the person liked, opened from Your choices (the
// maintainer, 01/01/2027): read by the like's day and place, with no decision on
// it, Block and report at its end, and what it says when the card is gone, the
// day's cards are used up or it could not be read.

const { __router: router } = jest.requireMock("expo-router") as {
  __router: { push: jest.Mock; back: jest.Mock };
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refusal = (code: string, status: number) =>
  json({ error: { code, message: "x", requestId: "r" } }, status);
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);

const DAY = "2026-12-31";
const PHOTO = "0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a01" as ProfileCard["photos"][number]["id"];
const card = (displayName: string): SentLikeCard => ({
  card: {
    accountId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a41",
    displayName,
    age: { years: 31, verifiedByBank: true },
    gender: null,
    place: { fi: "Kallio", sv: "Berghäll" },
    photos: [
      {
        id: PHOTO,
        blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
        width: 800,
        height: 1067,
        caption: null,
        description: null,
      },
    ],
    fields: {},
    bio: "Long walks.",
    prompts: [],
    voice: null,
    shared: { hobbies: [], languages: [], university: [], guild: [] },
  },
  distance: "nearby",
});

type Call = { method: string; path: string };
function api(answer: (call: Call) => Response | Promise<Response> | undefined) {
  const calls: Call[] = [];
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const call = { method: request.method, path: new URL(request.url).pathname };
    calls.push(call);
    const given = await answer(call);
    if (given) return given;
    if (call.path === "/blocks") return new Response(null, { status: 204 });
    if (call.path.startsWith("/photos/")) {
      return json({
        url: "https://media.test/card.webp",
        variant: call.path.split("/")[3],
        expiresAt: "2030-01-01T00:15:00.000Z",
      });
    }
    return refusal("not_found", 404);
  }) as unknown as typeof fetch;
  return calls;
}
const OPEN = `/likes/${DAY}/7`;
const opening = (answer: () => Response | Promise<Response>) => (call: Call) =>
  call.path === OPEN ? answer() : undefined;

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
const show = async () => {
  const view = await renderWithTheme(<LikedCardScreen day={DAY} position={7} />);
  await settle();
  return view;
};
const press = async (name: string) => {
  await act(async () => {
    fireEvent.press(screen.getByRole("button", { name }));
  });
  await settle();
};
const buttons = () =>
  screen.getAllByRole("button").map((button) => button.props.accessibilityLabel as string);
/** The words the screen reader was last taken to. */
const takenTo = () => {
  const calls = (AccessibilityInfo.sendAccessibilityEvent as jest.Mock).mock.calls;
  return (calls.at(-1)?.[0] as { props: { children?: unknown } } | undefined)?.props.children;
};

beforeEach(async () => {
  placePhotos();
  router.push.mockReset();
  router.back.mockReset();
  (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
  (AccessibilityInfo.sendAccessibilityEvent as jest.Mock).mockClear();
  await clearSession();
  await saveSession({
    sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
    accessToken: token("access"),
    accessExpiresAt: "2030-01-01T00:15:00.000Z",
    refreshToken: `${token("family")}.${token("refresh")}`,
    refreshExpiresAt: "2030-04-01T00:00:00.000Z",
  });
});
afterEach(() => jest.restoreAllMocks());

describe("a card opened from Liked", () => {
  it("shows the card to read, with how far the person lives and nothing to decide", async () => {
    const calls = api(opening(() => json(card("Henna"))));
    await show();

    expectPinnedHeader("Liked", "Back to your choices");
    expect(screen.getByRole("heading", { name: "Henna, 31" })).toBeTruthy();
    expect(screen.getByText("Long walks.")).toBeTruthy();
    expect(screen.getByText("Near you")).toBeTruthy();
    // No Pass, Later, Like or star, no Undo, and no part of the card to pick for a like.
    expect(buttons()).toEqual(["Back to your choices", "Your profile", "Block or report"]);
    expect(calls.filter((call) => !call.path.startsWith("/photos"))).toEqual([
      { method: "GET", path: OPEN },
    ]);
    noProblems();
  });

  it.each([
    ["fi-FI", "Tykätyt", "Takaisin valintoihisi"],
    ["sv-FI", "Gillade", "Tillbaka till dina val"],
  ])("is titled and left in %s", async (languageTag, title, back) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
    api(opening(() => json(card("Henna"))));
    await show();
    expect(screen.getByRole("heading", { name: title })).toBeTruthy();
    await press(back);
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it("goes back to Your choices once the person is blocked", async () => {
    const calls = api(opening(() => json(card("Henna"))));
    await show();
    await press("Block or report");
    await press("Block");
    await press("Block");
    await screen.findByText("Blocked.");
    expect(router.back).not.toHaveBeenCalled();
    await press("Done");

    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
    expect(calls).toContainEqual({ method: "POST", path: "/blocks" });
  });

  it.each([
    ["no longer there", "not_found", 404, "That card is no longer available."],
    [
      "past the day's cards",
      "card_budget_exceeded",
      429,
      "You’ve reached today’s limit for viewing profiles. You can browse again after midnight.",
    ],
  ])(
    "says so where the card is %s, the reader taken to the line, with nothing to try again",
    async (_what, code, status, words) => {
      api(opening(() => refusal(code, status)));
      await show();
      expect(screen.getByText(words).props.accessibilityLiveRegion).toBe("polite");
      expect(takenTo()).toBe(words);
      expect(buttons()).toEqual(["Back to your choices", "Your profile"]);
      expect(screen.queryByText(FAILED_TO_LOAD)).toBeNull();
      noProblems();
    },
  );

  it("says it is loading, then that it could not be read, and reads it again on Try again", async () => {
    let answer = deferred<Response>();
    const calls = api(opening(() => answer.promise));
    await show();
    expect(screen.getByText("Loading…").props.accessibilityLiveRegion).toBe("polite");
    await act(async () => answer.resolve(refusal("internal", 500)));
    await settle();
    expect(screen.getByText(FAILED_TO_LOAD)).toBeTruthy();
    expect(screen.queryByText("Loading…")).toBeNull();

    answer = deferred<Response>();
    await press("Try again");
    // The failure leaves as the card is asked for again.
    expect(screen.queryByText(FAILED_TO_LOAD)).toBeNull();
    expect(screen.getByText("Loading…")).toBeTruthy();
    await act(async () => answer.resolve(json(card("Henna"))));
    await settle();
    expect(screen.getByRole("heading", { name: "Henna, 31" })).toBeTruthy();
    expect(calls.filter((call) => call.path === OPEN)).toHaveLength(2);
  });

  it.each([
    ["the card", () => json(card("Henna"))],
    ["the failure", () => refusal("internal", 500)],
  ])("shows nothing of %s of a like it was opened by before", async (_what, late) => {
    const before = deferred<Response>();
    api((call) =>
      call.path === OPEN
        ? before.promise
        : call.path === `/likes/${DAY}/2`
          ? json(card("Katja"))
          : undefined,
    );
    const view = await show();
    await view.rerender(underProviders(<LikedCardScreen day={DAY} position={2} />));
    await settle();
    expect(screen.getByRole("heading", { name: "Katja, 31" })).toBeTruthy();

    await act(async () => before.resolve(late()));
    await settle();
    expect(screen.getByRole("heading", { name: "Katja, 31" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Henna, 31" })).toBeNull();
    expect(screen.queryByText(FAILED_TO_LOAD)).toBeNull();
  });

  it("says under the card when its photo is refused", async () => {
    api(
      (call) =>
        opening(() => json(card("Henna")))(call) ??
        (call.path === `/photos/${PHOTO}/card` ? refusal("photo_budget_exceeded", 429) : undefined),
    );
    await show();
    await layOut();
    const line = await screen.findByText(
      "You’ve reached today’s limit for viewing photos. You can see photos again after midnight.",
    );
    expect(line.props.accessibilityLiveRegion).toBe("polite");
    expect(screen.getByRole("heading", { name: "Henna, 31" })).toBeTruthy();
  });
});
