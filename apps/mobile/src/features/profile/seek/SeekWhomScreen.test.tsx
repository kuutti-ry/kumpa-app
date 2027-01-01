import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import type * as React from "react";
import { AccessibilityInfo, Platform, Text } from "react-native";
import { saveSession } from "@/lib/session";
import { a11yProblems, type HostNode, pressables } from "@/test/a11y";
import { FAILED_TO_LOAD } from "@/test/failed";
import { expectPinnedHeader } from "@/test/layout";
import { onboardingStatus } from "@/test/onboarding";
import { renderWithTheme } from "@/test/render";
import { SeekWhomScreen } from "./SeekWhomScreen";

// Whom one seeks (#542): the seeks step's rows from the stored answer, each a
// checkbox, saved on leaving, one to three, and whoever has no consent never gets
// this far.

/** Stands in for the identity slice's consent, which the route draws. */
const askConsent = jest.fn((inForce: string) => <Text>{`consent ${inForce}`}</Text>);

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 10));
const show = async (ui: React.ReactElement) => {
  let view: Awaited<ReturnType<typeof renderWithTheme>> | undefined;
  await act(async () => {
    view = await renderWithTheme(ui);
    await settle();
  });
  return view as NonNullable<typeof view>;
};
const press = (element: ReturnType<typeof screen.getByRole>) =>
  act(async () => {
    fireEvent.press(element);
    await settle();
  });
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const envelope = (code: string, status: number) =>
  json({ error: { code, message: "no", requestId: "r" } }, status);

const CONSENT = { version: "2026-10-01", at: "2026-10-01T10:00:00.000Z" };

/** What the API keeps; a save replaces what it names, unless `refusal` answers it. */
type Server = {
  seeks: string[] | null;
  ageWindow: { min: number; max: number } | null;
  consent: typeof CONSENT | null;
  /** The answer to a save instead of taking it. */
  refusal: (() => Response) | null;
  /** Every read fails. */
  failing: boolean;
  /** The network is gone: every request is lost, a save counted as it went. */
  offline: boolean;
  /** Every read waits for this. */
  wait: Promise<void>;
};

function fakeApi(start: Partial<Server> = {}) {
  const server: Server = {
    seeks: ["woman"],
    ageWindow: { min: 25, max: 40 },
    consent: CONSENT,
    refusal: null,
    failing: false,
    offline: false,
    wait: Promise.resolve(),
    ...start,
  };
  const writes: unknown[] = [];
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const path = new URL(request.url).pathname;
    if (request.method !== "GET") {
      const body = (await request.json()) as { seeks?: string[] };
      writes.push({ method: request.method, path, body });
      if (server.offline) throw new TypeError("Network request failed");
      if (server.refusal) return server.refusal();
      server.seeks = body.seeks ?? server.seeks;
      return json({ seeks: server.seeks, ageWindow: server.ageWindow });
    }
    await server.wait;
    if (server.offline) throw new TypeError("Network request failed");
    if (server.failing) return envelope("internal_error", 500);
    if (path === "/preferences") return json({ seeks: server.seeks, ageWindow: server.ageWindow });
    if (path === "/profile") {
      return json({
        profile: {
          displayName: "Aino",
          bio: null,
          fields: {},
          prompts: [],
          specialCategoryConsent: server.consent,
          updatedAt: "2026-10-08T10:00:00.000Z",
        },
        completeness: { complete: false, missing: ["photos"] },
        home: null,
      });
    }
    if (path === "/onboarding") {
      return json(
        onboardingStatus({
          age: 36,
          consents: { terms: "t", privacy: "p", specialCategory: server.consent && "s" },
        }),
      );
    }
    return envelope("not_found", 404);
  }) as unknown as typeof fetch;
  return { server, writes };
}

const { __navigation: navigation, __router: router } = jest.requireMock("expo-router") as {
  __navigation: { emit: (name: string, event: unknown) => void };
  __router: { push: jest.Mock; replace: jest.Mock; back: jest.Mock; dismissTo: jest.Mock };
};

/** The back gesture, the back button or Android's back key, as the stack reports it. */
const leave = async () => {
  const event = { preventDefault: jest.fn(), data: { action: { type: "GO_BACK" } } };
  await act(async () => {
    navigation.emit("beforeRemove", event);
    await settle();
  });
  return event;
};
/** Leaving as the stack does it: the screen goes at once, its save on the way after it (#238). */
const leaveAndGo = async (view: Awaited<ReturnType<typeof show>>) => {
  await leave();
  await act(async () => {
    view.unmount();
    await settle();
  });
};

