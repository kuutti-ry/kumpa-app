import type { SentLike, StarredPerson } from "@kuutti/schema";
import { act, fireEvent, screen, within } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import * as SecureStore from "expo-secure-store";
import { clearSession, saveSession } from "@/lib/session";
import { noProblems } from "@/test/a11y";
import { deferred } from "@/test/deferred";
import { FAILED_TO_LOAD } from "@/test/failed";
import { textsInOrder as said } from "@/test/layout";
import { renderWithTheme } from "@/test/render";
import { ChoicesButton } from "./ChoicesButton";
import { ChoicesScreen } from "./ChoicesScreen";

// Your choices on the phone (the maintainer, 01/01/2027), in two parts. Later
// (#575, ADR-064 §6, #681): the people as the API gives them and in its order, or
// in the person's own once Kumpa has given it one, with whoever came since at the
// top and marked; Kumpa's button by the part's name while two people or more are
// there; a row that opens the card and a button that takes the person off the
// list. Liked: the person's own likes in the API's order, a star's row marked, each
// opening the card to read. What the screen says while a part loads, fails or holds
// nobody, and the way into it from home, there only while either part shows
// somebody. A card of Later, and the way in where the queue ends, are
// QueueScreen.test.tsx's, a card of Liked LikedCardScreen.test.tsx's, and Kumpa
// itself KumpaScreen.test.tsx's.

const { __router: router, __focus: focus } = jest.requireMock("expo-router") as {
  __router: { push: jest.Mock; back: jest.Mock; replace: jest.Mock };
  __focus: () => void;
};

const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refusal = (code: string, status: number) =>
  json({ error: { code, message: "x", requestId: "r" } }, status);
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);

const HENNA: StarredPerson = {
  id: "7a1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a01",
  name: "Henna",
  age: 31,
  photo: { id: "0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a01", blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj" },
};
const KATJA: StarredPerson = {
  id: "7a1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a02",
  name: "Katja",
  age: 44,
  photo: null,
};
const MINNA: StarredPerson = {
  id: "7a1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a03",
  name: "Minna",
  age: 28,
  photo: null,
};
const ORDER = "kuutti.preference.laterOrder";
/** A like of the person's own, on a day and at that day's place, with a star or without. */
const like = (
  day: string,
  position: number,
  { name, age, photo }: StarredPerson,
  star = false,
): SentLike => ({ day, position, name, age, photo, star });

type Call = { method: string; path: string };

function api(answer: (call: Call) => Response | undefined) {
  const calls: Call[] = [];
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const call = { method: request.method, path: new URL(request.url).pathname };
    calls.push(call);
    const given = answer(call);
    if (given) return given;
    // Nobody in a part the test says nothing of.
    if (call.path === "/stars" || call.path === "/likes") return json({ items: [] });
    if (call.path.startsWith("/photos/")) {
      return json({
        url: "https://media.test/thumb.webp",
        variant: "thumb",
        expiresAt: "2030-01-01T00:15:00.000Z",
      });
    }
    return refusal("not_found", 404);
  }) as unknown as typeof fetch;
  return calls;
}

const list =
  (...items: StarredPerson[]) =>
  (call: Call) =>
    call.path === "/stars" ? json({ items }) : undefined;
const liked =
  (...items: SentLike[]) =>
  (call: Call) =>
    call.path === "/likes" ? json({ items }) : undefined;
const reads = (calls: Call[], path: string) => calls.filter((call) => call.path === path).length;

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
const show = async () => {
  await renderWithTheme(<ChoicesScreen />);
  await settle();
};
const press = async (name: string) => {
  await act(async () => {
    fireEvent.press(screen.getByRole("button", { name }));
  });
  await settle();
};

