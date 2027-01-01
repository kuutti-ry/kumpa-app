import type { GateResponse, PondCounterResponse } from "@kuutti/schema";
import { fireEvent, screen, userEvent, waitFor, within } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import * as React from "react";
import { useSession } from "@/features/identity";
import { clearSession, saveSession } from "@/lib/session";
import { a11yProblems, type HostNode, pressables } from "@/test/a11y";
import { FAILED_TO_LOAD } from "@/test/failed";
import { renderWithTheme, underProviders } from "@/test/render";
import { HomeRoute } from "./HomeRoute";
import { HomeScreen } from "./HomeScreen";

// The onboarding gate (#46) is the identity slice's; here it says what the
// test needs, so the screen can be seen complete, checking or unknown.
let mockGate: { status: "checking" | "unknown" | "incomplete" | "complete" | "let-in" };
let mockLanded = 0;
jest.mock("@/features/identity", () => ({
  ...jest.requireActual("@/features/identity"),
  useOnboardingGate: () => ({ ...mockGate, landed: mockLanded, retry: mockRetry }),
}));
const mockRetry = jest.fn();
// A dev build unless a test says it is the store's.
let mockProduction = false;
jest.mock("@/lib/environment", () => ({
  ...jest.requireActual("@/lib/environment"),
  isProduction: () => mockProduction,
}));

const { __router: router } = jest.requireMock("expo-router") as {
  __router: { push: jest.Mock; replace: jest.Mock };
};

/** The buttons of the row above the screen, left to right, as drawn. */
function topRow(): HostNode[] {
  const find = (node: HostNode | string): HostNode | null => {
    if (typeof node === "string") return null;
    if (/^flex-row .*\bjustify-between\b/.test(String(node.props.className ?? ""))) return node;
    for (const child of node.children ?? []) {
      const found = find(child);
      if (found) return found;
    }
    return null;
  };
  const row = find(screen.toJSON() as HostNode);
  return row ? pressables(row) : [];
}

const counter: PondCounterResponse = { k: 10, day: "2026-10-05", finished: 150, seeks: null };
const gate: GateResponse = { state: "closed" };
/** GET /profile for somebody whose photos wait for review: all the profile lacks. */
const lackingPhotos = {
  profile: {
    displayName: "Aino",
    bio: null,
    fields: { intent: "casual" },
    prompts: [],
    specialCategoryConsent: null,
    updatedAt: "2026-12-28T12:00:00.000Z",
  },
  completeness: { complete: false, missing: ["photos"] },
  home: { town: { fi: "Helsinki", sv: "Helsingfors" }, area: null, showArea: false },
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
/** The API with matching open, and the people of Your choices as given. */
const answering =
  (given: {
    state?: GateResponse["state"];
    stars: readonly unknown[];
    likes: readonly unknown[];
  }) =>
  async (input: Request | string) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === "/ponds/counter") return json(counter);
    if (url.pathname === "/gate") return json({ state: given.state ?? "open" });
    if (url.pathname === "/stars") return json({ items: given.stars });
    if (url.pathname === "/likes") return json({ items: given.likes });
    return json({ error: { code: "not_found" } }, 404);
  };
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const tokens = {
  sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
  accessToken: token("access"),
  accessExpiresAt: "2030-01-01T00:15:00.000Z",
  refreshToken: `${token("family")}.${token("refresh")}`,
  refreshExpiresAt: "2030-04-01T00:00:00.000Z",
};

beforeEach(async () => {
  router.push.mockReset();
  mockRetry.mockReset();
  mockProduction = false;
  mockGate = { status: "complete" };
  mockLanded = 0;
  globalThis.fetch = jest.fn(async (input: Request | string) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === "/ponds/counter") return json(counter);
    if (url.pathname === "/gate") return json(gate);
    return json({ error: { code: "not_found" } }, 404);
  }) as unknown as typeof fetch;
  await clearSession();
});