const ROWS = ["Women", "Men", "Non-binary people", "Anyone"];
const KEEP_ONE = "Keep at least one.";
const FAILED = "That didn’t work. Try again.";
const LOAD_FAILED = FAILED_TO_LOAD;
const THE_QUESTION = "Leave without saving?";
const BACK = "Back to what you seek";

const button = (name: string) => screen.getByRole("button", { name });
/** A row by its word, chosen or not: the chosen one's name carries its mark. */
const row = (name: string) => screen.getByRole("checkbox", { name: new RegExp(`^(✓ )?${name}$`) });
const chosen = () => ROWS.filter((name) => row(name).props.accessibilityState?.checked === true);

const opened = async (start?: Partial<Server>) => {
  const api = fakeApi(start);
  const view = await show(<SeekWhomScreen askConsent={askConsent} />);
  await waitFor(() => expect(row("Women")).toBeTruthy());
  return { ...api, view };
};

const saved = (seeks: string[]) => ({ method: "PUT", path: "/preferences", body: { seeks } });

beforeEach(async () => {
  router.push.mockClear();
  router.replace.mockClear();
  router.back.mockClear();
  router.dismissTo.mockClear();
  await saveSession({
    sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
    accessToken: token("access"),
    accessExpiresAt: "2030-01-01T00:15:00.000Z",
    refreshToken: `${token("family")}.${token("refresh")}`,
    refreshExpiresAt: "2030-04-01T00:00:00.000Z",
  });
});
afterEach(() => jest.restoreAllMocks());

