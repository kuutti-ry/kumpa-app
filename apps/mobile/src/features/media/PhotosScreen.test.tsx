import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import * as ImagePicker from "expo-image-picker";
import { useLocales } from "expo-localization";
import * as SecureStore from "expo-secure-store";
import type * as React from "react";
import { AccessibilityInfo, Dimensions, Platform } from "react-native";
import { saveSession } from "@/lib/session";
import { a11yProblems, type HostNode, pressables } from "@/test/a11y";
import { fingerprintOf, installFingerprints, removeFingerprints } from "@/test/fingerprints";
import { expectPinnedHeader } from "@/test/layout";
import { renderWithTheme, underProviders } from "@/test/render";
import { FakeXhr, partsOf } from "@/test/xhr";
import { setLocalCheck } from "./localCheck";
import { PhotosScreen } from "./PhotosScreen";
import { rememberSource } from "./sources";

/**
 * The screen's work happens in promise chains and one macrotask (the upload's
 * XMLHttpRequest answers on a timer); rendering and pressing inside act() and
 * letting those settle keeps every state update inside a scope React knows about.
 */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 10));
const show = (ui: React.ReactElement) =>
  act(async () => {
    renderWithTheme(ui);
    await settle();
  });
const press = async (element: ReturnType<typeof screen.getByRole>) => {
  await fireEvent.press(element);
  await act(settle);
};
/** Every text on the screen, in order, the hidden too. */
const drawn = () =>
  screen
    .queryAllByText(/./, { includeHiddenElements: true })
    .map((node) => node.props.children as unknown);
/** What this test says aloud behind what is being said: iOS's way for words no line carries (#581). */
const queued = () =>
  jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockClear();
/** What this test says aloud on a phone with no queue to stand in: Android's way. */
const plain = () => jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockClear();
/** A screen reader's choice of one of a tile's actions (#179). */
const action = async (tile: ReturnType<typeof screen.getByRole>, name: string) => {
  await fireEvent(tile, "accessibilityAction", { nativeEvent: { actionName: name } });
  await act(settle);
};
const tile = (position: number) => screen.getByRole("button", { name: `Open photo ${position}` });
const slot = (position: number) => screen.getByTestId(`photo-tile-${position}`);
/** The grid as the tiles report it: two columns of 100-point squares with a 12-point gap. */
const layOut = async (...positions: number[]) => {
  for (const position of positions) {
    const index = position - 1;
    await fireEvent(slot(position), "layout", {
      nativeEvent: {
        layout: { x: (index % 2) * 112, y: Math.floor(index / 2) * 112, width: 100, height: 100 },
      },
    });
  }
};
const touch = (x: number, y: number) => ({ nativeEvent: { pageX: x, pageY: y } });
/** Whether the slot would take the touch from the tile's pressable now: true only while the tile is lifted. */
const lifted = (position: number): boolean =>
  slot(position).props.onMoveShouldSetResponderCapture() === true;
/** The order of every PUT /photos/order, answered as asked. */
const ordering = (orders: string[][]) => (req: Request) =>
  req.method === "PUT" && new URL(req.url).pathname === "/photos/order"
    ? req.json().then((body: { order: string[] }) => {
        orders.push(body.order);
        return json({
          photos: body.order.map((id, position) => ({ ...photo(1), id, position })),
          maxPhotos: 3,
          tips: [],
        });
      })
    : null;

const { __router: router } = jest.requireMock("expo-router") as {
  __router: { push: jest.Mock; replace: jest.Mock; back: jest.Mock };
};
const launch = ImagePicker.launchImageLibraryAsync as jest.Mock;
const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;
const { __files: files } = jest.requireMock("expo-file-system") as {
  __files: Map<string, string>;
};

const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const session = {
  sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
  accessToken: token("access"),
  accessExpiresAt: "2030-01-01T00:15:00.000Z",
  refreshToken: `${token("family")}.${token("refresh")}`,
  refreshExpiresAt: "2030-04-01T00:00:00.000Z",
};