beforeEach(async () => {
  router.push.mockReset();
  router.back.mockReset();
  router.replace.mockReset();
  (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
  await clearSession();
  await saveSession({
    sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
    accessToken: token("access"),
    accessExpiresAt: "2030-01-01T00:15:00.000Z",
    refreshToken: `${token("family")}.${token("refresh")}`,
    refreshExpiresAt: "2030-04-01T00:00:00.000Z",
  });
});

describe("Later, the first part", () => {
  it("shows the people in the API's order, each named with their age, with no line above them (#581)", async () => {
    api(list(HENNA, KATJA));
    await show();

    for (const name of ["Your choices", "Later"]) {
      expect(screen.getByRole("heading", { name })).toBeTruthy();
    }
    expect(said()).toEqual(["Your choices", "Later", "Kumpa?", "Henna, 31", "Katja, 44"]);
    expect(
      screen
        .getAllByRole("button")
        .map((button) => button.props.accessibilityLabel as string)
        .filter((label) => /, \d+$/.test(label)),
    ).toEqual(["Henna, 31", "Katja, 44"]);
    noProblems();
  });

  it("asks a shown photo's thumb, and no photo for somebody with none shown", async () => {
    const calls = api(list(HENNA, KATJA));
    await show();

    expect(calls.filter((call) => call.path.startsWith("/photos/")).map((c) => c.path)).toEqual([
      `/photos/${HENNA.photo?.id}/thumb`,
    ]);
    expect(screen.getByRole("image", { name: "Photo: Henna" })).toBeTruthy();
    expect(screen.queryByRole("image", { name: "Photo: Katja" })).toBeNull();
  });

  it("shows no count of anybody", async () => {
    api(list(HENNA, KATJA));
    await show();
    expect(screen.queryByText(/\b2\b/)).toBeNull();
  });

  it("opens the card from a row", async () => {
    api(list(HENNA));
    await show();

    await press("Henna, 31");

    expect(router.push).toHaveBeenCalledWith(`/stars/${HENNA.id}`);
  });

  it("takes the person off the list from their row, and the row goes", async () => {
    const calls = api((call) =>
      call.method === "DELETE" ? new Response(null, { status: 204 }) : list(HENNA, KATJA)(call),
    );
    await show();

    await press("Take off the list: Henna");

    expect(calls).toContainEqual({ method: "DELETE", path: `/stars/${HENNA.id}` });
    expect(screen.queryByRole("button", { name: "Henna, 31" })).toBeNull();
    expect(screen.getByRole("button", { name: "Katja, 44" })).toBeTruthy();
  });

  it("takes the row off when another phone took the person off first", async () => {
    api((call) => (call.method === "DELETE" ? refusal("not_found", 404) : list(HENNA)(call)));
    await show();

    await press("Take off the list: Henna");

    expect(screen.queryByRole("button", { name: "Henna, 31" })).toBeNull();
    expect(screen.queryByText("That didn’t work. Try again.")).toBeNull();
  });

  it("says a person who was not taken off, and keeps the row", async () => {
    api((call) => (call.method === "DELETE" ? refusal("internal", 500) : list(HENNA)(call)));
    await show();

    await press("Take off the list: Henna");

    expect(screen.getByText("That didn’t work. Try again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Henna, 31" })).toBeTruthy();
  });

  it("reads again when the screen comes back in sight, as a card opened may have taken a star off", async () => {
    let items = [HENNA, KATJA];
    api((call) => (call.path === "/stars" ? json({ items }) : undefined));
    await show();
    items = [KATJA];

    await act(async () => {
      focus();
    });
    await settle();

    expect(screen.queryByRole("button", { name: "Henna, 31" })).toBeNull();
    expect(screen.getByRole("button", { name: "Katja, 44" })).toBeTruthy();
  });

  it("keeps what it shows when a later read fails", async () => {
    let failing = false;
    api((call) => {
      if (call.path !== "/stars") return undefined;
      return failing ? refusal("internal", 500) : json({ items: [HENNA] });
    });
    await show();
    failing = true;

    await act(async () => {
      focus();
    });
    await settle();

    expect(screen.getByRole("button", { name: "Henna, 31" })).toBeTruthy();
    expect(screen.queryByText(FAILED_TO_LOAD)).toBeNull();
  });
});