describe("SeekWhomScreen", () => {
  it("keeps the question and the way back to the list pinned above the rows", async () => {
    await opened();
    expectPinnedHeader("Who are you looking for?", BACK);
    await press(button(BACK));
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it("has the question's caption over the rows, and no other line: Anyone says the rest (#581, #958)", async () => {
    await opened();
    expect(screen.queryAllByText(/./).map((node) => node.props.children)).toEqual([
      "Who are you looking for?",
      "Choose who you want to meet. You can pick more than one.",
      "Women",
      "Men",
      "Non-binary people",
      "Anyone",
    ]);
  });

  it("has the rows and the way back, each labelled and a full target, and no Save", async () => {
    await opened();
    expect(button(BACK)).toBeTruthy();
    for (const name of ROWS) expect(row(name)).toBeTruthy();
    const found = pressables(screen.toJSON() as HostNode);
    expect(found).toHaveLength(5);
    expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it.each([
    ["one", ["man"], ["Men"]],
    ["two", ["non_binary", "woman"], ["Women", "Non-binary people"]],
    ["all three, which is Anyone", ["man", "woman", "non_binary"], ROWS],
  ])("starts from the stored answer: %s", async (_what, seeks, shown) => {
    await opened({ seeks });
    expect(chosen()).toEqual(shown);
  });

  describe("the only row chosen", () => {
    it("stays chosen and says why, in an assertive live region", async () => {
      await opened({ seeks: ["man"] });
      expect(screen.queryByText(KEEP_ONE)).toBeNull();
      await press(row("Men"));
      expect(chosen()).toEqual(["Men"]);
      expect(screen.getByText(KEEP_ONE).props.accessibilityLiveRegion).toBe("assertive");
    });

    it("is said aloud on iOS, which has no live region, and again at a second press", async () => {
      jest.replaceProperty(Platform, "OS", "ios");
      const said = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions");
      said.mockClear();
      await opened({ seeks: ["man"] });
      await press(row("Men"));
      expect(said.mock.calls).toEqual([[KEEP_ONE, { queue: true }]]);
      await press(row("Men"));
      expect(said.mock.calls).toEqual([
        [KEEP_ONE, { queue: true }],
        [KEEP_ONE, { queue: true }],
      ]);
      expect(screen.getAllByText(KEEP_ONE)).toHaveLength(1);
    });

    it("is said no more once another is chosen, and again when it is the only one anew", async () => {
      await opened({ seeks: ["man"] });
      await press(row("Men"));
      await press(row("Women"));
      expect(chosen()).toEqual(["Women", "Men"]);
      expect(screen.queryByText(KEEP_ONE)).toBeNull();
      await press(row("Men"));
      expect(chosen()).toEqual(["Women"]);
      expect(screen.queryByText(KEEP_ONE)).toBeNull();
      await press(row("Women"));
      expect(chosen()).toEqual(["Women"]);
      expect(screen.getByText(KEEP_ONE)).toBeTruthy();
    });

    it("is gone once Anyone is chosen", async () => {
      await opened({ seeks: ["man"] });
      await press(row("Men"));
      await press(row("Anyone"));
      expect(chosen()).toEqual(ROWS);
      expect(screen.queryByText(KEEP_ONE)).toBeNull();
    });

    it("changes nothing: leaving after it sends nothing", async () => {
      const { writes } = await opened({ seeks: ["man"] });
      await press(row("Men"));
      await leave();
      expect(writes).toEqual([]);
    });
  });

  it("chooses all three on Anyone, and dropping one takes Anyone off", async () => {
    await opened();
    await press(row("Anyone"));
    expect(chosen()).toEqual(ROWS);
    await press(row("Men"));
    expect(chosen()).toEqual(["Women", "Non-binary people"]);
  });

  it("leaves without a request or a word when nothing changed", async () => {
    const { writes, view } = await opened();
    const event = await leave();
    expect(event.preventDefault).not.toHaveBeenCalled();
    await leaveAndGo(view);
    expect(writes).toEqual([]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("sends nothing for a change taken back, nor for the same set in another order", async () => {
    const { writes, view } = await opened({ seeks: ["woman", "man"] });
    await press(row("Men"));
    await press(row("Men"));
    // The stored answer again; then Women last, which makes it ["man", "woman"].
    await press(row("Women"));
    await press(row("Women"));
    await leaveAndGo(view);
    expect(writes).toEqual([]);
  });

  it.each([
    ["one more", ["woman"], ["Men"], ["woman", "man"]],
    ["one fewer", ["woman", "man"], ["Men"], ["woman"]],
    ["as many, but others", ["woman"], ["Men", "Women"], ["man"]],
    ["everyone, by Anyone", ["woman"], ["Anyone"], ["woman", "man", "non_binary"]],
  ])("sends %s", async (_what, seeks, pressed, sent) => {
    const { writes, view } = await opened({ seeks });
    for (const name of pressed) await press(row(name));
    await leaveAndGo(view);
    expect(writes).toEqual([saved(sent)]);
  });

  it("sends exactly whom one seeks, once, on leaving, and nothing before it", async () => {
    const { writes, server, view } = await opened();
    await press(row("Men"));
    await press(row("Non-binary people"));
    expect(writes).toEqual([]);
    const event = await leave();
    await leave();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(writes).toEqual([saved(["woman", "man", "non_binary"])]);
    expect(server.seeks).toEqual(["woman", "man", "non_binary"]);
    await leaveAndGo(view);
    expect(writes).toHaveLength(1);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("brings a refused change back with the draft and says it could not be saved, and goes on the word", async () => {
    const { writes, view } = await opened({ refusal: () => envelope("internal_error", 500) });
    await press(row("Men"));
    await leaveAndGo(view);
    expect(writes).toEqual([saved(["woman", "man"])]);
    expect(router.push).toHaveBeenCalledWith("/profile/seek/whom");

    // The stack opens the screen again: what was chosen is there, and why it was not saved.
    await show(<SeekWhomScreen askConsent={askConsent} />);
    await waitFor(() => expect(screen.getByText(THE_QUESTION)).toBeTruthy());
    expect(chosen()).toEqual(["Women", "Men"]);
    expect(screen.getByText(FAILED)).toBeTruthy();

    await press(button("Leave without saving"));
    expect(screen.queryByText(THE_QUESTION)).toBeNull();
    expect(router.back).toHaveBeenCalledTimes(1);
    await leave();
    expect(writes).toHaveLength(1);
  });

  it.each([
    ["fi-FI", "Ketä tahansa", "Se ei onnistunut. Yritä uudelleen."],
    ["sv-FI", "Vem som helst", "Det gick inte. Försök igen."],
  ])("says in %s that a refused change could not be saved", async (tag, anyone, failed) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    try {
      fakeApi({ refusal: () => envelope("internal_error", 500) });
      const view = await show(<SeekWhomScreen askConsent={askConsent} />);
      await waitFor(() => expect(row(anyone)).toBeTruthy());
      await press(row(anyone));
      await leaveAndGo(view);
      await show(<SeekWhomScreen askConsent={askConsent} />);
      await waitFor(() => expect(screen.getByText(failed)).toBeTruthy());
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });

  // Nothing to compare the draft with yet, so it goes as it is: a draft is never dropped unasked.
  it("tries a refused draft again when it is left before the stored answer is read", async () => {
    const { server, writes, view } = await opened({
      refusal: () => envelope("internal_error", 500),
    });
    await press(row("Men"));
    await leaveAndGo(view);
    server.refusal = null;
    server.wait = new Promise(() => undefined);
    await show(<SeekWhomScreen askConsent={askConsent} />);
    expect(chosen()).toEqual(["Women", "Men"]);
    await leave();
    expect(writes).toEqual([saved(["woman", "man"]), saved(["woman", "man"])]);
    expect(server.seeks).toEqual(["woman", "man"]);
  });

  it("holds a change the network lost, as any refusal", async () => {
    const { server, view } = await opened();
    await press(row("Men"));
    server.offline = true;
    await leaveAndGo(view);
    expect(router.push).toHaveBeenCalledWith("/profile/seek/whom");
    // The network that lost the save has lost the read too.
    await show(<SeekWhomScreen askConsent={askConsent} />);
    await waitFor(() => expect(screen.getByText(FAILED)).toBeTruthy());
    expect(chosen()).toEqual(["Women", "Men"]);
    expect(screen.queryByText(LOAD_FAILED)).toBeNull();
  });

  describe("a change brought back with its read lost too", () => {
    const broughtBack = async () => {
      const { server, writes, view } = await opened();
      await press(row("Men"));
      server.offline = true;
      await leaveAndGo(view);
      const again = await show(<SeekWhomScreen askConsent={askConsent} />);
      await waitFor(() => expect(screen.getByText(THE_QUESTION)).toBeTruthy());
      return { server, writes, again };
    };

    it("tries the save again on the leaving after Keep editing", async () => {
      const { server, writes, again } = await broughtBack();
      await press(button("Keep editing"));
      expect(screen.queryByText(THE_QUESTION)).toBeNull();
      expect(screen.queryByText(LOAD_FAILED)).toBeNull();
      expect(router.back).not.toHaveBeenCalled();
      expect(chosen()).toEqual(["Women", "Men"]);
      server.offline = false;
      await leaveAndGo(again);
      expect(writes).toEqual([saved(["woman", "man"]), saved(["woman", "man"])]);
      expect(server.seeks).toEqual(["woman", "man"]);
      expect(router.push).toHaveBeenCalledTimes(1);
    });

    it("comes back again when that save is lost too", async () => {
      const { writes, again } = await broughtBack();
      await press(button("Keep editing"));
      await leaveAndGo(again);
      expect(writes).toHaveLength(2);
      expect(router.push).toHaveBeenCalledTimes(2);
      await show(<SeekWhomScreen askConsent={askConsent} />);
      await waitFor(() => expect(screen.getByText(THE_QUESTION)).toBeTruthy());
      expect(chosen()).toEqual(["Women", "Men"]);
    });

    it("goes back on Leave without saving, and sends nothing", async () => {
      const { server, writes } = await broughtBack();
      server.offline = false;
      await press(button("Leave without saving"));
      expect(screen.queryByText(THE_QUESTION)).toBeNull();
      expect(router.back).toHaveBeenCalledTimes(1);
      await leave();
      expect(writes).toHaveLength(1);
    });
  });

  it("keeps a refused draft on Keep editing, and saves it on the next leaving", async () => {
    const { writes, server, view } = await opened({
      refusal: () => envelope("internal_error", 500),
    });
    await press(row("Men"));
    await leaveAndGo(view);
    server.refusal = null;
    const again = await show(<SeekWhomScreen askConsent={askConsent} />);
    await waitFor(() => expect(screen.getByText(THE_QUESTION)).toBeTruthy());
    await press(button("Keep editing"));
    expect(screen.queryByText(THE_QUESTION)).toBeNull();
    expect(router.back).not.toHaveBeenCalled();
    await press(row("Non-binary people"));
    expect(chosen()).toEqual(ROWS);
    await leaveAndGo(again);
    expect(writes).toEqual([saved(["woman", "man"]), saved(["woman", "man", "non_binary"])]);
    expect(router.push).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["en-US", "Men", "Women", "This field needs your explicit consent first."],
    ["fi-FI", "Miehiä", "Naisia", "Tämä kenttä vaatii ensin nimenomaisen suostumuksesi."],
    [
      "sv-FI",
      "Män",
      "Kvinnor",
      "För att fylla i det här fältet behöver du först ge ditt uttryckliga samtycke.",
    ],
  ])(
    "comes back in %s with the choice and the consent asked when the consent is what is gone (#922)",
    async (tag, men, women, why) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        const { server, writes } = fakeApi({ refusal: () => envelope("consent_required", 403) });
        const view = await show(<SeekWhomScreen askConsent={askConsent} />);
        await waitFor(() => expect(row(women)).toBeTruthy());
        await press(row(men));
        server.consent = null;
        await leaveAndGo(view);
        expect(writes).toEqual([saved(["woman", "man"])]);
        expect(router.push).toHaveBeenCalledWith("/profile/seek/whom");

        await show(<SeekWhomScreen askConsent={askConsent} />);
        await waitFor(() => expect(screen.getByText(why)).toBeTruthy());
        expect(screen.getByText("consent s")).toBeTruthy();
        expect(row(men).props.accessibilityState?.checked).toBe(true);
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    },
  );

  it("says it is loading until the answer is read, and leaving then sends nothing", async () => {
    const { writes } = fakeApi({ wait: new Promise(() => undefined) });
    await show(<SeekWhomScreen askConsent={askConsent} />);
    expect(screen.getByText("Loading…").props.accessibilityLiveRegion).toBe("polite");
    expect(screen.queryByRole("checkbox")).toBeNull();
    await leave();
    expect(writes).toEqual([]);
  });

  it("says when the answer could not be read, and tries again", async () => {
    const { server } = fakeApi({ failing: true });
    await show(<SeekWhomScreen askConsent={askConsent} />);
    await waitFor(() => expect(screen.getByText(FAILED_TO_LOAD)).toBeTruthy());
    // Why, in words: the API answered 500.
    expect(
      screen.getByText("There’s a problem with Kumpa’s server. Try again in a moment."),
    ).toBeTruthy();
    const found = pressables(screen.toJSON() as HostNode);
    expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
    server.failing = false;
    await press(button("Try again"));
    await waitFor(() => expect(chosen()).toEqual(["Women"]));
    expect(screen.queryByText(FAILED_TO_LOAD)).toBeNull();
  });

  it("says it is loading again while Try again reads", async () => {
    const { server } = fakeApi({ failing: true });
    await show(<SeekWhomScreen askConsent={askConsent} />);
    await waitFor(() => expect(screen.getByText(LOAD_FAILED)).toBeTruthy());
    let answer: (() => void) | undefined;
    server.wait = new Promise((resolve) => {
      answer = resolve;
    });
    server.failing = false;
    await press(button("Try again"));
    expect(screen.getByText("Loading…").props.accessibilityLiveRegion).toBe("polite");
    expect(screen.queryByText(LOAD_FAILED)).toBeNull();
    await act(async () => {
      answer?.();
      await settle();
    });
    await waitFor(() => expect(chosen()).toEqual(["Women"]));
  });

  describe("for somebody whose answer did not save after the bank (#922)", () => {
    it("opens with nothing chosen, and saves the first answer on leaving", async () => {
      const { writes, server, view } = await opened({ seeks: null });
      expect(router.dismissTo).not.toHaveBeenCalled();
      expect(chosen()).toEqual([]);
      expect(screen.queryByText(KEEP_ONE)).toBeNull();
      // The consent is in: it is not asked again.
      expect(screen.queryByText(/^consent/)).toBeNull();
      await press(row("Men"));
      await leaveAndGo(view);
      expect(writes).toEqual([saved(["man"])]);
      expect(server.seeks).toEqual(["man"]);
    });

    it("saves nothing where nothing is chosen", async () => {
      const { writes, view } = await opened({ seeks: null });
      await leaveAndGo(view);
      expect(writes).toEqual([]);
      expect(router.push).not.toHaveBeenCalled();
    });

    it.each([
      ["with no answer", null, []],
      ["with an answer from before a new wording", ["woman"], ["Women"]],
    ])(
      "asks for the consent it counts only with, under the rows, %s",
      async (_what, seeks, rows) => {
        await opened({ seeks, consent: null });
        expect(chosen()).toEqual(rows);
        expect(screen.getByText("consent s")).toBeTruthy();
        const drawn = JSON.stringify(screen.toJSON());
        expect(drawn.indexOf("Anyone")).toBeLessThan(drawn.indexOf("consent s"));
      },
    );
  });

  it("asks for no consent while it is in", async () => {
    await opened();
    expect(screen.queryByText(/^consent/)).toBeNull();
  });

  it.each([
    [
      "fi-FI",
      "Ketä etsit?",
      "Takaisin siihen, mitä etsit",
      "Naisia",
      "Valitse vähintään yksi vaihtoehto.",
    ],
    ["sv-FI", "Vem söker du?", "Tillbaka till vad du söker", "Kvinnor", "Behåll minst en."],
  ])("speaks %s", async (tag, title, back, only, keepOne) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    try {
      fakeApi();
      await show(<SeekWhomScreen askConsent={askConsent} />);
      await waitFor(() => expect(row(only)).toBeTruthy());
      expectPinnedHeader(title, back);
      await press(row(only));
      expect(screen.getByText(keepOne)).toBeTruthy();
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });
});