const photo = (n: number) => ({
  id: `0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a${n.toString(16).padStart(2, "0")}`,
  blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
  width: 1600,
  height: 1200,
  state: n === 1 ? "approved" : "pending",
  rejectionReason: null,
  appealable: false,
  position: n - 1,
  createdAt: "2026-09-25T12:00:00.000Z",
  caption: null,
});
const list = (n: number, maxPhotos = 3) => ({
  photos: Array.from({ length: n }, (_, i) => photo(i + 1)),
  maxPhotos,
  tips: [],
});
/** Every photo approved: each one others see, and can be hidden from them. */
const approvedList = (n: number, maxPhotos = 3) => ({
  photos: Array.from({ length: n }, (_, i) => ({ ...photo(i + 1), state: "approved" })),
  maxPhotos,
  tips: [],
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const url = (id: string, variant: string) => ({
  url: `https://media.test/media/k/${variant}.webp?Signature=s`,
  variant,
  expiresAt: "2030-01-01T00:15:00.000Z",
  id,
});

/** The typed client's requests, answered by path: the list, then a URL per photo, then whatever the test adds. */
function fetchMock(handlers: Array<(req: Request) => Response | Promise<Response> | null>) {
  const calls: Request[] = [];
  const mock = jest.fn(async (input: Request | string) => {
    const req = input instanceof Request ? input : new Request(input);
    calls.push(req);
    for (const handler of handlers) {
      const res = await handler(req);
      if (res) return res;
    }
    throw new Error(`unexpected request ${req.method} ${req.url}`);
  });
  globalThis.fetch = mock as unknown as typeof fetch;
  return { calls, mock };
}
const answersUrls = (req: Request) => {
  const m = /\/photos\/([^/]+)\/(thumb|card|full)$/.exec(new URL(req.url).pathname);
  return m && req.method === "GET" ? json(url(m[1] ?? "", m[2] ?? "")) : null;
};
const answersList = (body: unknown) => (req: Request) =>
  req.method === "GET" && new URL(req.url).pathname === "/photos" ? json(body) : null;
/** The list as it stands after each change, the last one again after that: the screen reads it again for its tips (#287). */
const answersLists = (...bodies: unknown[]) => {
  let reads = 0;
  return (req: Request) => {
    if (req.method !== "GET" || new URL(req.url).pathname !== "/photos") return null;
    const body = bodies[Math.min(reads, bodies.length - 1)];
    reads += 1;
    return json(body);
  };
};

beforeEach(async () => {
  FakeXhr.install();
  launch.mockReset();
  router.push.mockReset();
  router.back.mockReset();
  setLocalCheck(null);
  // Which tips were said for which first photo lives on the device (#297): each test starts with none said.
  store.delete("kuutti.preference.photoTipsSeen");
  // The photo descriptions setting too (#296): each test starts from the defaults.
  store.delete("kuutti.preference.photoDescriptions");
  await saveSession(session);
});

describe("PhotosScreen", () => {
  it("lists the photos as thumbs with their state, in the card's order, and every control labelled", async () => {
    const { calls } = fetchMock([answersList(list(2)), answersUrls]);
    await show(<PhotosScreen />);
    expect(await screen.findByRole("heading", { name: "Your photos" })).toBeTruthy();
    expect(await screen.findByText("In review")).toBeTruthy();
    // No photo is called the main one (the maintainer, 28/12/2026): their order says it.
    expect(screen.queryByText(/main photo/i)).toBeNull();
    // thumb for the grid; never card or full here (rules/mobile.md Images).
    await waitFor(() =>
      expect(calls.filter((c) => /\/thumb$/.test(new URL(c.url).pathname))).toHaveLength(2),
    );
    expect(calls.some((c) => /\/(card|full)$/.test(new URL(c.url).pathname))).toBe(false);

    const found = pressables(screen.toJSON() as HostNode);
    expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
    // The arrow back (#616). Each photo: open, caption (#296), remove; the approved one's way out of sight.
    // Plus add and done. The moves are the tiles' actions, not buttons (#179).
    expect(found).toHaveLength(10);
    expect(screen.queryByRole("button", { name: "Move later" })).toBeNull();
    const tiles = screen.getAllByRole("button", { name: /^Open photo/ });
    expect(tiles).toHaveLength(2);
    for (const each of tiles) {
      expect(each.props.accessibilityActions).toEqual([
        { name: "moveEarlier", label: "Move earlier" },
        { name: "moveLater", label: "Move later" },
      ]);
    }
  });

  it("says on the photo itself that it is in review, in words a screen reader reads too, and nothing on the others (#376; the maintainer, 28/12/2026)", async () => {
    fetchMock([
      answersList({
        photos: [
          { ...photo(1), state: "pending" },
          { ...photo(2), state: "queued", position: 1 },
          { ...photo(3), state: "approved", position: 2 },
          { ...photo(4), state: "rejected", rejectionReason: "no_person", position: 3 },
        ],
        maxPhotos: 6,
        tips: [],
      }),
      answersUrls,
    ]);
    await show(<PhotosScreen />);
    // The same words for both waits: nobody does anything different between them (#581).
    expect(await screen.findAllByText("In review")).toHaveLength(2);
    expect(screen.queryByText("Waiting for review")).toBeNull();
    expect(screen.queryByText("Being reviewed")).toBeNull();
    for (const position of [1, 2]) {
      const sign = screen.getByTestId(`photo-in-review-${position}`);
      expect(within(sign).getByText("In review")).toBeTruthy();
      // It stands over the photo, and a touch goes through it to the photo.
      expect(sign.props.pointerEvents).toBe("none");
      expect(within(slot(position)).getByTestId(`photo-in-review-${position}`)).toBeTruthy();
    }
    for (const position of [3, 4]) {
      expect(screen.queryByTestId(`photo-in-review-${position}`)).toBeNull();
    }
    expect(pressables(screen.toJSON() as HostNode).flatMap((n) => a11yProblems(n))).toEqual([]);
  });

  it("a photo nobody reviewed in time says so, and that it can be added again (#376)", async () => {
    fetchMock([
      answersList({
        photos: [{ ...photo(1), state: "rejected", rejectionReason: "not_reviewed" }],
        maxPhotos: 3,
        tips: [],
      }),
      answersUrls,
    ]);
    await show(<PhotosScreen />);
    expect(
      await screen.findByText(
        "Not accepted. We didn’t review this photo in time. You can add it again.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Ask a person/ })).toBeNull();
  });

  it("a rejected photo says why in words, never a label name", async () => {
    fetchMock([
      answersList({
        photos: [{ ...photo(1), state: "rejected", rejectionReason: "no_person" }],
        maxPhotos: 3,
        tips: [],
      }),
      answersUrls,
    ]);
    await show(<PhotosScreen />);
    expect(await screen.findByText(/A profile photo has to show you/)).toBeTruthy();
    expect(screen.queryByText("Not accepted")).toBeNull();
    // Shown to nobody, so there is nothing to hide.
    expect(screen.queryByRole("button", { name: /^Hide photo/ })).toBeNull();
  });

  it("offers to ask a person to look at the check's rejection, and shows it queued again (#253)", async () => {
    const rejected = {
      ...photo(2),
      state: "rejected",
      rejectionReason: "no_person",
      appealable: true,
    };
    const queued = { ...rejected, state: "queued", rejectionReason: null, appealable: false };
    const { calls } = fetchMock([
      answersLists(
        { photos: [photo(1), rejected], maxPhotos: 3, tips: [] },
        { photos: [photo(1), queued], maxPhotos: 3, tips: [] },
      ),
      answersUrls,
      (req) =>
        req.method === "POST" && new URL(req.url).pathname === `/photos/${rejected.id}/appeal`
          ? json(queued)
          : null,
    ]);
    await show(<PhotosScreen />);
    expect(await screen.findByText(/A profile photo has to show you/)).toBeTruthy();
    const ask = screen.getByRole("button", { name: "Ask a person to look at photo 2" });
    expect(pressables(screen.toJSON() as HostNode).flatMap((n) => a11yProblems(n))).toEqual([]);
    await press(ask);
    expect(
      calls.some((c) => c.method === "POST" && /\/appeal$/.test(new URL(c.url).pathname)),
    ).toBe(true);
    expect(await screen.findByText("In review")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Ask a person to look/ })).toBeNull();
  });

  it("names each appeal by its photo's place, so several rejected photos do not sound alike (#217)", async () => {
    const rejected = (n: number) => ({
      ...photo(n),
      state: "rejected",
      rejectionReason: "no_person",
      appealable: true,
    });
    const { calls } = fetchMock([
      answersList({ photos: [rejected(1), photo(2), rejected(3)], maxPhotos: 3, tips: [] }),
      answersUrls,
      (req) =>
        req.method === "POST" && /\/appeal$/.test(new URL(req.url).pathname)
          ? json({ ...rejected(3), state: "queued", rejectionReason: null, appealable: false })
          : null,
    ]);
    await show(<PhotosScreen />);
    const asks = await screen.findAllByRole("button", { name: /^Ask a person to look/ });
    expect(asks.map((ask) => ask.props.accessibilityLabel)).toEqual([
      "Ask a person to look at photo 1",
      "Ask a person to look at photo 3",
    ]);
    // The label begins with the words the button shows, for voice control.
    expect(screen.getAllByText("Ask a person to look")).toHaveLength(2);
    await press(screen.getByRole("button", { name: "Ask a person to look at photo 3" }));
    expect(
      calls
        .filter((c) => c.method === "POST" && /\/appeal$/.test(new URL(c.url).pathname))
        .map((c) => new URL(c.url).pathname),
    ).toEqual([`/photos/${photo(3).id}/appeal`]);
  });

  it("offers no appeal where the API says there is none, and says so when the ask is refused", async () => {
    const sure = { ...photo(1), state: "rejected", rejectionReason: "nudity", appealable: false };
    const stale = {
      ...photo(2),
      state: "rejected",
      rejectionReason: "no_person",
      appealable: true,
    };
    fetchMock([
      answersList({ photos: [sure, stale], maxPhotos: 3, tips: [] }),
      answersUrls,
      (req) =>
        req.method === "POST" && /\/appeal$/.test(new URL(req.url).pathname)
          ? json({ error: { code: "photo_not_appealable", message: "x", requestId: "r" } }, 409)
          : null,
    ]);
    await show(<PhotosScreen />);
    expect(await screen.findAllByRole("button", { name: /^Ask a person to look/ })).toHaveLength(1);
    await press(screen.getByRole("button", { name: "Ask a person to look at photo 2" }));
    expect(
      await screen.findByText(
        "You can’t request a moderator review for this photo. Remove it and try another one.",
      ),
    ).toBeTruthy();
  });

  it("opens the zoom screen for a tapped photo with what its label needs", async () => {
    fetchMock([answersList(list(2)), answersUrls]);
    await show(<PhotosScreen />);
    await press(await screen.findByRole("button", { name: "Open photo 2" }));
    expect(router.push).toHaveBeenCalledWith({
      pathname: "/photos/[id]",
      params: { id: photo(2).id, blurhash: photo(2).blurhash, position: "2", total: "2" },
    });
  });

  it("reads the check's description after the caption in a photo's label, shows it under the photo when the setting asks, and hands it to the zoom screen (#296)", async () => {
    const description = {
      people: 1,
      setting: "outdoors",
      scene: ["lake"],
      objects: ["hiking", "dog"],
      smile: true,
      glasses: false,
      sunglasses: true,
      facialHair: false,
    };
    const words =
      "Automatic description: One person, outdoors, by a lake. Smiling, sunglasses. Hiking, with a dog.";
    const photos = [{ ...photo(1), caption: "travelling", description }, photo(2)];
    fetchMock([answersList({ photos, maxPhotos: 3, tips: [] }), answersUrls]);
    await show(<PhotosScreen />);
    expect(await screen.findByLabelText(`Photo 1 / 2. Travelling. ${words}`)).toBeTruthy();
    expect(screen.getByLabelText("Photo 2 / 2")).toBeTruthy();
    expect(screen.queryByText(words, { includeHiddenElements: true })).toBeNull();
    await press(screen.getByRole("button", { name: "Open photo 1" }));
    expect(router.push).toHaveBeenCalledWith({
      pathname: "/photos/[id]",
      params: expect.objectContaining({ description: JSON.stringify(description) }),
    });

    store.set(
      "kuutti.preference.photoDescriptions",
      JSON.stringify({ shown: true, objects: false }),
    );
    fetchMock([answersList({ photos, maxPhotos: 3, tips: [] }), answersUrls]);
    await show(<PhotosScreen />);
    const withoutObjects =
      "Automatic description: One person, outdoors, by a lake. Smiling, sunglasses.";
    expect(await screen.findByLabelText(`Photo 1 / 2. Travelling. ${withoutObjects}`)).toBeTruthy();
    expect(screen.getByText(withoutObjects, { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByText(withoutObjects)).toBeNull();
  });

  it("numbers no step, as onboarding's or on its own: the count was of the questions before the bank (#681)", async () => {
    fetchMock([answersList(list(2)), answersUrls]);
    await show(
      <PhotosScreen step={{ reading: false, onContinue: jest.fn(), onWithout: jest.fn() }} />,
    );
    expect(await screen.findByText("In review")).toBeTruthy();
    expect(screen.queryByText(/^Step /)).toBeNull();
    await show(<PhotosScreen />);
    expect(await screen.findByText("In review")).toBeTruthy();
    expect(screen.queryByText(/^Step /)).toBeNull();
  });

  it("has its title and the arrow back pinned above the grid, and both the arrow and Done return to where the person came from (#616)", async () => {
    fetchMock([answersList(list(2)), answersUrls]);
    await show(<PhotosScreen />);
    await screen.findByText("In review");
    expectPinnedHeader("Your photos", "Back to your profile");
    await press(screen.getByRole("button", { name: "Back to your profile" }));
    expect(router.back).toHaveBeenCalledTimes(1);
    await press(screen.getByRole("button", { name: "Done" }));
    expect(router.back).toHaveBeenCalledTimes(2);
  });

  describe("as onboarding's photos step (#581)", () => {
    const EXPLAIN =
      "Hold a photo and drag it to change the order. A new photo is checked before anyone else sees it.";
    const REFUSED = "Not accepted. Try another photo.";
    const FAILED = "That didn’t work. Try again.";
    const showStep = async () => {
      const onContinue = jest.fn();
      await show(<PhotosScreen step={{ reading: false, onContinue, onWithout }} />);
      return onContinue;
    };
    const onWithout = jest.fn();
    beforeEach(() => onWithout.mockReset());
    const WITHOUT = "Continue without this";
    /** The way on without two photos, which stands only once something failed (#922). */
    const without = () => screen.queryByRole("button", { name: WITHOUT });
    const onward = () => screen.getByRole("button", { name: "Continue" });
    const readOnly = () => onward().props.accessibilityState?.disabled;
    /** Photos in these states, in this order; a refused one with its reason, as the API sends it. */
    const inStates = (...states: string[]) => ({
      photos: states.map((state, index) => ({
        ...photo(index + 1),
        state,
        rejectionReason: state === "rejected" ? "other" : null,
      })),
      maxPhotos: 6,
      tips: [],
    });
    const isList = (req: Request) =>
      req.method === "GET" && new URL(req.url).pathname === "/photos";
    const reads = (calls: Request[]) => calls.filter(isList).length;
    /** The list read: refused as many times as given, then as `answer` says. */
    const failingReads = (times: number, answer: unknown) => {
      let failed = 0;
      return (req: Request) => {
        if (!isList(req)) return null;
        failed += 1;
        return failed <= times
          ? json({ error: { code: "internal_error", message: "x", requestId: "r" } }, 500)
          : json(answer);
      };
    };

    it("stands on the grid, its question as the heading and its line, with Continue in Done's place", async () => {
      fetchMock([answersList(inStates()), answersUrls]);
      await showStep();
      await screen.findByText(EXPLAIN);
      expect(drawn()).toEqual([
        "Your photos",
        "Add 2 to 6 photos of you. Start with one that shows your face clearly.",
        EXPLAIN,
        "Add a photo",
        "Continue",
      ]);
      // The step's only end is Continue: no arrow back (#616).
      expect(screen.queryByRole("button", { name: "Back to your profile" })).toBeNull();
      const heading = screen.getByRole("heading", { name: "Your photos" });
      expect(heading.props.role).toBe("heading");
      expect(heading.props["aria-level"]).toBe("1");
      expect(pressables(screen.toJSON() as HostNode).flatMap((node) => a11yProblems(node))).toEqual(
        [],
      );
    });

    it.each([
      [
        "fi-FI",
        "Kuvasi",
        "Lisää 2–6 kuvaa itsestäsi. Aloita kuvasta, jossa kasvosi näkyvät selvästi.",
        "Jatka",
      ],
      [
        "sv-FI",
        "Dina foton",
        "Lägg till 2–6 foton på dig. Börja med ett där ditt ansikte syns tydligt.",
        "Fortsätt",
      ],
    ])("says it in %s", async (tag, question, line, onwardWord) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        fetchMock([answersList(inStates()), answersUrls]);
        await showStep();
        expect(await screen.findByRole("heading", { name: question })).toBeTruthy();
        expect(drawn().slice(0, 2)).toEqual([question, line]);
        expect(screen.getByRole("button", { name: onwardWord })).toBeTruthy();
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });

    it("keeps its own title and Done where it is no step, with no line and no Continue", async () => {
      fetchMock([answersList(approvedList(2)), answersUrls]);
      await show(<PhotosScreen />);
      await screen.findByRole("button", { name: "Open photo 2" });
      expect(screen.getByRole("heading", { name: "Your photos" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
      expect(screen.queryByText(/^Add 2 to 6 photos of you/)).toBeNull();
    });

    it.each<[string, boolean, string[]]>([
      ["no photo", true, []],
      ["one through", true, ["approved"]],
      ["one in review", true, ["pending"]],
      ["one through and one refused", true, ["approved", "rejected"]],
      ["two refused", true, ["rejected", "rejected"]],
      ["one through and one with a person", false, ["approved", "queued"]],
      ["two in review", false, ["pending", "pending"]],
      ["two through", false, ["approved", "approved"]],
      ["two through and one refused", false, ["approved", "approved", "rejected"]],
    ])("counts %s as the API counts: Continue read-only, %s", async (_what, held, states) => {
      fetchMock([answersList(inStates(...states)), answersUrls]);
      const onContinue = await showStep();
      await screen.findByText(EXPLAIN);
      expect(readOnly()).toBe(held);
      await press(onward());
      expect(onContinue).toHaveBeenCalledTimes(held ? 0 : 1);
    });

    it("holds Continue until the list is read, with the grid's lead left for then", async () => {
      let answer: () => void = () => undefined;
      fetchMock([
        (req) =>
          isList(req)
            ? new Promise<Response>((resolve) => {
                answer = () => resolve(json(inStates("approved", "approved")));
              })
            : null,
        answersUrls,
      ]);
      await showStep();
      expect(readOnly()).toBe(true);
      // The line names the most photos there may be, which the list says.
      expect(drawn()).toEqual(["Your photos", "Add a photo", "Continue"]);
      await act(async () => {
        answer();
        await settle();
      });
      expect(readOnly()).toBe(false);
      expect(screen.getByText(EXPLAIN)).toBeTruthy();
    });

    it("holds Continue while a photo action runs, and gives it back when that ends", async () => {
      fetchMock([answersList(inStates("approved", "approved")), answersUrls]);
      let answer: (result: { canceled: true }) => void = () => undefined;
      launch.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      const onContinue = await showStep();
      await press(await screen.findByRole("button", { name: "Add a photo" }));
      expect(readOnly()).toBe(true);
      await press(onward());
      expect(onContinue).not.toHaveBeenCalled();
      await act(async () => {
        answer({ canceled: true });
        await settle();
      });
      expect(readOnly()).toBe(false);
    });

    it("reads the list again at a press of Continue, and goes on", async () => {
      const { calls } = fetchMock([answersList(inStates("approved", "pending")), answersUrls]);
      const onContinue = await showStep();
      await screen.findByText(EXPLAIN);
      expect(reads(calls)).toBe(1);
      expect(onContinue).not.toHaveBeenCalled();
      await press(onward());
      expect(reads(calls)).toBe(2);
      expect(onContinue).toHaveBeenCalledTimes(1);
    });

    it("shows a photo refused since the list was read on its tile, and holds Continue", async () => {
      fetchMock([
        answersLists(inStates("approved", "pending"), inStates("approved", "rejected")),
        answersUrls,
      ]);
      await showStep();
      await screen.findByText("In review");
      expect(readOnly()).toBe(false);
      await press(onward());
      expect(await screen.findByText(REFUSED)).toBeTruthy();
      expect(screen.queryByText("In review")).toBeNull();
      expect(readOnly()).toBe(true);
    });

    it("holds Continue while the status it asked for is read", async () => {
      fetchMock([answersList(inStates("approved", "approved")), answersUrls]);
      const onContinue = jest.fn();
      await show(<PhotosScreen step={{ reading: true, onContinue, onWithout: jest.fn() }} />);
      await screen.findByText(EXPLAIN);
      expect(readOnly()).toBe(true);
      await press(onward());
      expect(onContinue).not.toHaveBeenCalled();
    });

    it("shows the upload's words for a list that could not be read, leaves Continue pressable, and a press reads it again, and they go", async () => {
      const { calls } = fetchMock([failingReads(1, inStates("approved")), answersUrls]);
      const onContinue = await showStep();
      expect(await screen.findByText(FAILED)).toBeTruthy();
      // No list, so no way to tell two photos from none: the press is what asks again.
      expect(screen.queryByText(EXPLAIN)).toBeNull();
      expect(readOnly()).toBe(false);
      expect(
        screen.getByRole("button", { name: "Add a photo" }).props.accessibilityState?.disabled,
      ).toBe(true);
      await press(onward());
      expect(reads(calls)).toBe(2);
      expect(onContinue).toHaveBeenCalledTimes(1);
      await screen.findByText(EXPLAIN);
      expect(screen.queryByText(FAILED)).toBeNull();
      // Read, the list decides again: one photo holds the step.
      expect(readOnly()).toBe(true);
      expect(
        screen.getByRole("button", { name: "Add a photo" }).props.accessibilityState?.disabled,
      ).toBe(false);
    });

    it("keeps the list it has, and Continue pressable, when the read at a press fails", async () => {
      let refuse = false;
      const answers = answersList(inStates("approved", "approved"));
      fetchMock([
        (req) =>
          refuse && isList(req)
            ? json({ error: { code: "internal_error", message: "x", requestId: "r" } }, 500)
            : null,
        answers,
        answersUrls,
      ]);
      const onContinue = await showStep();
      await screen.findByText(EXPLAIN);
      refuse = true;
      await press(onward());
      expect(await screen.findByText(FAILED)).toBeTruthy();
      expect(tile(2)).toBeTruthy();
      expect(readOnly()).toBe(false);
      expect(onContinue).toHaveBeenCalledTimes(1);
      // Two photos count: Continue is the way on, and nothing goes on without them.
      expect(without()).toBeNull();
    });

    describe("somebody whose photos do not go up (#922)", () => {
      const refused = (code: string, status: number) => ({
        status,
        body: JSON.stringify({ error: { code, message: "x", requestId: "r" } }),
      });
      const upload = async () => {
        launch.mockResolvedValueOnce({
          canceled: false,
          assets: [{ uri: "file:///a.jpg", width: 1200, height: 900 }],
        });
        await press(await screen.findByRole("button", { name: "Add a photo" }));
      };

      it("offers no way on without them while nothing has failed", async () => {
        fetchMock([answersList(inStates("approved")), answersUrls]);
        await showStep();
        await screen.findByText(EXPLAIN);
        expect(without()).toBeNull();
      });

      it.each<[string, () => Promise<void>]>([
        [
          "an upload the API refused",
          async () => {
            FakeXhr.answers = [refused("internal_error", 500)];
            await upload();
          },
        ],
        [
          "photos the phone would not open",
          async () => {
            launch.mockRejectedValueOnce(new Error("permission denied"));
            await press(await screen.findByRole("button", { name: "Add a photo" }));
          },
        ],
        [
          "a photo the phone's check refused",
          async () => {
            setLocalCheck(async () => "refuse");
            await upload();
          },
        ],
      ])("lets them on without two after %s", async (_what, fail) => {
        fetchMock([answersList(inStates("approved")), answersUrls]);
        const onContinue = await showStep();
        await screen.findByText(EXPLAIN);
        await fail();
        await waitFor(() => expect(without()).toBeTruthy());
        expect(readOnly()).toBe(true);
        expect(
          pressables(screen.toJSON() as HostNode).flatMap((node) => a11yProblems(node)),
        ).toEqual([]);
        await press(screen.getByRole("button", { name: WITHOUT }));
        expect(onWithout).toHaveBeenCalledTimes(1);
        expect(onContinue).not.toHaveBeenCalled();
      });

      it("lets them on when the list cannot be read at all, and keeps the way once it is read with too few", async () => {
        fetchMock([failingReads(1, inStates("approved")), answersUrls]);
        await showStep();
        await screen.findByText(FAILED);
        expect(without()).toBeTruthy();
        await press(onward());
        await screen.findByText(EXPLAIN);
        expect(without()).toBeTruthy();
      });

      it("takes the way on without them away once two are there", async () => {
        fetchMock([
          answersLists(inStates("approved"), inStates("approved", "pending")),
          answersUrls,
        ]);
        await showStep();
        await screen.findByText(EXPLAIN);
        launch.mockRejectedValueOnce(new Error("permission denied"));
        await press(screen.getByRole("button", { name: "Add a photo" }));
        await waitFor(() => expect(without()).toBeTruthy());
        FakeXhr.answers = [
          { status: 201, body: JSON.stringify({ ...photo(2), state: "pending" }) },
        ];
        await upload();
        await waitFor(() => expect(tile(2)).toBeTruthy());
        expect(without()).toBeNull();
        expect(readOnly()).toBe(false);
      });

      it("holds it while a photo is being picked, and while the status is read", async () => {
        fetchMock([answersList(inStates("approved")), answersUrls]);
        const step = { onContinue: jest.fn(), onWithout };
        const view = await renderWithTheme(<PhotosScreen step={{ ...step, reading: false }} />);
        await screen.findByText(EXPLAIN);
        launch.mockRejectedValueOnce(new Error("permission denied"));
        await press(screen.getByRole("button", { name: "Add a photo" }));
        await waitFor(() => expect(without()).toBeTruthy());
        let answer: (result: { canceled: true }) => void = () => undefined;
        launch.mockReturnValueOnce(
          new Promise((resolve) => {
            answer = resolve;
          }),
        );
        await press(screen.getByRole("button", { name: "Add a photo" }));
        expect(without()?.props.accessibilityState?.disabled).toBe(true);
        await act(async () => {
          answer({ canceled: true });
          await settle();
        });
        expect(without()?.props.accessibilityState?.disabled).toBe(false);
        await view.rerender(underProviders(<PhotosScreen step={{ ...step, reading: true }} />));
        expect(without()?.props.accessibilityState?.disabled).toBe(true);
      });

      it.each([
        [
          "a caption that did not save",
          "PUT",
          async () => {
            await press(screen.getByRole("button", { name: "Caption of photo 1" }));
            await press(screen.getByRole("radio", { name: "Travelling" }));
          },
        ],
      ])("is not offered it for %s: the photos are up", async (_what, method, fail) => {
        fetchMock([
          answersList(inStates("approved")),
          answersUrls,
          (req) =>
            req.method === method
              ? json({ error: { code: "internal_error", message: "x", requestId: "r" } }, 500)
              : null,
        ]);
        await showStep();
        await screen.findByText(EXPLAIN);
        await fail();
        expect(without()).toBeNull();
      });
    });
  });

  it("the move-later action sends the new order and renumbers", async () => {
    const { calls } = fetchMock([
      answersList(list(2)),
      answersUrls,
      (req) =>
        req.method === "PUT" && new URL(req.url).pathname === "/photos/order"
          ? json({
              photos: [
                { ...photo(2), position: 0 },
                { ...photo(1), position: 1 },
              ],
              maxPhotos: 3,
              tips: [],
            })
          : null,
    ]);
    await show(<PhotosScreen />);
    await screen.findByRole("button", { name: "Open photo 1" });
    await action(tile(1), "moveLater");
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const put = calls.find((c) => c.method === "PUT");
    expect(JSON.parse(await (put as Request).text())).toEqual({
      order: [photo(2).id, photo(1).id],
    });
  });

  it("removes a photo only after the confirmation", async () => {
    const { calls } = fetchMock([
      answersLists(list(1), list(0)),
      answersUrls,
      (req) => (req.method === "DELETE" ? new Response(null, { status: 204 }) : null),
    ]);
    await show(<PhotosScreen />);
    await press(await screen.findByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Remove this photo?")).toBeTruthy();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    const found = pressables(screen.toJSON() as HostNode);
    expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);

    await press(screen.getByRole("button", { name: "Remove photo" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Open photo/ })).toBeNull());
    expect(screen.queryByText("Remove this photo?")).toBeNull();
  });

  it("adds a photo: picker, on-device check, pre-resize, upload with progress, then the grid grows", async () => {
    fetchMock([answersLists(list(1), list(2)), answersUrls]);
    launch.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: "file:///a.heic", width: 4032, height: 3024 }],
    });
    const checked: string[] = [];
    setLocalCheck(async (uri) => {
      checked.push(uri);
      return "allow";
    });
    FakeXhr.answers = [{ status: 201, body: JSON.stringify({ ...photo(2), state: "pending" }) }];

    await show(<PhotosScreen />);
    await press(await screen.findByRole("button", { name: "Add a photo" }));
    await waitFor(() => expect(tile(2)).toBeTruthy());
    expect(checked).toEqual(["file:///a.heic"]); // the picked file, before the resize
    const sent = FakeXhr.sent[0];
    const parts = partsOf(sent);
    expect(parts[0]).toMatchObject({ uri: "file:///a.heic#resized", type: "image/jpeg" });
    expect(screen.getAllByText("In review")).toHaveLength(1);
  });

  it("a photo the on-device check refuses is never sent, and the person is told in one line", async () => {
    fetchMock([answersList(list(1)), answersUrls]);
    launch.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: "file:///nude.jpg", width: 3000, height: 2000 }],
    });
    setLocalCheck(async () => "refuse");
    await show(<PhotosScreen />);
    await press(await screen.findByRole("button", { name: "Add a photo" }));
    expect(await screen.findByText("This photo cannot be used.")).toBeTruthy();
    expect(FakeXhr.sent).toHaveLength(0);
    expect(screen.getAllByRole("button", { name: /^Open photo/ })).toHaveLength(1);
  });

  describe("several photos picked at once (#681)", () => {
    /** An upload that waits for the test, so the words on the way can be read. */
    class HeldXhr extends FakeXhr {
      static held: HeldXhr[] = [];
      override send(body: FormData | null): void {
        FakeXhr.sent.push({ method: "POST", url: "", headers: {}, body });
        HeldXhr.held.push(this);
      }
    }
    const lands = (n: number) =>
      act(async () => {
        const xhr = HeldXhr.held.shift();
        if (!xhr) throw new Error("no upload under way");
        xhr.status = 201;
        xhr.responseText = JSON.stringify({ ...photo(n), state: "pending" });
        xhr.onload?.();
      });
    const picks = (...names: string[]) =>
      launch.mockResolvedValueOnce({
        canceled: false,
        assets: names.map((name) => ({ uri: `file:///${name}.jpg`, width: 3000, height: 2000 })),
      });
    /** A photo's tile, in the language of the test. */
    const tileIn = (position: number) =>
      screen.queryByRole("button", {
        name: new RegExp(`^(Open photo|Avaa kuva|Öppna foto) ${position}$`),
      });
    beforeEach(() => {
      HeldXhr.held = [];
    });

    it.each([
      ["en-US", "Add a photo", "Uploading photo 1 of 2… 50 %", "Uploading photo 2 of 2… 0 %"],
      ["fi-FI", "Lisää kuva", "Lähetetään kuvaa 1/2… 50 %", "Lähetetään kuvaa 2/2… 0 %"],
      [
        "sv-FI",
        "Lägg till ett foto",
        "Laddar upp foto 1 av 2… 50 %",
        "Laddar upp foto 2 av 2… 0 %",
      ],
    ])(
      "says in %s which of how many is going, and the grid grows by each as it lands",
      async (tag, add, first, second) => {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
        try {
          fetchMock([answersLists(list(1), list(3)), answersUrls]);
          picks("a", "b");
          (globalThis as { XMLHttpRequest: unknown }).XMLHttpRequest = HeldXhr;
          await show(<PhotosScreen />);
          await press(await screen.findByRole("button", { name: add }));
          await waitFor(() => expect(HeldXhr.held).toHaveLength(1));
          await act(async () =>
            HeldXhr.held[0]?.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 2 }),
          );
          expect(screen.getByText(first)).toBeTruthy();
          await lands(2);
          expect(await screen.findByText(second)).toBeTruthy();
          expect(tileIn(2)).toBeTruthy();
          await lands(3);
          await waitFor(() => expect(tileIn(3)).toBeTruthy());
          expect(screen.queryByText(second)).toBeNull();
        } finally {
          (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
        }
      },
    );

    it.each([
      [
        "en-US",
        "Add a photo",
        "One of the photos cannot be used.",
        "2 of the photos cannot be used.",
      ],
      ["fi-FI", "Lisää kuva", "Yhtä kuvista ei voi käyttää.", "2 kuvaa ei voi käyttää."],
      [
        "sv-FI",
        "Lägg till ett foto",
        "Ett av fotona kan inte användas.",
        "2 av fotona kan inte användas.",
      ],
    ])(
      "says once in %s how many of those picked the check refused, and sends the rest",
      async (tag, add, one, two) => {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
        try {
          setLocalCheck(async (uri) => (uri.includes("nude") ? "refuse" : "allow"));
          FakeXhr.answers = [
            { status: 201, body: JSON.stringify({ ...photo(2), state: "pending" }) },
          ];
          fetchMock([answersLists(list(1, 6), list(2, 6)), answersUrls]);
          picks("a", "nude");
          await show(<PhotosScreen />);
          await press(await screen.findByRole("button", { name: add }));
          expect(await screen.findByText(one)).toBeTruthy();
          expect(FakeXhr.sent).toHaveLength(1);
          await waitFor(() => expect(tileIn(2)).toBeTruthy());

          FakeXhr.sent.length = 0;
          fetchMock([answersList(list(1, 6)), answersUrls]);
          picks("nude-1", "nude-2", "b");
          await show(<PhotosScreen />);
          await press(await screen.findByRole("button", { name: add }));
          expect(await screen.findByText(two)).toBeTruthy();
          expect(FakeXhr.sent).toHaveLength(1);
        } finally {
          (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
        }
      },
    );
  });

  describe("a picture that is among the photos already (the maintainer, 01/01/2027)", () => {
    /** A pick of these pictures, the first two of which photos 1 and 2 came from. */
    const picks = (...names: string[]) => {
      const uri = (name: string) => `file:///cache/ImagePicker/${name}.jpg`;
      for (const name of names) files.set(uri(name), name);
      launch.mockResolvedValueOnce({
        canceled: false,
        assets: names.map((name) => ({ uri: uri(name), width: 1200, height: 900 })),
      });
    };
    beforeEach(async () => {
      files.clear();
      installFingerprints();
      await rememberSource(photo(1).id, fingerprintOf("a"));
      await rememberSource(photo(2).id, fingerprintOf("b"));
    });
    afterEach(() => {
      removeFingerprints();
      store.delete("kuutti.preference.photoSources");
    });

    it.each([
      [
        "en-US",
        "Add a photo",
        "OK",
        "You’ve already added this photo.",
        "You’ve already added 2 of these photos.",
      ],
      [
        "fi-FI",
        "Lisää kuva",
        "OK",
        "Olet jo lisännyt tämän kuvan.",
        "Olet jo lisännyt näistä kuvista 2.",
      ],
      [
        "sv-FI",
        "Lägg till ett foto",
        "OK",
        "Du har redan lagt till det här fotot.",
        "Du har redan lagt till 2 av de här fotona.",
      ],
    ])("is said in %s at once, and sent nowhere", async (tag, add, dismiss, one, two) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        fetchMock([answersList(list(2, 6)), answersUrls]);
        await show(<PhotosScreen />);
        picks("b");
        await press(await screen.findByRole("button", { name: add }));
        expect(screen.getByText(one).props.accessibilityLiveRegion).toBe("assertive");
        picks("a", "b");
        await press(screen.getByRole("button", { name: add }));
        expect(screen.getByText(two)).toBeTruthy();
        expect(screen.queryByText(one)).toBeNull();
        expect(FakeXhr.sent).toEqual([]);
        await press(screen.getByRole("button", { name: dismiss }));
        expect(screen.queryByText(two)).toBeNull();
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });

    it("is no reason to go on without the photos in onboarding (#922)", async () => {
      fetchMock([answersList(approvedList(1)), answersUrls]);
      await show(
        <PhotosScreen step={{ reading: false, onContinue: jest.fn(), onWithout: jest.fn() }} />,
      );
      picks("a");
      await press(await screen.findByRole("button", { name: "Add a photo" }));
      expect(screen.getByText("You’ve already added this photo.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Continue without this" })).toBeNull();
      expect(
        screen.getByRole("button", { name: "Continue" }).props.accessibilityState?.disabled,
      ).toBe(true);
    });
  });

  it("shows the API's refusal in its own words and lets the person dismiss it", async () => {
    fetchMock([answersList(list(1)), answersUrls]);
    launch.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: "file:///a.jpg", width: 3000, height: 2000 }],
    });
    FakeXhr.answers = [
      {
        status: 409,
        body: JSON.stringify({ error: { code: "photo_limit", message: "x", requestId: "r" } }),
      },
    ];
    await show(<PhotosScreen />);
    await press(await screen.findByRole("button", { name: "Add a photo" }));
    expect(await screen.findByText(/maximum number of photos/)).toBeTruthy();
    await press(screen.getByRole("button", { name: "OK" }));
    expect(screen.queryByText(/maximum number of photos/)).toBeNull();
  });

  it("disables adding at max_photos", async () => {
    fetchMock([answersList(list(3)), answersUrls]);
    await show(<PhotosScreen />);
    const add = await screen.findByRole("button", { name: "Add a photo" });
    expect(add.props.accessibilityState?.disabled).toBe(true);
  });

  describe("at a large text size (#581)", () => {
    afterEach(() => jest.restoreAllMocks());

    it.each([
      ["the default size", 1, "w-[48%]"],
      ["just under the line", 1.29, "w-[48%]"],
      ["the line", 1.3, "w-full"],
      ["the largest", 2, "w-full"],
    ])(
      "sets its tiles at %s, so that a caption's word never breaks",
      async (_size, fontScale, width) => {
        jest
          .spyOn(Dimensions, "get")
          .mockReturnValue({ width: 393, height: 852, scale: 3, fontScale });
        fetchMock([answersList(approvedList(3)), answersUrls]);
        await show(<PhotosScreen />);
        await screen.findByRole("button", { name: "Caption of photo 1" });
        expect(screen.getByTestId("photo-tile-1").props.className).toBe(width);
      },
    );
  });

  describe("how many there are (#581)", () => {
    afterEach(() => jest.restoreAllMocks());

    it("draws the count at the limit alone, where Add a photo stops, directly above it", async () => {
      fetchMock([answersList(list(3)), answersUrls]);
      await show(<PhotosScreen />);
      const count = await screen.findByText("3 photos, at most 3");
      // Said as it changes, by the same word, so no live region says it a second time.
      expect(count.props.accessibilityLiveRegion).toBeUndefined();
      const lines = drawn();
      expect(lines.indexOf("3 photos, at most 3")).toBe(lines.indexOf("Add a photo") - 1);
    });

    it.each([
      ["none", 0],
      ["some", 2],
    ])(
      "draws no count below the limit, with %s: the grid shows it, and Add a photo goes on",
      async (_what, photos) => {
        fetchMock([answersList(list(photos)), answersUrls]);
        await show(<PhotosScreen />);
        const add = await screen.findByRole("button", { name: "Add a photo" });
        await waitFor(() => expect(add.props.accessibilityState?.disabled).toBe(false));
        expect(screen.queryByText(/at most/, { includeHiddenElements: true })).toBeNull();
      },
    );

    it("says nothing on arrival, at the limit or below it", async () => {
      const said = queued();
      fetchMock([answersList(list(2)), answersUrls]);
      await show(<PhotosScreen />);
      await screen.findByText("In review");
      fetchMock([answersList(list(3)), answersUrls]);
      await show(<PhotosScreen />);
      await screen.findByText("3 photos, at most 3");
      expect(said).not.toHaveBeenCalled();
    });

    const adding = (before: number, after: number) => {
      fetchMock([answersLists(list(before), list(after)), answersUrls]);
      launch.mockResolvedValueOnce({
        canceled: false,
        assets: [{ uri: "file:///a.heic", width: 4032, height: 3024 }],
      });
      FakeXhr.answers = [{ status: 201, body: JSON.stringify(photo(after)) }];
    };

    it("says it aloud once as a photo lands, queued on iOS, the one word that it did, and draws nothing", async () => {
      jest.replaceProperty(Platform, "OS", "ios");
      const said = queued();
      adding(1, 2);
      await show(<PhotosScreen />);
      await press(await screen.findByRole("button", { name: "Add a photo" }));
      await waitFor(() => expect(tile(2)).toBeTruthy());
      expect(said.mock.calls).toEqual([["2 photos, at most 3", { queue: true }]]);
      expect(screen.queryByText("2 photos, at most 3")).toBeNull();
    });

    it("tells TalkBack too, with no line for a live region to read", async () => {
      jest.replaceProperty(Platform, "OS", "android");
      const said = plain();
      adding(1, 2);
      await show(<PhotosScreen />);
      await press(await screen.findByRole("button", { name: "Add a photo" }));
      await waitFor(() => expect(tile(2)).toBeTruthy());
      expect(said.mock.calls).toEqual([["2 photos, at most 3"]]);
    });

    it("says it, and draws it, as the last photo the limit allows lands", async () => {
      const said = queued();
      adding(2, 3);
      await show(<PhotosScreen />);
      await press(await screen.findByRole("button", { name: "Add a photo" }));
      expect(await screen.findByText("3 photos, at most 3")).toBeTruthy();
      expect(said.mock.calls).toEqual([["3 photos, at most 3", { queue: true }]]);
    });

    it("says it as a photo goes too, and takes the line away with the limit", async () => {
      const said = queued();
      fetchMock([
        answersLists(list(3), list(2)),
        answersUrls,
        (req) => (req.method === "DELETE" ? new Response(null, { status: 204 }) : null),
      ]);
      await show(<PhotosScreen />);
      await screen.findByText("3 photos, at most 3");
      const [first] = screen.getAllByRole("button", { name: "Remove" });
      await press(first as ReturnType<typeof screen.getByRole>);
      await press(screen.getByRole("button", { name: "Remove photo" }));
      await waitFor(() =>
        expect(screen.getAllByRole("button", { name: /^Open photo/ })).toHaveLength(2),
      );
      expect(said.mock.calls).toEqual([["2 photos, at most 3", { queue: true }]]);
      expect(screen.queryByText(/at most/)).toBeNull();
    });

    it("says nothing where the count stands: a picker cancelled, a photo refused, a move", async () => {
      const said = queued();
      const orders: string[][] = [];
      fetchMock([answersList(approvedList(2)), answersUrls, ordering(orders)]);
      launch.mockResolvedValueOnce({ canceled: true, assets: null });
      await show(<PhotosScreen />);
      await press(await screen.findByRole("button", { name: "Add a photo" }));
      await waitFor(() => expect(launch).toHaveBeenCalledTimes(1));
      launch.mockResolvedValueOnce({
        canceled: false,
        assets: [{ uri: "file:///nude.jpg", width: 3000, height: 2000 }],
      });
      setLocalCheck(async () => "refuse");
      await press(screen.getByRole("button", { name: "Add a photo" }));
      expect(await screen.findByText("This photo cannot be used.")).toBeTruthy();
      await action(tile(2), "moveEarlier");
      await waitFor(() => expect(orders).toHaveLength(1));
      expect(said).not.toHaveBeenCalled();
    });

    it.each([
      ["fi-FI", "2 kuvaa, enintään 3", "3 kuvaa, enintään 3"],
      ["sv-FI", "2 foton, högst 3", "3 foton, högst 3"],
    ])("says and draws it in %s", async (tag, heard, shown) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        const said = queued();
        adding(1, 2);
        await show(<PhotosScreen />);
        await press(
          await screen.findByRole("button", { name: /^(Lisää kuva|Lägg till ett foto)$/ }),
        );
        await waitFor(() => expect(said).toHaveBeenCalledWith(heard, { queue: true }));
        fetchMock([answersList(list(3)), answersUrls]);
        await show(<PhotosScreen />);
        expect(await screen.findByText(shown)).toBeTruthy();
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });
  });

  describe("what it no longer explains (#581)", () => {
    const EXPLAIN =
      "Hold a photo and drag it to change the order. A new photo is checked before anyone else sees it.";

    it("leads with the two things the screen cannot show, and no limit: that is the count's at six", async () => {
      fetchMock([answersList(list(2, 6)), answersUrls]);
      await show(<PhotosScreen />);
      expect(await screen.findByText(EXPLAIN)).toBeTruthy();
      expect(screen.queryByText(/Up to/)).toBeNull();
      expect(screen.queryByText(/main photo/)).toBeNull();
    });

    it.each([
      [
        "fi-FI",
        "Vaihda järjestystä pitämällä kuvaa painettuna ja vetämällä se uuteen paikkaan. Uusi kuva tarkistetaan, ennen kuin kukaan muu näkee sen.",
        "Tarkistuksessa",
      ],
      [
        "sv-FI",
        "Tryck länge på ett foto och dra det för att ändra ordningen. Nya foton granskas innan andra får se dem.",
        "Under granskning",
      ],
    ])("says it in %s, and the same words for both waits", async (tag, explain, inReview) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        fetchMock([
          answersList({
            photos: [
              { ...photo(1), state: "pending" },
              { ...photo(2), state: "queued", position: 1 },
            ],
            maxPhotos: 6,
            tips: [],
          }),
          answersUrls,
        ]);
        await show(<PhotosScreen />);
        expect(await screen.findByText(explain)).toBeTruthy();
        expect(screen.getAllByText(inReview)).toHaveLength(2);
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });

    it("says nothing for an empty list but its lead: no tile stands, and Add a photo says the rest", async () => {
      fetchMock([answersList(list(0)), answersUrls]);
      await show(<PhotosScreen />);
      await screen.findByText(EXPLAIN);
      expect(drawn()).toEqual(["Your photos", EXPLAIN, "Add a photo", "Done"]);
    });

    it("says nothing under a photo that is through: silence is the word for it", async () => {
      fetchMock([answersList(approvedList(2)), answersUrls]);
      await show(<PhotosScreen />);
      await screen.findByRole("button", { name: "Open photo 2" });
      // The way out of others' sight is an eye on the picture (the maintainer, 01/01/2027).
      expect(drawn()).toEqual(["Your photos", EXPLAIN, "Add a photo", "Done"]);
    });

    it("still draws the description under a photo that is through, when the setting asks", async () => {
      store.set(
        "kuutti.preference.photoDescriptions",
        JSON.stringify({ shown: true, objects: true }),
      );
      const description = {
        people: 1,
        setting: "outdoors",
        scene: [],
        objects: [],
        smile: false,
        glasses: false,
        sunglasses: false,
        facialHair: false,
      };
      fetchMock([
        answersList({
          photos: [
            { ...photo(1), state: "approved" },
            { ...photo(2), state: "approved", position: 1, description },
          ],
          maxPhotos: 3,
          tips: [],
        }),
        answersUrls,
      ]);
      await show(<PhotosScreen />);
      expect(
        await screen.findByText("Automatic description: One person, outdoors.", {
          includeHiddenElements: true,
        }),
      ).toBeTruthy();
    });

    it("shuts the caption dialog on its close control, choosing nothing", async () => {
      const { calls } = fetchMock([answersList(list(1)), answersUrls]);
      await show(<PhotosScreen />);
      await press(await screen.findByRole("button", { name: "Caption of photo 1" }));
      await press(await screen.findByRole("button", { name: "Close" }));
      expect(screen.queryByText("A caption for photo 1")).toBeNull();
      expect(calls.some((c) => c.method === "PUT")).toBe(false);
    });

    it("gives the caption dialog its title and its lines alone", async () => {
      fetchMock([answersList(list(1)), answersUrls]);
      await show(<PhotosScreen />);
      await press(await screen.findByRole("button", { name: "Caption of photo 1" }));
      expect(await screen.findByText("A caption for photo 1")).toBeTruthy();
      expect(screen.queryByText(/shown to others/)).toBeNull();
      expect(screen.getByLabelText("A caption for photo 1").props.accessibilityRole).toBe(
        "radiogroup",
      );
    });

    it.each([
      ["en-US", "Not accepted. Only you should appear in your profile photos."],
      ["fi-FI", "Ei hyväksytty. Valitse kuva, jossa olet yksin."],
      ["sv-FI", "Inte godkänt. Bara du får synas på profilbilden."],
    ])("refuses a photo of several people in the fewest words, in %s", async (tag, words) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        fetchMock([
          answersList({
            photos: [{ ...photo(1), state: "rejected", rejectionReason: "several_people" }],
            maxPhotos: 3,
            tips: [],
          }),
          answersUrls,
        ]);
        await show(<PhotosScreen />);
        expect(await screen.findByText(words)).toBeTruthy();
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });
  });

  it("a cancelled picker changes nothing", async () => {
    fetchMock([answersList(list(1)), answersUrls]);
    launch.mockResolvedValueOnce({ canceled: true, assets: null });
    await show(<PhotosScreen />);
    await press(await screen.findByRole("button", { name: "Add a photo" }));
    await waitFor(() => expect(launch).toHaveBeenCalled());
    expect(screen.getAllByRole("button", { name: /^Open photo/ })).toHaveLength(1);
    expect(FakeXhr.sent).toHaveLength(0);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Add a photo" }).props.accessibilityState?.disabled,
      ).toBe(false),
    );
  });

  it("says so when the photo library cannot be opened", async () => {
    fetchMock([answersList(list(1)), answersUrls]);
    launch.mockRejectedValueOnce(new Error("permission denied"));
    await show(<PhotosScreen />);
    await press(await screen.findByRole("button", { name: "Add a photo" }));
    expect(
      await screen.findByText(
        "Kumpa could not open your photos. Allow access in the phone's settings and try again.",
      ),
    ).toBeTruthy();
  });

  it("gives a refusal it has no words of its own for the generic line", async () => {
    fetchMock([answersList(list(1)), answersUrls]);
    launch.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: "file:///a.jpg", width: 3000, height: 2000 }],
    });
    FakeXhr.answers = [{ status: 502, body: "<html>Bad gateway</html>" }];
    await show(<PhotosScreen />);
    await press(await screen.findByRole("button", { name: "Add a photo" }));
    expect(await screen.findByText("That didn’t work. Try again.")).toBeTruthy();
  });

  it("holds the buttons and the moves while the picker is open, with no line: the picker covers the screen (#581)", async () => {
    const { calls } = fetchMock([answersList(approvedList(2)), answersUrls]);
    launch.mockReturnValueOnce(new Promise(() => undefined));
    await show(<PhotosScreen />);
    await press(await screen.findByRole("button", { name: "Add a photo" }));
    expect(screen.queryByText(/photo…$/)).toBeNull();
    expect(screen.queryByText(/^Uploading/)).toBeNull();
    const onThem = screen.getAllByRole("button", { name: /^(Remove|Hide photo \d)$/ });
    expect(onThem).toHaveLength(4);
    for (const each of onThem) expect(each.props.accessibilityState?.disabled).toBe(true);
    expect(
      screen.getByRole("button", { name: "Add a photo" }).props.accessibilityState?.disabled,
    ).toBe(true);
    await action(tile(2), "moveEarlier");
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    // Nor does a tile lift while the screen is busy.
    await fireEvent(tile(2), "longPress");
    expect(lifted(2)).toBe(false);
  });

  it("holds them too while the picture is checked and resized, and says nothing until the upload (#581)", async () => {
    fetchMock([answersLists(list(1), list(2)), answersUrls]);
    launch.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: "file:///a.heic", width: 4032, height: 3024 }],
    });
    let allow: (verdict: "allow") => void = () => undefined;
    setLocalCheck(
      () =>
        new Promise((resolve) => {
          allow = resolve;
        }),
    );
    FakeXhr.answers = [{ status: 201, body: JSON.stringify(photo(2)) }];
    await show(<PhotosScreen />);
    await press(await screen.findByRole("button", { name: "Add a photo" }));
    expect(
      screen.getByRole("button", { name: "Add a photo" }).props.accessibilityState?.disabled,
    ).toBe(true);
    expect(screen.queryByText(/…/)).toBeNull();
    expect(FakeXhr.sent).toHaveLength(0);
    await act(async () => {
      allow("allow");
      await settle();
    });
    await waitFor(() => expect(tile(2)).toBeTruthy());
    expect(
      screen.getByRole("button", { name: "Add a photo" }).props.accessibilityState?.disabled,
    ).toBe(false);
  });

  it("says how far an upload is in words, a card of its own that goes when it is done", async () => {
    fetchMock([answersLists(list(1), list(2)), answersUrls]);
    launch.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: "file:///a.heic", width: 4032, height: 3024 }],
    });
    let land: () => void = () => undefined;
    class WaitingXhr extends FakeXhr {
      override send(): void {
        // Stays open: the progress is what this test looks at, and the answer is its own to give.
        land = () => {
          this.status = 201;
          this.responseText = JSON.stringify(photo(2));
          this.onload?.();
        };
        setTimeout(() => {
          this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 });
        }, 0);
      }
    }
    (globalThis as { XMLHttpRequest: unknown }).XMLHttpRequest = WaitingXhr;
    await show(<PhotosScreen />);
    await press(await screen.findByRole("button", { name: "Add a photo" }));
    const line = await screen.findByText("Uploading… 25 %");
    expect(line.props.accessibilityLiveRegion).toBe("polite");
    await act(async () => {
      land();
      await settle();
    });
    await waitFor(() => expect(tile(2)).toBeTruthy());
    expect(screen.queryByText(/^Uploading/)).toBeNull();
  });

  const refusingThumbs = (code: string, status: number) => (req: Request) =>
    /\/thumb$/.test(new URL(req.url).pathname)
      ? json({ error: { code, message: "x", requestId: "r" } }, status)
      : null;

  it("tells the person when the day's budget hides the thumbs", async () => {
    fetchMock([answersList(list(1)), refusingThumbs("photo_budget_exceeded", 429)]);
    await show(<PhotosScreen />);
    expect(
      await screen.findByText(
        "You’ve reached today’s limit for viewing photos. You can see photos again after midnight.",
      ),
    ).toBeTruthy();
  });

  it("stays quiet about a thumb refused for another reason", async () => {
    const { calls } = fetchMock([answersList(list(1)), refusingThumbs("not_found", 404)]);
    await show(<PhotosScreen />);
    expect(await screen.findByRole("button", { name: "Open photo 1" })).toBeTruthy();
    await waitFor(() => expect(calls.some((c) => /\/thumb$/.test(c.url))).toBe(true));
    await act(settle);
    expect(screen.queryByRole("button", { name: "OK" })).toBeNull();
  });

  it("removes nothing when the person keeps the photo or closes the question", async () => {
    const { calls } = fetchMock([answersList(list(1)), answersUrls]);
    await show(<PhotosScreen />);
    await press(await screen.findByRole("button", { name: "Remove" }));
    await press(screen.getByRole("button", { name: "Keep it" }));
    expect(screen.queryByText("Remove this photo?")).toBeNull();
    await press(screen.getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Remove this photo?")).toBeTruthy();
    await press(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByText("Remove this photo?")).toBeNull();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    expect(tile(1)).toBeTruthy();
  });

  it("gives a photo a caption from the list (#296): the dialog's lines, the choice sent and shown, No caption clears it", async () => {
    const sent: unknown[] = [];
    fetchMock([
      answersList(list(2)),
      answersUrls,
      (req) =>
        req.method === "PUT" && /\/caption$/.test(new URL(req.url).pathname)
          ? req.json().then((body: { caption: string | null }) => {
              sent.push(body.caption);
              const id = new URL(req.url).pathname.split("/")[2];
              return json({ ...photo(1), id, caption: body.caption });
            })
          : null,
    ]);
    await show(<PhotosScreen />);
    expect(await screen.findAllByRole("button", { name: /^Caption of photo/ })).toHaveLength(2);
    const button = () => screen.getByRole("button", { name: "Caption of photo 1" });
    expect(button().props.accessibilityValue).toEqual({ text: "No caption" });

    await press(button());
    expect(await screen.findByText("A caption for photo 1")).toBeTruthy();
    // Every line of the list and none, each a radio; none chosen yet but "No caption"; every control labelled.
    expect(screen.getAllByRole("radio")).toHaveLength(17);
    expect(
      screen.getByRole("radio", { name: "✓ No caption" }).props.accessibilityState,
    ).toMatchObject({ checked: true });
    const found = pressables(screen.toJSON() as HostNode);
    expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);

    await press(screen.getByRole("radio", { name: "An old favourite" }));
    await waitFor(() => expect(sent).toEqual(["old_favourite"]));
    expect(screen.queryByText("A caption for photo 1")).toBeNull();
    await waitFor(() =>
      expect(button().props.accessibilityValue).toEqual({ text: "An old favourite" }),
    );
    // The photo's own label says the line; the second photo keeps none.
    expect(screen.getByLabelText("Photo 1 / 2. An old favourite")).toBeTruthy();
    expect(screen.getByLabelText("Photo 2 / 2")).toBeTruthy();
    // On the picture stands the pencil, with a tick; no words.
    expect(screen.queryByText("An old favourite")).toBeNull();

    // Opened again, the chosen line is marked; No caption takes it off.
    await press(button());
    expect(await screen.findByRole("radio", { name: "✓ An old favourite" })).toBeTruthy();
    await press(screen.getByRole("radio", { name: "No caption" }));
    await waitFor(() => expect(sent).toEqual(["old_favourite", null]));
    await waitFor(() => expect(button().props.accessibilityValue).toEqual({ text: "No caption" }));
    expect(screen.getByLabelText("Photo 1 / 2")).toBeTruthy();
  });

  it("opens the photo full size with its caption, and says so when a caption could not be saved", async () => {
    fetchMock([
      answersList({ photos: [{ ...photo(1), caption: "travelling" }], maxPhotos: 3, tips: [] }),
      answersUrls,
      (req) =>
        req.method === "PUT" && /\/caption$/.test(new URL(req.url).pathname)
          ? json({ error: { code: "not_found", message: "x", requestId: "r" } }, 404)
          : null,
    ]);
    await show(<PhotosScreen />);
    expect(await screen.findByLabelText("Photo 1 / 1. Travelling")).toBeTruthy();
    await press(screen.getByRole("button", { name: "Open photo 1" }));
    expect(router.push).toHaveBeenCalledWith({
      pathname: "/photos/[id]",
      params: expect.objectContaining({ id: photo(1).id, caption: "travelling" }),
    });

    await press(screen.getByRole("button", { name: "Caption of photo 1" }));
    await press(await screen.findByRole("radio", { name: "No caption" }));
    expect(await screen.findByText("That didn’t work. Try again.")).toBeTruthy();
    // The photo keeps the line it had.
    expect(
      screen.getByRole("button", { name: "Caption of photo 1" }).props.accessibilityValue,
    ).toEqual({ text: "Travelling" });
    expect(screen.getByLabelText("Photo 1 / 1. Travelling")).toBeTruthy();
  });

  it("says what state each photo is in, a rejection without a reason as not accepted", async () => {
    fetchMock([
      answersList({
        photos: [
          { ...photo(1), state: "queued" },
          { ...photo(2), state: "rejected", rejectionReason: null },
        ],
        maxPhotos: 3,
        tips: [],
      }),
      answersUrls,
    ]);
    await show(<PhotosScreen />);
    expect(await screen.findByText("In review")).toBeTruthy();
    expect(screen.getByText("Not accepted")).toBeTruthy();
  });

  it("the actions move a photo a step towards the front or the back; a name it does not know changes nothing", async () => {
    const orders: string[][] = [];
    fetchMock([answersList(approvedList(3)), answersUrls, ordering(orders)]);
    await show(<PhotosScreen />);
    await screen.findByText("3 photos, at most 3");
    await action(tile(3), "moveEarlier");
    await waitFor(() => expect(orders).toHaveLength(1));
    // Photo 1 is still the first tile; its move later swaps it with photo 3.
    await action(tile(1), "moveLater");
    await waitFor(() => expect(orders).toHaveLength(2));
    await action(tile(1), "makeMain");
    expect(orders).toEqual([
      [photo(1).id, photo(3).id, photo(2).id],
      [photo(3).id, photo(1).id, photo(2).id],
    ]);
  });

  // The maintainer, 28/12/2026: "a person can hide approved photos, if they are
  // unsure, this leaving at least 2 visible".
  describe("hiding a photo", () => {
    const hidden = (n: number, ...away: number[]) => ({
      ...approvedList(n),
      photos: approvedList(n).photos.map((each, index) => ({
        ...each,
        hidden: away.includes(index + 1),
      })),
    });
    /** The API's answer to a press, by the photo and what is asked. */
    const hiding = (answer: (id: string, hide: boolean) => Response) => (req: Request) => {
      const [, id] = /^\/photos\/([^/]+)\/hidden$/.exec(new URL(req.url).pathname) ?? [];
      return id && req.method === "PUT"
        ? req.json().then((body: { hidden: boolean }) => answer(id, body.hidden))
        : null;
    };
    const button = (name: string) => screen.getByRole("button", { name });
    const KEEPS = "Two photos need to stay visible. Add another before you hide this one.";

    it.each([
      ["en-US", "Hide photo 2", "Show photo 2, now hidden"],
      ["fi-FI", "Piilota kuva 2", "Näytä kuva 2, nyt piilotettu"],
      ["sv-FI", "Dölj foto 2", "Visa foto 2, nu dolt"],
    ])(
      "takes an approved photo out of others' sight and brings it back with the eye on it, said in %s and written nowhere (the maintainer, 01/01/2027)",
      async (tag, hide, showIt) => {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
        const asked: [string, boolean][] = [];
        fetchMock([
          answersList(hidden(3)),
          answersUrls,
          hiding((id, hide) => {
            asked.push([id, hide]);
            return json(hidden(3, ...(hide ? [2] : [])));
          }),
        ]);
        try {
          await show(<PhotosScreen />);
          const words = drawn();
          await press(button(hide));
          expect(asked).toEqual([[photo(2).id, true]]);
          // It keeps its place, dimmed, and the others are as they were.
          expect(within(slot(2)).getByTestId("photo-hidden-2")).toBeTruthy();
          expect(screen.queryByTestId("photo-hidden-1")).toBeNull();
          expect(screen.queryByRole("button", { name: hide })).toBeNull();
          expect(button(showIt).props.accessibilityState?.disabled).toBe(false);
          // Never as a value, which Android would go on saying once the photo is shown again.
          expect(button(showIt).props.accessibilityValue?.text).toBeUndefined();
          expect(drawn()).toEqual(words);
          expect(pressables(screen.toJSON() as HostNode).flatMap((n) => a11yProblems(n))).toEqual(
            [],
          );
          await press(button(showIt));
          expect(asked).toEqual([
            [photo(2).id, true],
            [photo(2).id, false],
          ]);
          expect(screen.queryByTestId("photo-hidden-2")).toBeNull();
          expect(button(hide)).toBeTruthy();
        } finally {
          (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
        }
      },
    );

    it("offers it for the approved ones alone: the others nobody sees yet, or ever", async () => {
      fetchMock([
        answersList({
          photos: [
            photo(1),
            photo(2),
            { ...photo(3), state: "queued" },
            { ...photo(4), state: "rejected", rejectionReason: "no_person" },
          ],
          maxPhotos: 6,
          tips: [],
        }),
        answersUrls,
      ]);
      await show(<PhotosScreen />);
      expect(
        screen
          .getAllByRole("button", { name: /^(Hide|Show) photo/ })
          .map((each) => each.props.accessibilityLabel),
      ).toEqual(["Hide photo 1"]);
    });

    it.each([
      ["en-US", "Hide photo 2", KEEPS],
      [
        "fi-FI",
        "Piilota kuva 2",
        "Vähintään kahden kuvan on oltava näkyvissä. Lisää uusi kuva ennen kuin piilotat tämän.",
      ],
      [
        "sv-FI",
        "Dölj foto 2",
        "Minst två foton måste synas. Lägg till ett nytt innan du döljer det här.",
      ],
    ])("says in %s, under the photo asked about, that two stay", async (tag, name, words) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        fetchMock([
          answersList(hidden(2)),
          answersUrls,
          hiding(() =>
            json({ error: { code: "photo_not_hideable", message: "x", requestId: "r" } }, 409),
          ),
        ]);
        await show(<PhotosScreen />);
        await press(button(name));
        // Under that photo and nowhere else: no card at the top, nothing to dismiss.
        expect(screen.getAllByText(words)).toHaveLength(1);
        expect(within(slot(2)).getByText(words)).toBeTruthy();
        expect(screen.queryByTestId("photo-hidden-2")).toBeNull();
        expect(button(name).props.accessibilityState?.disabled).toBe(false);
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });

    it("says another failure at the top, as any other", async () => {
      fetchMock([
        answersList(hidden(3)),
        answersUrls,
        hiding(() =>
          json({ error: { code: "internal_error", message: "x", requestId: "r" } }, 500),
        ),
      ]);
      await show(<PhotosScreen />);
      await press(button("Hide photo 2"));
      expect(screen.getByText("That didn’t work. Try again.")).toBeTruthy();
      expect(within(slot(2)).queryByText("That didn’t work. Try again.")).toBeNull();
      expect(screen.queryByText(KEEPS)).toBeNull();
    });

    it("does not count towards the two of onboarding's step", async () => {
      const step = { reading: false, onContinue: jest.fn(), onWithout: jest.fn() };
      fetchMock([answersList(hidden(3, 1)), answersUrls]);
      await show(<PhotosScreen step={step} />);
      expect(button("Continue").props.accessibilityState?.disabled).toBe(false);
      fetchMock([answersList(hidden(3, 1, 2)), answersUrls]);
      await show(<PhotosScreen step={step} />);
      expect(button("Continue").props.accessibilityState?.disabled).toBe(true);
    });

    it("reads a tip about the first photo for the first one others see", async () => {
      fetchMock([answersList({ ...hidden(3, 1), tips: ["fish"] }), answersUrls]);
      await show(<PhotosScreen />);
      expect(screen.getByText(/A fish in the first photo is a classic/)).toBeTruthy();
      expect(JSON.parse(store.get("kuutti.preference.photoTipsSeen") ?? "null")).toMatchObject({
        firstId: photo(2).id,
      });
    });
  });

  it("shows one tip at a time by the photos; a dismissed one gives way to the next and is not said again (#287, #297)", async () => {
    const withTips = { ...approvedList(2), tips: ["sunglasses", "few_photos"] };
    fetchMock([answersList(withTips), answersUrls]);
    await show(<PhotosScreen />);
    expect(await screen.findByText("A tip for your photos")).toBeTruthy();
    expect(screen.getByText(/without sunglasses/)).toBeTruthy();
    expect(screen.queryByText(/fuller picture/)).toBeNull();
    expect(screen.queryAllByText(/^profile\.tip\./)).toEqual([]);
    const found = pressables(screen.toJSON() as HostNode);
    expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
    await press(screen.getByRole("button", { name: "Got it" }));
    expect(screen.queryByText(/without sunglasses/)).toBeNull();
    expect(screen.getByText(/fuller picture/)).toBeTruthy();
    // The photos opened again: the dismissal is remembered on the device.
    fetchMock([answersList(withTips), answersUrls]);
    await show(<PhotosScreen />);
    expect(await screen.findByText(/fuller picture/)).toBeTruthy();
    expect(screen.queryByText(/without sunglasses/)).toBeNull();
    await press(screen.getByRole("button", { name: "Got it" }));
    expect(screen.queryByText("A tip for your photos")).toBeNull();
  });

  it("names the fish of the fish tip when the API is sure of it (#253)", async () => {
    fetchMock([
      answersList({ ...approvedList(1), tips: ["fish"], fishSpecies: "pike" }),
      answersUrls,
    ]);
    await show(<PhotosScreen />);
    expect(await screen.findByText(/Is that a pike\?/)).toBeTruthy();
  });

  it("says the plain fish tip when the API names no fish, and nothing with no tip", async () => {
    fetchMock([answersList({ ...approvedList(1), tips: ["fish"] }), answersUrls]);
    await show(<PhotosScreen />);
    expect(await screen.findByText(/A fish in the first photo is a classic/)).toBeTruthy();
    expect(screen.queryByText(/Is that/)).toBeNull();
    fetchMock([answersList(approvedList(1)), answersUrls]);
    await show(<PhotosScreen />);
    expect(await screen.findByRole("button", { name: "Open photo 1" })).toBeTruthy();
    expect(screen.queryByText("A tip for your photos")).toBeNull();
  });

  it("leaves out a tip this build does not know, and loads the rest", async () => {
    // A newer API names a tip kind this app has no words for yet.
    // mirror_selfie: a kind no earlier test dismisses for the app's run.
    fetchMock([
      answersList({ ...approvedList(1), tips: ["a_kind_from_a_later_api", "mirror_selfie"] }),
      answersUrls,
    ]);
    await show(<PhotosScreen />);
    expect(await screen.findByText("Try a photo that is not a mirror selfie.")).toBeTruthy();
  });

  describe("dragging a tile (#179)", () => {
    /** A motion-off phone: the lift, the slides and the settling take no time, so a drop saves at once. */
    let motion: jest.SpyInstance;
    let ownAnswer: ReturnType<jest.SpyInstance["getMockImplementation"]>;
    beforeEach(() => {
      motion = jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled");
      ownAnswer = motion.getMockImplementation();
      motion.mockResolvedValue(true);
    });
    // The question is jest-expo's own mock, so its answer is handed back: a
    // restored spy on a mock answers nothing, and every screen that asks after
    // this block, the Organic Pop try's below, failed on it.
    afterEach(() => motion.mockImplementation(ownAnswer));

    const grid = () => {
      const orders: string[][] = [];
      const { calls } = fetchMock([answersList(approvedList(3)), answersUrls, ordering(orders)]);
      return { orders, calls };
    };
    const shown = async () => {
      await show(<PhotosScreen />);
      await screen.findByText("3 photos, at most 3");
    };
    /** The whole page tree, for what is not a button: the scroll view. */
    const scrollEnabled = (): unknown => {
      const find = (node: HostNode | string): HostNode | null => {
        if (typeof node === "string") return null;
        if (node.type === "RCTScrollView") return node;
        for (const child of node.children ?? []) {
          const found = find(child);
          if (found) return found;
        }
        return null;
      };
      return find(screen.toJSON() as HostNode)?.props.scrollEnabled;
    };

    it("a tile dragged to the first slot stands first, and the order is saved once, on drop", async () => {
      const { orders } = grid();
      await shown();
      await layOut(1, 2, 3);
      expect(lifted(3)).toBe(false);
      expect(scrollEnabled()).toBe(true);
      await fireEvent(tile(3), "longPress");
      expect(lifted(3)).toBe(true);
      expect(lifted(1)).toBe(false);
      expect(scrollEnabled()).toBe(false);
      // The slot holds the touch from the first move on, and blocks the scroll view's.
      expect(await fireEvent(slot(3), "responderGrant", touch(50, 400))).toBe(true);
      // Up a row: the tile's centre is over the first slot.
      await fireEvent(slot(3), "responderMove", touch(50, 340));
      await fireEvent(slot(3), "responderMove", touch(50, 288));
      await fireEvent(slot(3), "responderRelease", touch(50, 288));
      await act(settle);
      expect(orders).toEqual([[photo(3).id, photo(1).id, photo(2).id]]);
      expect(lifted(3)).toBe(false);
      expect(scrollEnabled()).toBe(true);
    });

    it("keeps the last tile crossed when the finger rests in a gap, and saves that", async () => {
      const { orders } = grid();
      await shown();
      await layOut(1, 2, 3);
      await fireEvent(tile(1), "longPress");
      await fireEvent(slot(1), "responderGrant", touch(50, 50));
      await fireEvent(slot(1), "responderMove", touch(60, 50)); // still over its own slot
      await fireEvent(slot(1), "responderMove", touch(162, 50)); // over the second
      await fireEvent(slot(1), "responderMove", touch(105, 50)); // the gap between the two
      await fireEvent(slot(1), "responderRelease", touch(105, 50));
      await act(settle);
      expect(orders).toEqual([[photo(2).id, photo(1).id, photo(3).id]]);
    });

    it("a drop on the tile's own slot saves nothing", async () => {
      const { orders } = grid();
      await shown();
      await layOut(1, 2, 3);
      await fireEvent(tile(2), "longPress");
      await fireEvent(slot(2), "responderGrant", touch(160, 50));
      await fireEvent(slot(2), "responderMove", touch(170, 60));
      await fireEvent(slot(2), "responderRelease", touch(170, 60));
      await act(settle);
      expect(orders).toEqual([]);
      expect(lifted(2)).toBe(false);
    });

    it("a drag the system cuts short saves nothing and puts the tile down", async () => {
      const { orders } = grid();
      await shown();
      await layOut(1, 2, 3);
      await fireEvent(tile(1), "longPress");
      await fireEvent(slot(1), "responderGrant", touch(50, 50));
      await fireEvent(slot(1), "responderMove", touch(162, 50));
      await fireEvent(slot(1), "responderTerminate", touch(162, 50));
      expect(lifted(1)).toBe(false);
      expect(scrollEnabled()).toBe(true);
      await act(settle);
      expect(orders).toEqual([]);
    });

    it("a long press without a move puts the tile down again", async () => {
      grid();
      await shown();
      await layOut(1, 2, 3);
      await fireEvent(tile(1), "longPress");
      expect(lifted(1)).toBe(true);
      await act(async () => {
        await fireEvent(tile(1), "pressOut");
        await settle();
      });
      expect(lifted(1)).toBe(false);
      expect(scrollEnabled()).toBe(true);
    });

    it("a touch that was never a long press moves nothing", async () => {
      const { orders } = grid();
      await shown();
      await layOut(1, 2, 3);
      expect(await fireEvent(slot(1), "responderGrant", touch(50, 50))).toBe(false);
      await fireEvent(slot(1), "responderMove", touch(162, 50));
      await fireEvent(slot(1), "responderRelease", touch(162, 50));
      await act(settle);
      expect(orders).toEqual([]);
    });

    it("only the lifted tile's slot takes the touch, and a second long press meanwhile is ignored", async () => {
      const { orders } = grid();
      await shown();
      await layOut(1, 2, 3);
      await fireEvent(tile(1), "longPress");
      await fireEvent(tile(2), "longPress");
      expect(lifted(2)).toBe(false);
      // Nor does another view's request for the touch take it from the lifted one.
      expect(slot(1).props.onResponderTerminationRequest()).toBe(false);
      expect(await fireEvent(slot(2), "responderGrant", touch(160, 50))).toBe(false);
      await fireEvent(slot(2), "responderMove", touch(50, 50));
      await fireEvent(slot(2), "responderRelease", touch(50, 50));
      await act(settle);
      expect(orders).toEqual([]);
      expect(lifted(1)).toBe(true);
    });

    it("finds no slot before the grid is laid out, and a drop then saves nothing", async () => {
      const { orders } = grid();
      await shown();
      await fireEvent(tile(1), "longPress");
      await fireEvent(slot(1), "responderGrant", touch(50, 50));
      await fireEvent(slot(1), "responderMove", touch(162, 50));
      await fireEvent(slot(1), "responderRelease", touch(162, 50));
      await act(settle);
      expect(orders).toEqual([]);
      expect(lifted(1)).toBe(false);
    });

    it("slides past a tile that has not been laid out, and still saves the drop", async () => {
      const { orders } = grid();
      await shown();
      await layOut(1, 3);
      await fireEvent(tile(1), "longPress");
      await fireEvent(slot(1), "responderGrant", touch(50, 50));
      // Over the third slot: the second would step aside, but it has no place to go yet.
      await fireEvent(slot(1), "responderMove", touch(50, 162));
      await fireEvent(slot(1), "responderRelease", touch(50, 162));
      await act(settle);
      expect(orders).toEqual([[photo(2).id, photo(3).id, photo(1).id]]);
    });

    it("with motion on, the order is saved once the tile has settled into its slot", async () => {
      motion.mockResolvedValue(false);
      const { orders } = grid();
      await shown();
      await layOut(1, 2, 3);
      jest.useFakeTimers({ doNotFake: ["queueMicrotask"] });
      try {
        await fireEvent(tile(1), "longPress");
        await fireEvent(slot(1), "responderGrant", touch(50, 50));
        await fireEvent(slot(1), "responderMove", touch(162, 50));
        await fireEvent(slot(1), "responderRelease", touch(162, 50));
        expect(orders).toEqual([]); // settling takes 150 ms
        await act(async () => {
          jest.advanceTimersByTime(300);
        });
        expect(orders).toEqual([[photo(2).id, photo(1).id, photo(3).id]]);
      } finally {
        jest.useRealTimers();
      }
      await act(settle);
    });
  });
});