describe("HomeScreen", () => {
  it("shows the pond and the gate, and at the top the settings, what one seeks and the profile", async () => {
    await renderWithTheme(<HomeScreen />);
    expect(screen.getByRole("heading", { name: "Kumpa" })).toBeTruthy();
    // Both cards have fetched and painted before anything is pressed.
    expect(await screen.findByText("People on Kumpa")).toBeTruthy();
    expect(await screen.findByText("150 people have completed their profiles.")).toBeTruthy();
    expect(
      await screen.findByText("Your profile is finished. Matching has not opened yet."),
    ).toBeTruthy();
    const user = userEvent.setup();
    await user.press(screen.getByRole("button", { name: "Your profile" }));
    await user.press(screen.getByRole("button", { name: "What you seek" }));
    await user.press(screen.getByRole("button", { name: "Settings" }));
    expect(router.push.mock.calls.map((c) => c[0])).toEqual([
      "/profile",
      "/profile/seek",
      "/settings",
    ]);
    // Nothing of the old smoke screen: no API card, no Retry.
    expect(screen.queryByText(/git commit/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(pressables(screen.toJSON() as HostNode).flatMap((node) => a11yProblems(node))).toEqual(
      [],
    );
  });

  it.each([
    ["a dev build", false],
    ["the store's build", true],
  ])(
    "has the settings at the top left, what one seeks and the person's own photo at the top right, and nothing else there, in %s (#511, #861; the maintainer, 01/01/2027)",
    async (_, store) => {
      mockProduction = store;
      await renderWithTheme(<HomeScreen />);
      expect(topRow().map((place) => place.props.accessibilityLabel)).toEqual([
        "Settings",
        "What you seek",
        "Your profile",
      ]);
    },
  );

  /** How many ways to the profile the screen has under its two corners. */
  const waysInside = () =>
    screen.queryAllByRole("button", { name: "Your profile" }).length -
    topRow().filter((place) => place.props.accessibilityLabel === "Your profile").length;

  // The profile is for whoever has finished the start; the settings' way out is for everybody.
  it.each(["checking", "unknown", "incomplete"] as const)(
    "has neither in that corner while the gate is %s, and the settings all the same",
    async (status) => {
      mockGate = { status };
      await renderWithTheme(<HomeScreen />);
      expect(topRow().map((place) => place.props.accessibilityLabel)).toEqual(["Settings"]);
    },
  );

  it("offers to check again when the account setup could not be read, and shows nothing that needs it", async () => {
    mockGate = { status: "unknown" };
    await renderWithTheme(<HomeScreen />);
    expect(screen.getByText(FAILED_TO_LOAD)).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(mockRetry).toHaveBeenCalledTimes(1);
    expect(waysInside()).toBe(0);
    expect(screen.queryByText("People on Kumpa")).toBeNull();
  });

  it("leaves the photos and the later questions to the profile, which holds them (#239)", async () => {
    await renderWithTheme(<HomeScreen />);
    expect(await screen.findByRole("button", { name: "Your profile" })).toBeTruthy();
    for (const name of ["Your photos", "Fill in the rest when you have a moment"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("leads to the queue from the gate card once matching is open, and not before (#379)", async () => {
    await renderWithTheme(<HomeScreen />);
    expect(
      await screen.findByText("Your profile is finished. Matching has not opened yet."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "See people" })).toBeNull();

    (globalThis.fetch as jest.Mock).mockImplementation(async (input: Request | string) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname === "/ponds/counter") return json(counter);
      if (url.pathname === "/gate") return json({ state: "open" });
      return json({ error: { code: "not_found" } }, 404);
    });
    await renderWithTheme(<HomeScreen />);
    const seePeople = await screen.findByRole("button", { name: "See people" });
    expect(screen.getByText("Matching is open for you.")).toBeTruthy();
    await userEvent.setup().press(seePeople);
    expect(router.push).toHaveBeenCalledWith("/queue");
    expect(pressables(screen.toJSON() as HostNode).flatMap((node) => a11yProblems(node))).toEqual(
      [],
    );
  });

  it("says on the matching card what the profile lacks, with the way to the profile there, while it is unfinished (#745)", async () => {
    (globalThis.fetch as jest.Mock).mockImplementation(async (input: Request | string) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname === "/ponds/counter") return json(counter);
      if (url.pathname === "/gate") return json({ state: "incomplete" });
      if (url.pathname === "/profile") return json(lackingPhotos);
      return json({ error: { code: "not_found" } }, 404);
    });
    await renderWithTheme(<HomeScreen />);
    const lacks = await screen.findByText("At least 2 approved photos");
    // The matching card: the least that holds what is missing and the way to the profile.
    let card = lacks;
    while (within(card).queryByRole("button", { name: "Your profile" }) === null && card.parent) {
      card = card.parent;
    }
    expect(within(card).getByText("Complete your profile before you start matching.")).toBeTruthy();
    expect(within(card).queryByText("Conversations")).toBeNull();
    expect(within(card).queryByText("People on Kumpa")).toBeNull();
    // One way to the profile under the corners, not one in the card and another after it.
    expect(waysInside()).toBe(1);
    await userEvent.setup().press(within(card).getByRole("button", { name: "Your profile" }));
    expect(router.push).toHaveBeenCalledWith("/profile");
    expect(pressables(screen.toJSON() as HostNode).flatMap((node) => a11yProblems(node))).toEqual(
      [],
    );
  });

  it("says that a finished profile's photos are in review, with nothing left to complete", async () => {
    const photo = (n: number, state: string) => ({
      id: `0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a0${n}`,
      blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
      width: 1600,
      height: 1200,
      state,
      rejectionReason: null,
      appealable: false,
      position: n,
      createdAt: "2026-09-25T12:00:00.000Z",
    });
    (globalThis.fetch as jest.Mock).mockImplementation(async (input: Request | string) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname === "/ponds/counter") return json(counter);
      if (url.pathname === "/gate") return json({ state: "incomplete" });
      if (url.pathname === "/profile") return json(lackingPhotos);
      if (url.pathname === "/photos") {
        return json({
          photos: [photo(0, "approved"), photo(1, "queued")],
          maxPhotos: 6,
          tips: [],
        });
      }
      return json({ error: { code: "not_found" } }, 404);
    });
    await renderWithTheme(<HomeScreen />);
    expect(
      await screen.findByText("Your profile is finished. Your photos are in review."),
    ).toBeTruthy();
    expect(screen.queryByText("Complete your profile before you start matching.")).toBeNull();
    expect(screen.queryByText("At least 2 approved photos")).toBeNull();
    expect(screen.queryByRole("button", { name: "See people" })).toBeNull();
    expect(waysInside()).toBe(1);
  });

  it.each([
    ["closed", "Your profile is finished. Matching has not opened yet.", 0],
    ["open", "Matching is open for you.", 0],
    ["incomplete", "At least 2 approved photos", 1],
  ] as const)(
    "reads the profile only while the gate says it is unfinished: %s (#745)",
    async (state, words, reads) => {
      const asked: string[] = [];
      (globalThis.fetch as jest.Mock).mockImplementation(async (input: Request | string) => {
        const url = new URL(input instanceof Request ? input.url : input);
        asked.push(url.pathname);
        if (url.pathname === "/ponds/counter") return json(counter);
        if (url.pathname === "/gate") return json({ state });
        if (url.pathname === "/profile") return json(lackingPhotos);
        return json({ error: { code: "not_found" } }, 404);
      });
      await renderWithTheme(<HomeScreen />);
      await screen.findByText(words);
      await screen.findByText("People on Kumpa");
      expect(asked.filter((path) => path === "/profile")).toHaveLength(reads);
    },
  );

  it("leaves the way to the profile to the corner once the profile lacks nothing", async () => {
    await renderWithTheme(<HomeScreen />);
    await screen.findByText("Your profile is finished. Matching has not opened yet.");
    expect(waysInside()).toBe(0);
  });

  const STARRED = {
    id: "7a1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a01",
    name: "Katja",
    age: 44,
    photo: null,
  };
  const LIKED = {
    day: "2027-01-01",
    position: 2,
    name: "Minna",
    age: 28,
    photo: null,
    star: false,
  };

  it.each([
    ["somebody only on the Later list", [STARRED], []],
    ["somebody only liked", [], [LIKED]],
  ])(
    "offers Your choices in the matching card once it is open, with %s (#575; the maintainer, 01/01/2027)",
    async (_, stars, likes) => {
      (globalThis.fetch as jest.Mock).mockImplementation(answering({ stars, likes }));
      await renderWithTheme(<HomeScreen />);
      const way = await screen.findByRole("button", { name: "Your choices" });
      const card = screen.getByRole("button", { name: "See people" }).parent;
      expect(within(card as never).getByRole("button", { name: "Your choices" })).toBe(way);
      await userEvent.setup().press(way);
      expect(router.push.mock.calls).toEqual([["/stars"]]);
    },
  );

  it.each([
    ["nobody in either part", "open", [], []],
    ["matching not open, whoever is there", "closed", [STARRED], [LIKED]],
  ] as const)("offers no Your choices with %s", async (_, state, stars, likes) => {
    (globalThis.fetch as jest.Mock).mockImplementation(answering({ state, stars, likes }));
    await renderWithTheme(<HomeScreen />);
    await screen.findByText(
      state === "open"
        ? "Matching is open for you."
        : "Your profile is finished. Matching has not opened yet.",
    );
    await screen.findByText("People on Kumpa");
    expect(screen.queryByRole("button", { name: "Your choices" })).toBeNull();
  });

  it("offers notifications in the gate card once matching is open, never before (#102)", async () => {
    // A phone never asked, an offer never answered: the jest.setup.js defaults.
    const heading = "Get notifications from Kumpa?";
    await renderWithTheme(<HomeScreen />);
    expect(
      await screen.findByText("Your profile is finished. Matching has not opened yet."),
    ).toBeTruthy();
    expect(screen.queryByText(heading)).toBeNull();

    (globalThis.fetch as jest.Mock).mockImplementation(async (input: Request | string) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname === "/ponds/counter") return json(counter);
      if (url.pathname === "/gate") return json({ state: "open" });
      return json({ error: { code: "not_found" } }, 404);
    });
    await renderWithTheme(<HomeScreen />);
    expect(await screen.findByText(heading)).toBeTruthy();
    // The matching card: the least that holds its sentence and See people.
    let card = screen.getByText("Matching is open for you.");
    while (within(card).queryByRole("button", { name: "See people" }) === null && card.parent) {
      card = card.parent;
    }
    expect(within(card).queryByText("People on Kumpa")).toBeNull();
    expect(within(card).getByRole("button", { name: "See people" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Allow notifications" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "No thanks" })).toBeTruthy();
  });

  describe("the order of the screen (#581)", () => {
    /** Everything the screen draws, in the order it is read. */
    const said = (node: HostNode | string = screen.toJSON() as HostNode): string[] =>
      typeof node === "string" ? [node] : (node.children ?? []).flatMap((child) => said(child));
    const COUNTER = "People on Kumpa";
    const star = {
      id: "7a1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a01",
      name: "Katja",
      age: 44,
      photo: null,
    };
    const warned = {
      id: "00000000-0000-4000-8000-000000000001",
      kind: "warning",
      at: "2026-10-18T09:00:00.000Z",
      readAt: null,
      reason: "harassment",
    };
    const answering = (state: GateResponse["state"], notices: unknown[] = []) =>
      (globalThis.fetch as jest.Mock).mockImplementation(async (input: Request | string) => {
        const url = new URL(input instanceof Request ? input.url : input);
        if (url.pathname === "/ponds/counter") return json(counter);
        if (url.pathname === "/gate") return json({ state });
        if (url.pathname === "/stars") return json({ items: [star] });
        if (url.pathname === "/notices") return json({ notices });
        if (url.pathname === "/profile") return json(lackingPhotos);
        return json({ error: { code: "not_found" } }, 404);
      });

    it("has what there is to do first and how many are on Kuutti last, once matching is open", async () => {
      answering("open");
      await renderWithTheme(<HomeScreen />);
      await screen.findByRole("button", { name: "Your choices" });
      await screen.findByText(COUNTER);
      // Each way on before the counter, the offer of notifications inside the gate card.
      const order = [
        "Matching is open for you.",
        "See people",
        "Your choices",
        "Get notifications from Kumpa?",
        "Conversations",
        COUNTER,
      ];
      expect(said().filter((word) => order.includes(word))).toEqual(order);
    });

    it.each([
      ["closed", ["Your profile is finished. Matching has not opened yet.", "Conversations"]],
      [
        "incomplete",
        [
          "Complete your profile before you start matching.",
          "At least 2 approved photos",
          "Your profile",
          "Conversations",
        ],
      ],
    ] as const)("keeps the order with matching %s", async (state, words) => {
      answering(state);
      await renderWithTheme(<HomeScreen />);
      const order = [...words, COUNTER];
      for (const word of order) await screen.findByText(word);
      expect(said().filter((word) => order.includes(word))).toEqual(order);
    });

    it("keeps an unread notice above everything, as what must reach the person first", async () => {
      answering("open", [warned]);
      await renderWithTheme(<HomeScreen />);
      await screen.findByRole("heading", { name: "Notices" });
      await screen.findByRole("button", { name: "See people" });
      await screen.findByText(COUNTER);
      const words = said();
      expect(words.indexOf("Notices")).toBeLessThan(words.indexOf("Matching is open for you."));
      expect(words.indexOf("Matching is open for you.")).toBeLessThan(words.indexOf(COUNTER));
    });
  });

  it("opens for somebody whose answer did not save, says what is missing, and reads it again once it is in (#922)", async () => {
    mockGate = { status: "let-in" };
    let missing = ["display_name", "photos"];
    (globalThis.fetch as jest.Mock).mockImplementation(async (input: Request | string) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname === "/ponds/counter") return json(counter);
      if (url.pathname === "/gate") return json({ state: "incomplete" });
      if (url.pathname === "/profile") {
        return json({ ...lackingPhotos, completeness: { complete: false, missing } });
      }
      return json({ error: { code: "not_found" } }, 404);
    });
    const view = await renderWithTheme(<HomeScreen />);
    expect(await screen.findByText("A name on the card")).toBeTruthy();
    expect(screen.getByText("At least 2 approved photos")).toBeTruthy();
    expect(await screen.findByText("People on Kumpa")).toBeTruthy();
    for (const name of [/^Conversations/, "Settings"]) {
      expect(await screen.findByRole("button", { name })).toBeTruthy();
    }
    expect(waysInside()).toBe(1);
    // The name that waited on the phone is saved: the card says so without a step off the screen.
    missing = ["photos"];
    mockLanded = 1;
    await view.rerender(underProviders(<HomeScreen />));
    await waitFor(() => expect(screen.queryByText("A name on the card")).toBeNull());
    expect(await screen.findByText("At least 2 approved photos")).toBeTruthy();
  });

  it("shows nothing that needs an account set up while the gate leads to onboarding", async () => {
    mockGate = { status: "incomplete" };
    await renderWithTheme(<HomeScreen />);
    expect(screen.queryByText("People on Kumpa")).toBeNull();
    expect(waysInside()).toBe(0);
  });

  it("says that it is checking while the status is in flight", async () => {
    mockGate = { status: "checking" };
    await renderWithTheme(<HomeScreen />);
    expect(screen.getByText("Loading…")).toBeTruthy();
  });
});