describe("Liked, the second part (the maintainer, 01/01/2027)", () => {
  const LIKES = [
    like("2026-12-30", 3, KATJA),
    like("2026-12-31", 7, HENNA, true),
    like("2027-01-01", 2, MINNA),
  ];

  // The API puts a star first and then the latest: an order that is neither shows that the phone sorts nothing.
  it("shows the likes in the order the API gives them, with no count and no word of what came of any", async () => {
    api(liked(...LIKES));
    await show();

    expect(screen.getByRole("heading", { name: "Liked" })).toBeTruthy();
    expect(said()).toEqual(["Your choices", "Liked", "Katja, 44", "Henna, 31", "Minna, 28"]);
    noProblems();
  });

  it.each([
    ["en-US", "Henna, 31, you sent a star", "Katja, 44"],
    ["fi-FI", "Henna, 31, lähetit tähdenlennon", "Katja, 44"],
    ["sv-FI", "Henna, 31, du skickade ett stjärnfall", "Katja, 44"],
  ])(
    "marks a star's row, at its end and in what is heard, and no other: %s",
    async (languageTag, starred, plain) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
      api(liked(...LIKES));
      await show();

      const end = (name: string) =>
        screen.getByRole("button", { name }).children.at(-1) as {
          props: { className?: string; accessibilityElementsHidden?: boolean };
        };
      expect(end(starred).props.className).toMatch(/\bbg-silver\b/);
      // For the eye alone: the row has said it.
      expect(end(starred).props.accessibilityElementsHidden).toBe(true);
      expect(end(plain).props.className).not.toMatch(/\bbg-silver\b/);
    },
  );

  it("asks a shown photo's thumb, and opens the card to read from a row, by the like's own day and place", async () => {
    const calls = api(liked(...LIKES));
    await show();
    expect(calls.map((call) => call.path)).toContain(`/photos/${HENNA.photo?.id}/thumb`);

    await press("Henna, 31, you sent a star");

    expect(router.push.mock.calls).toEqual([["/likes/2026-12-31/7"]]);
  });

  it("has nothing to take a like back with, nor Kumpa", async () => {
    api(liked(...LIKES));
    await show();
    expect(
      screen
        .getAllByRole("button")
        .map((button) => button.props.accessibilityLabel)
        .slice(2),
    ).toEqual(["Katja, 44", "Henna, 31, you sent a star", "Minna, 28"]);
  });

  it("drops a like that is gone once the screen is back in sight, with no word why", async () => {
    let items = LIKES;
    api((call) => (call.path === "/likes" ? json({ items }) : undefined));
    await show();
    items = LIKES.slice(1);

    await act(async () => {
      focus();
    });
    await settle();

    expect(said()).toEqual(["Your choices", "Liked", "Henna, 31", "Minna, 28"]);
  });
});