// The photo step as the wireframe draws it (27/12/2026): the photos as tiles in
// the ink's outline, what stands with a photo a tag on it, Add a photo a white
// button under them and Continue at the foot.
describe("how the photo step is drawn", () => {
  /** Whether any drawing under a node is one a screen reader would reach. */
  const spokenDrawings = (node: unknown, hidden = false): number => {
    if (Array.isArray(node))
      return node.reduce((sum, each) => sum + spokenDrawings(each, hidden), 0);
    if (!node || typeof node !== "object") return 0;
    const host = node as { type?: unknown; props?: Record<string, unknown>; children?: unknown };
    const props = host.props ?? {};
    const under =
      hidden ||
      props.accessibilityElementsHidden === true ||
      props.importantForAccessibility === "no-hide-descendants";
    return (host.type === "RNSVGSvgView" && !under ? 1 : 0) + spokenDrawings(host.children, under);
  };

  it("says the step's words in their order, every control labelled, and none of its drawings", async () => {
    fetchMock([answersList(list(2)), answersUrls]);
    await show(
      <PhotosScreen step={{ reading: false, onContinue: jest.fn(), onWithout: jest.fn() }} />,
    );
    expect(await screen.findByText("In review")).toBeTruthy();
    await waitFor(() =>
      expect(
        String(screen.getAllByRole("button", { name: /^Open photo/ })[0]?.props.className),
      ).toMatch(/\brounded-\[12px\]/),
    );
    expect(drawn()).toEqual([
      "Your photos",
      "Add 2 to 3 photos of you. Start with one that shows your face clearly.",
      "Hold a photo and drag it to change the order. A new photo is checked before anyone else sees it.",
      "In review",
      "Add a photo",
      "Continue",
    ]);
    expect(screen.getByRole("heading", { name: "Your photos" }).props["aria-level"]).toBe("1");
    expect(screen.getByRole("button", { name: "Add a photo" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();
    expect(spokenDrawings(screen.toJSON())).toBe(0);
    expect(pressables(screen.toJSON() as HostNode).flatMap((node) => a11yProblems(node))).toEqual(
      [],
    );
  });
});