describe("HomeRoute", () => {
  const { __store: store } = jest.requireMock("expo-secure-store") as {
    __store: Map<string, string>;
  };
  const AGREED = "kuutti.preference.agreedVersions";
  afterEach(() => store.delete(AGREED));

  it("is the first screen for a signed-out person: what Kumpa is, one way in, and one for an account (#681)", async () => {
    await renderWithTheme(<HomeRoute />);
    expect(
      await screen.findByRole("heading", { name: "A more confident start to dating" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Get started" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "I already have an account" })).toBeTruthy();
    // No legal text and no bank on the first screen.
    expect(screen.queryByRole("button", { name: "Sign in with your bank" })).toBeNull();
    expect(screen.queryByText(/Terms of Use/)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Kumpa" })).toBeNull();
  });

  it("takes somebody with an account on a phone that recorded the terms straight to the bank", async () => {
    // A phone that recorded the two after an earlier bank login (#418).
    store.set(AGREED, "true");
    await renderWithTheme(<HomeRoute />);
    fireEvent.press(await screen.findByRole("button", { name: "I already have an account" }));
    expect(await screen.findByRole("button", { name: "Sign in with your bank" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Accept terms of use" })).toBeNull();
  });

  it("is the home screen for a signed-in person", async () => {
    await saveSession(tokens);
    await renderWithTheme(<HomeRoute />);
    expect(await screen.findByRole("heading", { name: "Kumpa" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign in with your bank" })).toBeNull();
  });

  /** A login from the sign-in screen with the outcome the API gives it (#170). */
  function loginAnswering(outcome: string) {
    (globalThis.fetch as jest.Mock).mockImplementation(async (input: Request | string) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname === "/auth/exchange") return json({ ...tokens, outcome });
      if (url.pathname === "/ponds/counter") return json(counter);
      if (url.pathname === "/gate") return json(gate);
      return json({ error: { code: "not_found" } }, 404);
    });
    return function Returning() {
      const { status, signIn } = useSession();
      React.useEffect(() => {
        if (status === "signed-out") void signIn("c".repeat(43), "5a1e".repeat(16));
      }, [status, signIn]);
      return <HomeRoute />;
    };
  }

  it("welcomes the person back once after a login that ended a break", async () => {
    const Returning = loginAnswering("unpaused");
    await renderWithTheme(<Returning />);
    expect(await screen.findByText("Welcome back. Your profile is visible again.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Kumpa" })).toBeTruthy();
  });

  it("says nothing of a break after an ordinary login", async () => {
    const Returning = loginAnswering("resumed");
    await renderWithTheme(<Returning />);
    expect(await screen.findByRole("heading", { name: "Kumpa" })).toBeTruthy();
    expect(screen.queryByText(/Welcome back/)).toBeNull();
  });

  it("shows only the name while the stored session is read", async () => {
    // The session's read alone never answers: the lock and the preferences read the same store.
    const getItem = SecureStore.getItemAsync as jest.Mock;
    const original = getItem.getMockImplementation() as (key: string) => Promise<string | null>;
    getItem.mockImplementation((key: string) =>
      key === "kuutti.session" ? new Promise(() => undefined) : original(key),
    );
    try {
      await renderWithTheme(<HomeRoute />);
      expect(screen.getByRole("heading", { name: "Kumpa" })).toBeTruthy();
      expect(screen.queryByRole("button")).toBeNull();
    } finally {
      getItem.mockImplementation(original);
    }
  });
});