describe("the two parts together", () => {
  const BOTH = (call: Call) =>
    list(HENNA, KATJA)(call) ??
    liked(like("2027-01-01", 2, MINNA), like("2026-12-31", 1, HENNA))(call);

  it.each([
    ["en-US", "Your choices", "Later", "Liked"],
    ["fi-FI", "Valintasi", "Myöhemmin", "Tykätyt"],
    ["sv-FI", "Dina val", "Senare", "Gillade"],
  ])("stand Later first, each under its name: %s", async (languageTag, title, later, second) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
    api(BOTH);
    await show();
    expect(said()).toEqual([
      title,
      later,
      "Kumpa?",
      "Henna, 31",
      "Katja, 44",
      second,
      "Minna, 28",
      "Henna, 31",
    ]);
    noProblems();
  });

  it("has a line between two people of a part, and none over its first", async () => {
    api(BOTH);
    await show();
    const lined = screen
      .getAllByRole("button", { name: /, \d+$/ })
      .map((row) => /\bborder-t\b/.test(String(row.parent?.props.className)));
    expect(lined).toEqual([false, true, false, true]);
  });

  it.each([
    ["en-US", "Your choices", "Nobody here right now."],
    ["fi-FI", "Valintasi", "Täällä ei ole nyt ketään."],
    ["sv-FI", "Dina val", "Ingen här just nu."],
  ])(
    "say so once with nobody in either, and never that anybody went or how anybody comes: %s",
    async (languageTag, title, words) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
      api(() => undefined);
      await show();
      expect(said()).toEqual([title, words]);
    },
  );

  it("say they are loading, in a live region, until both are there", async () => {
    const likes = deferred<Response>();
    api(list(HENNA));
    const answering = globalThis.fetch;
    globalThis.fetch = jest.fn(async (input: Request) =>
      new URL(input.url).pathname === "/likes" ? likes.promise : answering(input),
    ) as unknown as typeof fetch;
    await show();
    expect(screen.getByText("Loading…").props.accessibilityLiveRegion).toBe("polite");
    // What is known already is there meanwhile.
    expect(screen.getByRole("button", { name: "Henna, 31" })).toBeTruthy();

    await act(async () => {
      likes.resolve(json({ items: [] }));
    });
    await settle();
    expect(screen.queryByText("Loading…")).toBeNull();
    expect(said()).toEqual(["Your choices", "Later", "Henna, 31"]);
  });

  it.each([
    ["Later", "/stars", "/likes", "Minna, 28", "Katja, 44"],
    ["Liked", "/likes", "/stars", "Katja, 44", "Minna, 28"],
  ])(
    "say that %s could not be read, and Try again reads that one alone",
    async (_what, broken, whole, there, missing) => {
      let failing = true;
      const calls = api((call) =>
        failing && call.path === broken ? refusal("internal", 500) : BOTH(call),
      );
      await show();
      expect(screen.getAllByText(FAILED_TO_LOAD)).toHaveLength(1);
      expect(screen.getByRole("button", { name: there })).toBeTruthy();
      expect(screen.queryByText("Nobody here right now.")).toBeNull();

      failing = false;
      await press("Try again");

      expect(screen.queryByText(FAILED_TO_LOAD)).toBeNull();
      expect(screen.getByRole("button", { name: missing })).toBeTruthy();
      expect([reads(calls, broken), reads(calls, whole)]).toEqual([2, 1]);
    },
  );

  it("say once that neither could be read, and Try again reads both", async () => {
    let failing = true;
    const calls = api((call) =>
      failing && ["/stars", "/likes"].includes(call.path) ? refusal("internal", 500) : BOTH(call),
    );
    await show();
    expect(screen.getAllByText(FAILED_TO_LOAD)).toHaveLength(1);

    failing = false;
    await press("Try again");

    expect(screen.getAllByRole("button", { name: /, \d+$/ })).toHaveLength(4);
    expect([reads(calls, "/stars"), reads(calls, "/likes")]).toEqual([2, 2]);
  });

  it("lead back home by the arrow, and to the profile by the person's own photo", async () => {
    api(list(HENNA));
    await show();
    await press("Back to home");
    expect(router.back).toHaveBeenCalled();
    await press("Your profile");
    expect(router.push.mock.calls).toEqual([["/profile"]]);
  });
});

describe("Kumpa on the list (ADR-064 §6)", () => {
  afterEach(() => store.delete(ORDER));
  const kumpa = () =>
    screen.queryByRole("button", { name: "Kumpa? Put your Later list in order, two at a time." });

  it("is offered on the line of the part's name while it shows two people or more, by its word, and opens Kumpa", async () => {
    api(list(HENNA, KATJA));
    await show();

    expect(within(kumpa() as never).getByText("Kumpa?")).toBeTruthy();
    expect(kumpa()?.parent).toBe(screen.getByRole("heading", { name: "Later" }).parent);
    await press("Kumpa? Put your Later list in order, two at a time.");
    expect(router.push).toHaveBeenCalledWith("/stars/kumpa");
    noProblems();
  });

  it("is not offered with one person on the list, or none, or while it does not know", async () => {
    api(list(HENNA));
    await show();
    expect(kumpa()).toBeNull();

    api(list());
    await show();
    expect(kumpa()).toBeNull();

    api((call) => (call.path === "/stars" ? refusal("internal", 500) : undefined));
    await show();
    expect(kumpa()).toBeNull();
  });

  it("shows the person's own order once Kumpa has given one, whoever came since at the top and marked", async () => {
    store.set(ORDER, JSON.stringify({ order: [KATJA.id, HENNA.id], placing: null }));
    api(list(MINNA, HENNA, KATJA));
    await show();

    expect(said()).toEqual([
      "Your choices",
      "Later",
      "Kumpa?",
      "Minna, 28",
      "Not compared yet",
      "Katja, 44",
      "Henna, 31",
    ]);
    expect(screen.getByRole("button", { name: "Minna, 28, not compared yet" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Katja, 44" })).toBeTruthy();
    noProblems();
  });

  it("reads the order again when the list comes back in sight from Kumpa", async () => {
    api(list(HENNA, KATJA));
    await show();
    expect(said()).toEqual(["Your choices", "Later", "Kumpa?", "Henna, 31", "Katja, 44"]);
    store.set(ORDER, JSON.stringify({ order: [KATJA.id, HENNA.id], placing: null }));

    await act(async () => {
      focus();
    });
    await settle();

    expect(said()).toEqual(["Your choices", "Later", "Kumpa?", "Katja, 44", "Henna, 31"]);
  });

  it("keeps the API's order for an order the phone holds that names nobody on the list", async () => {
    store.set(ORDER, JSON.stringify({ order: ["somebody else's star"], placing: null }));
    api(list(HENNA, KATJA));
    await show();
    expect(said()).toEqual(["Your choices", "Later", "Kumpa?", "Henna, 31", "Katja, 44"]);
  });

  it.each([
    [
      "fi-FI",
      "Myöhemmin",
      "Ei vielä verrattu",
      "Minna, 28, ei vielä verrattu",
      "Kumpa? Järjestä Myöhemmin-listasi kaksi kerrallaan.",
    ],
    [
      "sv-FI",
      "Senare",
      "Inte jämförd än",
      "Minna, 28, inte jämförd än",
      "Kumpa? Sortera din Senare-lista genom att jämföra två personer åt gången.",
    ],
  ])("marks and offers it in %s", async (languageTag, title, mark, label, offer) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
    store.set(ORDER, JSON.stringify({ order: [KATJA.id, HENNA.id], placing: null }));
    api(list(MINNA, HENNA, KATJA));
    await show();

    expect(said().slice(1, 5)).toEqual([title, "Kumpa?", "Minna, 28", mark]);
    expect(screen.getByRole("button", { name: label })).toBeTruthy();
    expect(screen.getByRole("button", { name: offer })).toBeTruthy();
  });
});

// Pressed, a row keeps its words' colour on a ground they are paired with: the
// ink's tint, never the accent, which is loud.
describe("a row pressed (#408)", () => {
  it("is tinted with the ink", async () => {
    api(list(HENNA));
    await show();
    const classes = String(screen.getByRole("button", { name: "Henna, 31" }).props.className).split(
      " ",
    );
    expect(classes).toContain("active:bg-foreground/10");
    expect(classes).not.toContain("active:bg-accent");
  });
});

describe("the way to Your choices", () => {
  const button = () => screen.queryByRole("button", { name: "Your choices" });
  const showButton = async (replace?: boolean) => {
    await renderWithTheme(<ChoicesButton replace={replace} />);
    await settle();
  };
  const down = (call: Call) =>
    ["/stars", "/likes"].includes(call.path) ? refusal("internal", 500) : undefined;
  const LIKE = like("2027-01-01", 2, MINNA);

  it.each([
    ["Later alone", list(HENNA, KATJA)],
    ["the likes alone", liked(LIKE)],
    ["both", (call: Call) => list(HENNA)(call) ?? liked(LIKE)(call)],
    ["Later, with the likes not read", (call: Call) => list(HENNA)(call) ?? down(call)],
    ["the likes, with Later not read", (call: Call) => liked(LIKE)(call) ?? down(call)],
  ])(
    "is there while somebody is in %s, by its words alone, and leads to them",
    async (_, answer) => {
      api(answer);
      await showButton();

      expect(within(button() as never).getByText("Your choices")).toBeTruthy();
      expect(screen.queryByText(/\d/)).toBeNull();
      await press("Your choices");
      expect(router.push.mock.calls).toEqual([["/stars"]]);
      expect(router.replace).not.toHaveBeenCalled();
      noProblems();
    },
  );

  it.each([
    ["nobody is in either", () => undefined],
    ["it does not know", down],
    ["one shows nobody and the other was not read", (call: Call) => list()(call) ?? down(call)],
  ])("is not there while %s", async (_, answer) => {
    api(answer);
    await showButton();
    expect(button()).toBeNull();
  });

  it("goes when the last one goes, once home is back in sight", async () => {
    let items = [LIKE];
    api((call) => (call.path === "/likes" ? json({ items }) : undefined));
    await showButton();
    expect(button()).not.toBeNull();
    items = [];

    await act(async () => {
      focus();
    });
    await settle();

    expect(button()).toBeNull();
  });

  it.each([
    ["fi-FI", "Valintasi"],
    ["sv-FI", "Dina val"],
  ])("says it in %s", async (languageTag, words) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
    api(liked(LIKE));
    await showButton();
    expect(screen.getByRole("button", { name: words })).toBeTruthy();
  });
});
