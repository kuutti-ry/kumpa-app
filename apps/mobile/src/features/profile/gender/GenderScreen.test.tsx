import { formatDateTime } from "@kuutti/i18n";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { AccessibilityInfo, PixelRatio, Platform } from "react-native";
import { saveSession } from "@/lib/session";
import { a11yProblems, type HostNode, pressables } from "@/test/a11y";
import { FAILED_TO_LOAD } from "@/test/failed";
import { hasCutText } from "@/test/layout";
import { renderWithTheme } from "@/test/render";
import { MAX_FONT_SCALE } from "@/theme/a11y";
import { GENDER_PATH, GenderScreen } from "./GenderScreen";

// The person's own gender after sign-up (#552): the three genders from the
// stored answer as whole-width rows (#581), saved on leaving, the limit said up
// front and the date while it runs, and the identity label chosen, changed, kept
// off the card or taken back while non-binary is chosen, and taken away by a
// change from non-binary.

const { __navigation: navigation, __router: router } = jest.requireMock("expo-router") as {
  __navigation: { emit: (name: string, event: unknown) => void };
  __router: { replace: jest.Mock; back: jest.Mock; push: jest.Mock; dismissTo: jest.Mock };
};

/** What the page brought into sight; which part, and how a page scrolls, are GenderEditor's and reveal.scroll's tests. */
const mockReveal = jest.fn();
jest.mock("@/lib/reveal", () => {
  const actual = jest.requireActual<typeof import("@/lib/reveal")>("@/lib/reveal");
  return { ...actual, useReveal: () => ({ ...actual.useReveal(), reveal: mockReveal }) };
});
beforeEach(() => mockReveal.mockReset());

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 10));
const show = async () => {
  let view: Awaited<ReturnType<typeof renderWithTheme>> | undefined;
  await act(async () => {
    view = await renderWithTheme(<GenderScreen />);
    await settle();
  });
  return view as NonNullable<typeof view>;
};
const press = (element: ReturnType<typeof screen.getByRole>) =>
  act(async () => {
    fireEvent.press(element);
    await settle();
  });
/** An answer by its word, chosen or not: the chosen one's name carries its mark. */
const option = (name: string) =>
  screen.getByRole(/^(radio|checkbox)$/, { name: new RegExp(`^(✓ )?${name}$`) });
const choose = (name: string) => press(option(name));
const selected = (name: string) => option(name).props.accessibilityState?.checked;

/** Leaving as the stack does it: the screen goes at once, its save on the way after it (#238). */
const leaveAndGo = async (view: Awaited<ReturnType<typeof show>>) => {
  await act(async () => {
    navigation.emit("beforeRemove", { preventDefault: jest.fn(), data: { action: {} } });
    await settle();
  });
  await act(async () => {
    view.unmount();
    await settle();
  });
};

const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const envelope = (code: string, status: number) =>
  json({ error: { code, message: "no", requestId: "r" } }, status);

const FROM = "2026-12-01T12:00:00.000Z";
const WHEN = (locale: "en" | "fi" | "sv") => formatDateTime(locale, new Date(FROM));
const WAITING = `You changed this recently. Next change possible: ${WHEN("en")}.`;
const LABEL_GOES = "Changing your gender also clears the identities you picked.";
const LEAD =
  "Your gender appears on your card. After you change it, you’ll need to wait before changing it again.";

/** What the API keeps; a save replaces what it names, unless a refusal answers it. */
type Server = {
  gender: string | null;
  nextChange: string | null;
  label: string[] | undefined;
  hidden: string[];
  /** The answer to a change of gender instead of taking it. */
  genderRefusal: (() => Response) | null;
  /** The answer to a save of the profile instead of taking it. */
  profileRefusal: (() => Response) | null;
  /** The next read of the status fails. */
  statusFails: boolean;
  /** The next read of the profile fails. */
  profileFails: boolean;
  /** Every read of the status or the profile waits for this. */
  reads: Promise<void>;
};

function fakeApi(start: Partial<Server> = {}) {
  const server: Server = {
    gender: "woman",
    nextChange: null,
    label: undefined,
    hidden: [],
    genderRefusal: null,
    profileRefusal: null,
    statusFails: false,
    profileFails: false,
    reads: Promise.resolve(),
    ...start,
  };
  const writes: { path: string; body: { gender?: string; fields?: unknown } }[] = [];
  const profile = () => ({
    profile: {
      displayName: "Aino",
      bio: null,
      fields: { intent: "casual", ...(server.label ? { identityLabel: server.label } : {}) },
      prompts: [],
      hiddenFields: server.hidden,
      specialCategoryConsent: null,
      updatedAt: "2026-09-26T10:00:00.000Z",
    },
    completeness: { complete: false, missing: [] },
    home: null,
  });
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const path = new URL(request.url).pathname;
    if (path === "/onboarding") {
      await server.reads;
      if (server.statusFails) {
        server.statusFails = false;
        return envelope("server_error", 500);
      }
      return json({
        state: "active",
        age: 36,
        gender: server.gender,
        home: null,
        preferences: { seeks: ["man"], ageWindow: { min: 25, max: 40 } },
        consents: { terms: "t", privacy: "p", specialCategory: "s" },
        currentVersions: { terms: "t", privacy: "p", special_category: "s" },
        nextChange: { gender: server.nextChange },
        missing: [],
        complete: true,
      });
    }
    if (path === "/profile" && request.method === "GET") {
      await server.reads;
      if (server.profileFails) {
        server.profileFails = false;
        return envelope("server_error", 500);
      }
      return json(profile());
    }
    if (path === "/account/gender" && request.method === "PUT") {
      const body = (await request.json()) as { gender: string };
      writes.push({ path, body });
      if (server.genderRefusal) return server.genderRefusal();
      // A change away from non-binary takes the label on the API (ADR-019 §1).
      if (server.gender === "non_binary" && body.gender !== "non_binary") server.label = undefined;
      server.gender = body.gender;
      return new Response(null, { status: 204 });
    }
    if (path === "/profile" && request.method === "PUT") {
      const body = (await request.json()) as { fields: { identityLabel?: string[] } };
      writes.push({ path, body });
      if (server.profileRefusal) return server.profileRefusal();
      server.label = body.fields.identityLabel;
      return json(profile());
    }
    return envelope("not_found", 404);
  }) as unknown as typeof fetch;
  return { server, writes };
}

beforeEach(async () => {
  router.replace.mockClear();
  router.dismissTo.mockClear();
  router.push.mockClear();
  router.back.mockClear();
  (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
  await saveSession({
    sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
    accessToken: token("access"),
    accessExpiresAt: "2030-01-01T00:15:00.000Z",
    refreshToken: `${token("family")}.${token("refresh")}`,
    refreshExpiresAt: "2030-04-01T00:00:00.000Z",
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("GenderScreen", () => {
  it("starts from the stored answer under a pinned header, every control labelled, with no Save", async () => {
    fakeApi();
    await show();
    // Pinned, by where they stand: the rows' group below bears the title's word as its name.
    const scrolls = (element: { parent: unknown }): boolean => {
      for (let node: unknown = element.parent; node; node = (node as { parent: unknown }).parent) {
        if ((node as { type: unknown }).type === "RCTScrollView") return true;
      }
      return false;
    };
    expect(scrolls(screen.getByRole("heading", { name: "Gender" }))).toBe(false);
    expect(scrolls(screen.getByRole("button", { name: "Back to your profile" }))).toBe(false);
    // How to answer, then what an answer does (#958).
    expect(screen.getByText("Pick the one that fits you best.")).toBeTruthy();
    expect(screen.getByText(LEAD)).toBeTruthy();
    expect(selected("Woman")).toBe(true);
    expect(selected("Man")).toBe(false);
    expect(selected("Non-binary")).toBe(false);
    expect(screen.queryByRole("button", { name: /save/i })).toBeNull();
    expect(pressables(screen.toJSON() as HostNode).flatMap((n) => a11yProblems(n))).toEqual([]);
  });

  it("draws the three genders as whole-width rows, radios in a group named by the gender (#581)", async () => {
    fakeApi();
    await show();
    const group = screen.getByLabelText("Gender");
    expect(group.props.accessibilityRole).toBe("radiogroup");
    expect(group.props.className).not.toMatch(/\bflex-row\b/);
    expect(screen.getAllByRole("radio").map((row) => row.props.accessibilityLabel)).toEqual([
      "✓ Woman",
      "Man",
      "Non-binary",
    ]);
    expect(screen.getByText("Woman")).toBeTruthy();
    expect(screen.queryByText("✓ Woman")).toBeNull();
  });

  it("goes back to the profile from the header", async () => {
    fakeApi();
    await show();
    await press(screen.getByRole("button", { name: "Back to your profile" }));
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it("saves a new gender once, on leaving, never on the tap", async () => {
    const { writes, server } = fakeApi();
    const view = await show();
    await choose("Man");
    expect(selected("Man")).toBe(true);
    expect(selected("Woman")).toBe(false);
    expect(writes).toEqual([]);
    await leaveAndGo(view);
    expect(writes).toEqual([{ path: "/account/gender", body: { gender: "man" } }]);
    expect(server.gender).toBe("man");
    expect(router.push).not.toHaveBeenCalled();
  });

  it("saves nothing when nothing changed, or a change was taken back", async () => {
    const { writes } = fakeApi();
    const untouched = await show();
    await leaveAndGo(untouched);
    const backAgain = await show();
    await choose("Man");
    await choose("Woman");
    await leaveAndGo(backAgain);
    expect(writes).toEqual([]);
  });

  describe("while the limit runs", () => {
    it("says the date on arrival and keeps another gender unchosen, saying so again each time", async () => {
      const { writes } = fakeApi({ nextChange: FROM });
      const view = await show();
      expect(screen.getByText(WAITING).props.accessibilityLiveRegion).toBe("polite");
      await choose("Man");
      expect(selected("Woman")).toBe(true);
      expect(selected("Man")).toBe(false);
      expect(screen.getByText(WAITING).props.accessibilityLiveRegion).toBe("assertive");
      await leaveAndGo(view);
      expect(writes).toEqual([]);
    });

    it("says it aloud on iOS on arrival and for every press", async () => {
      jest.replaceProperty(Platform, "OS", "ios");
      // The mock outlives a test, with what earlier ones said.
      const said = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockClear();
      fakeApi({ nextChange: FROM });
      await show();
      await choose("Man");
      await choose("Man");
      expect(said.mock.calls.filter(([words]) => words === WAITING)).toHaveLength(3);
    });

    it("ends the refusal when the stored answer is pressed", async () => {
      fakeApi({ nextChange: FROM });
      await show();
      await choose("Man");
      await choose("Woman");
      expect(screen.getByText(WAITING).props.accessibilityLiveRegion).toBe("polite");
    });
  });

  describe("a save refused after the screen has gone", () => {
    /** The limit begun elsewhere since the screen read the answer. */
    const refusedByTheLimit = async (start: Partial<Server> = {}) => {
      const api = fakeApi(start);
      const view = await show();
      await choose("Man");
      api.server.nextChange = FROM;
      api.server.genderRefusal = () => envelope("change_too_soon", 429);
      await leaveAndGo(view);
      expect(router.push).toHaveBeenCalledWith(GENDER_PATH);
      const again = await show();
      return { ...api, again };
    };

    it("comes back with the change and the date, and the reason stays after Keep editing", async () => {
      await refusedByTheLimit();
      expect(selected("Man")).toBe(true);
      // The dialog's reason, and the line on the screen under it.
      expect(screen.getAllByText(WAITING)).toHaveLength(2);
      expect(screen.getByText("Leave without saving?")).toBeTruthy();
      await press(screen.getByRole("button", { name: "Keep editing" }));
      expect(screen.queryByText("Leave without saving?")).toBeNull();
      expect(screen.getByText(WAITING)).toBeTruthy();
    });

    it("lets the change go on the person's word, with no second save", async () => {
      const { writes } = await refusedByTheLimit();
      await press(screen.getByRole("button", { name: "Leave without saving" }));
      expect(router.back).toHaveBeenCalledTimes(1);
      await act(async () => {
        navigation.emit("beforeRemove", { preventDefault: jest.fn(), data: { action: {} } });
        await settle();
      });
      expect(writes).toHaveLength(1);
    });

    it("lets the stored answer undo the change, and then there is nothing to save", async () => {
      const { writes, again } = await refusedByTheLimit();
      await press(screen.getByRole("button", { name: "Keep editing" }));
      await choose("Woman");
      expect(selected("Woman")).toBe(true);
      await leaveAndGo(again);
      expect(writes).toHaveLength(1);
    });

    it("says the refusal in its own words where the date cannot be known", async () => {
      const api = fakeApi();
      const view = await show();
      await choose("Man");
      api.server.genderRefusal = () => envelope("change_too_soon", 429);
      await leaveAndGo(view);
      await show();
      expect(
        screen.getByText(
          "You changed this recently. You’ll need to wait before changing it again.",
        ),
      ).toBeTruthy();
    });

    it("keeps a refused change for any other reason, and saves it on the next leaving", async () => {
      const api = fakeApi();
      const view = await show();
      await choose("Man");
      api.server.genderRefusal = () => envelope("server_error", 500);
      await leaveAndGo(view);
      const again = await show();
      expect(selected("Man")).toBe(true);
      expect(screen.getByText("That didn’t work. Try again.")).toBeTruthy();
      await press(screen.getByRole("button", { name: "Keep editing" }));
      api.server.genderRefusal = null;
      router.push.mockClear();
      await leaveAndGo(again);
      expect(api.server.gender).toBe("man");
      expect(router.push).not.toHaveBeenCalled();
    });

    it("comes back with the change when the network is what failed", async () => {
      const api = fakeApi();
      const view = await show();
      await choose("Man");
      api.server.genderRefusal = () => {
        throw new TypeError("Network request failed");
      };
      await leaveAndGo(view);
      await show();
      expect(selected("Man")).toBe(true);
      expect(screen.getByText("That didn’t work. Try again.")).toBeTruthy();
    });

    it("keeps a held change through a read that failed too, and tries it again on leaving", async () => {
      const api = fakeApi();
      const view = await show();
      await choose("Man");
      api.server.genderRefusal = () => envelope("server_error", 500);
      await leaveAndGo(view);
      api.server.statusFails = true;
      const again = await show();
      expect(screen.queryByText(FAILED_TO_LOAD)).toBeNull();
      expect(selected("Man")).toBe(true);
      expect(screen.getByRole("button", { name: "Leave without saving" })).toBeTruthy();
      await press(screen.getByRole("button", { name: "Keep editing" }));
      api.server.genderRefusal = null;
      await leaveAndGo(again);
      expect(api.server.gender).toBe("man");
    });

    it("keeps a held word through a refusal while the profile cannot be read", async () => {
      const api = fakeApi();
      const view = await show();
      await choose("Non-binary");
      await choose("Genderfluid");
      api.server.genderRefusal = () => envelope("server_error", 500);
      await leaveAndGo(view);
      api.server.profileFails = true;
      const again = await show();
      await press(screen.getByRole("button", { name: "Keep editing" }));
      await leaveAndGo(again);
      await show();
      expect(selected("Non-binary")).toBe(true);
      expect(selected("Genderfluid")).toBe(true);
    });

    it("sends a held word once it can, with the profile unread on the way back", async () => {
      const api = fakeApi({ gender: "non_binary" });
      const view = await show();
      await choose("Agender");
      api.server.profileRefusal = () => {
        throw new TypeError("Network request failed");
      };
      await leaveAndGo(view);
      api.server.profileFails = true;
      const again = await show();
      expect(selected("Agender")).toBe(true);
      await press(screen.getByRole("button", { name: "Keep editing" }));
      api.server.profileRefusal = null;
      await leaveAndGo(again);
      expect(api.server.label).toEqual(["agender"]);
    });

    it("sends a held word after its gender, with the profile unread on the way back", async () => {
      const api = fakeApi();
      const view = await show();
      await choose("Non-binary");
      await choose("Genderfluid");
      api.server.genderRefusal = () => envelope("server_error", 500);
      await leaveAndGo(view);
      api.server.profileFails = true;
      const again = await show();
      await press(screen.getByRole("button", { name: "Keep editing" }));
      api.server.genderRefusal = null;
      await leaveAndGo(again);
      expect(api.server.gender).toBe("non_binary");
      expect(api.server.label).toEqual(["genderfluid"]);
    });

    it("holds the last word pressed, never an older one", async () => {
      const api = fakeApi();
      const view = await show();
      await choose("Non-binary");
      await choose("Genderfluid");
      api.server.genderRefusal = () => envelope("server_error", 500);
      await leaveAndGo(view);
      api.server.profileFails = true;
      const again = await show();
      await press(screen.getByRole("button", { name: "Keep editing" }));
      await choose("Agender");
      await choose("Genderfluid");
      await leaveAndGo(again);
      const last = await show();
      expect(selected("Agender")).toBe(true);
      expect(selected("Genderfluid")).toBe(false);
      await press(screen.getByRole("button", { name: "Keep editing" }));
      api.server.genderRefusal = null;
      await leaveAndGo(last);
      expect(api.server.label).toEqual(["agender"]);
    });

    it("keeps a held word when somebody leaves while the reads are on their way", async () => {
      const api = fakeApi();
      const view = await show();
      await choose("Non-binary");
      await choose("Genderfluid");
      api.server.genderRefusal = () => envelope("server_error", 500);
      await leaveAndGo(view);
      let answer: () => void = () => undefined;
      api.server.reads = new Promise<void>((resolve) => {
        answer = resolve;
      });
      const again = await show();
      expect(screen.getByText("Loading…")).toBeTruthy();
      api.server.genderRefusal = null;
      await leaveAndGo(again);
      await act(async () => {
        answer();
        await settle();
      });
      expect(api.server.gender).toBe("non_binary");
      expect(api.server.label).toEqual(["genderfluid"]);
    });

    it("brings the word back with a refused gender, and neither went through", async () => {
      const api = fakeApi();
      const view = await show();
      await choose("Non-binary");
      await choose("Genderfluid");
      api.server.genderRefusal = () => envelope("server_error", 500);
      await leaveAndGo(view);
      expect(api.writes.map((w) => w.path)).toEqual(["/account/gender"]);
      await show();
      expect(selected("Non-binary")).toBe(true);
      expect(selected("Genderfluid")).toBe(true);
    });

    it("keeps the word offered when only the word was refused", async () => {
      const api = fakeApi();
      const view = await show();
      await choose("Non-binary");
      await choose("Genderfluid");
      api.server.profileRefusal = () => envelope("validation_failed", 400);
      await leaveAndGo(view);
      expect(api.server.gender).toBe("non_binary");
      const again = await show();
      expect(selected("Non-binary")).toBe(true);
      expect(selected("Genderfluid")).toBe(true);
      await press(screen.getByRole("button", { name: "Keep editing" }));
      api.server.profileRefusal = null;
      await leaveAndGo(again);
      expect(api.server.label).toEqual(["genderfluid"]);
      expect(api.writes.filter((w) => w.path === "/account/gender")).toHaveLength(1);
    });
  });

  describe("the identity label", () => {
    const WORD = "Would you like to describe your gender in more detail?";
    const EXPLAINED = "Pick any that fit, or none.";
    const cardBox = () => screen.getByRole("checkbox", { name: "Show on my card: Identity" });

    it("is whole-width rows too, a checkbox a word since several may fit, every one labelled (#581, #958)", async () => {
      fakeApi({ gender: "non_binary" });
      await show();
      expect(screen.getByRole("heading", { name: WORD })).toBeTruthy();
      expect(option("Genderfluid").parent?.props.className).not.toMatch(/\bflex-row\b/);
      // The three genders are one answer; the nine words are not.
      expect(screen.getAllByRole("radio")).toHaveLength(3);
      expect(screen.getAllByRole("checkbox")).toHaveLength(9);
      // The line over them says how to answer, once, and the heading is the question's only name.
      expect(screen.getAllByText(EXPLAINED)).toHaveLength(1);
      expect(screen.queryByText("Identity")).toBeNull();
      // The card's own box is the tenth, once there is a word for it to show.
      await choose("Genderfluid");
      expect(screen.getAllByRole("checkbox")).toHaveLength(9 + 1);
      expect(cardBox()).toBeTruthy();
      expect(pressables(screen.toJSON() as HostNode).flatMap((n) => a11yProblems(n))).toEqual([]);
    });

    it("takes as many as fit, and 'Just non-binary' alone (#958)", async () => {
      const { server } = fakeApi({ gender: "non_binary" });
      const view = await show();
      await choose("Agender");
      await choose("Questioning");
      expect(selected("Agender")).toBe(true);
      expect(selected("Questioning")).toBe(true);
      await leaveAndGo(view);
      expect(server.label).toEqual(["agender", "questioning"]);
      const again = await show();
      await choose("Just non-binary");
      expect(selected("Agender")).toBe(false);
      await leaveAndGo(again);
      expect(server.label).toEqual(["non_binary"]);
    });

    it("is not offered to a woman or a man", async () => {
      fakeApi();
      await show();
      expect(screen.queryByText(WORD)).toBeNull();
      await choose("Man");
      expect(screen.queryByText(WORD)).toBeNull();
      expect(screen.queryByRole("checkbox")).toBeNull();
    });

    it("is offered on a change to non-binary, sent after the gender was accepted", async () => {
      const { writes } = fakeApi();
      const view = await show();
      await choose("Non-binary");
      expect(screen.getByText(WORD)).toBeTruthy();
      expect(screen.getByText(EXPLAINED)).toBeTruthy();
      await choose("Genderfluid");
      expect(selected("Genderfluid")).toBe(true);
      await leaveAndGo(view);
      expect(writes.map((w) => w.path)).toEqual(["/account/gender", "/profile"]);
      expect(writes[1]?.body.fields).toEqual({ intent: "casual", identityLabel: ["genderfluid"] });
    });

    // Under the three rows nobody would look for them (the maintainer, 01/01/2027).
    it("is brought into sight as Non-binary is chosen, goes with another gender, and moves no page that opens with it", async () => {
      fakeApi();
      const view = await show();
      await choose("Man");
      expect(mockReveal).not.toHaveBeenCalled();
      await choose("Non-binary");
      await waitFor(() => expect(mockReveal).toHaveBeenCalledTimes(1));
      await choose("Woman");
      expect(screen.queryByText(WORD)).toBeNull();
      await settle();
      expect(mockReveal).toHaveBeenCalledTimes(1);
      await leaveAndGo(view);

      mockReveal.mockReset();
      fakeApi({ gender: "non_binary" });
      await show();
      expect(screen.getByText(WORD)).toBeTruthy();
      await act(async () => {
        await new Promise((done) => requestAnimationFrame(done));
      });
      expect(mockReveal).not.toHaveBeenCalled();
    });

    it("sends the gender alone when no word was chosen, or a chosen one was taken back", async () => {
      const { writes } = fakeApi();
      const view = await show();
      await choose("Non-binary");
      await choose("Genderfluid");
      await choose("Genderfluid");
      expect(selected("Genderfluid")).toBe(false);
      await leaveAndGo(view);
      expect(writes.map((w) => w.path)).toEqual(["/account/gender"]);
    });

    it("is offered to somebody already non-binary with none, and saves the word alone", async () => {
      const { writes } = fakeApi({ gender: "non_binary" });
      const view = await show();
      expect(screen.getByText(WORD)).toBeTruthy();
      await choose("Agender");
      await leaveAndGo(view);
      expect(writes.map((w) => w.path)).toEqual(["/profile"]);
    });

    it("stands chosen for somebody who has one, and another joins it here, its one door (#912)", async () => {
      const { writes } = fakeApi({ gender: "non_binary", label: ["genderfluid"] });
      const view = await show();
      expect(selected("Genderfluid")).toBe(true);
      expect(screen.queryByText(LABEL_GOES)).toBeNull();
      await choose("Agender");
      expect(selected("Genderfluid")).toBe(true);
      await leaveAndGo(view);
      expect(writes).toEqual([
        {
          path: "/profile",
          body: expect.objectContaining({
            fields: { intent: "casual", identityLabel: ["genderfluid", "agender"] },
          }),
        },
      ]);
    });

    it("is taken back by pressing it again, and the gender stays (#912)", async () => {
      const { writes, server } = fakeApi({ gender: "non_binary", label: ["genderfluid"] });
      const view = await show();
      await choose("Genderfluid");
      expect(selected("Genderfluid")).toBe(false);
      await leaveAndGo(view);
      expect(writes.map((w) => w.path)).toEqual(["/profile"]);
      expect(writes[0]?.body.fields).toEqual({ intent: "casual" });
      expect(server.gender).toBe("non_binary");
    });

    it("saves nothing when the stored word was pressed twice", async () => {
      const { writes } = fakeApi({ gender: "non_binary", label: ["genderfluid"] });
      const view = await show();
      await choose("Genderfluid");
      await choose("Genderfluid");
      await leaveAndGo(view);
      expect(writes).toEqual([]);
    });

    it("says beforehand that a change away from non-binary takes it, and leaves that to the API", async () => {
      const { writes, server } = fakeApi({ gender: "non_binary", label: ["genderfluid"] });
      const view = await show();
      await choose("Man");
      expect(screen.getByText(LABEL_GOES).props.accessibilityLiveRegion).toBe("polite");
      await choose("Non-binary");
      expect(screen.queryByText(LABEL_GOES)).toBeNull();
      await choose("Woman");
      await leaveAndGo(view);
      expect(writes).toEqual([{ path: "/account/gender", body: { gender: "woman" } }]);
      expect(server.label).toBeUndefined();
    });

    it("says nothing about a word when there is none to lose", async () => {
      fakeApi({ gender: "non_binary" });
      await show();
      await choose("Man");
      expect(screen.queryByText(LABEL_GOES)).toBeNull();
    });

    it("says nothing of a word the change leaves where it is", async () => {
      // The screens never offer one here, the API lets it through, and only leaving non-binary takes it.
      fakeApi({ label: ["genderfluid"] });
      await show();
      await choose("Man");
      expect(screen.queryByText(LABEL_GOES)).toBeNull();
    });

    it("has the card's own box, as every answer has: unticked, the word is saved and stays off the card (#912)", async () => {
      const { writes } = fakeApi({ gender: "non_binary" });
      const view = await show();
      await choose("Agender");
      expect(cardBox().props.accessibilityState?.checked).toBe(true);
      await press(cardBox());
      expect(cardBox().props.accessibilityState?.checked).toBe(false);
      await leaveAndGo(view);
      expect(writes).toEqual([
        {
          path: "/profile",
          body: expect.objectContaining({
            fields: { intent: "casual", identityLabel: ["agender"] },
            hiddenFields: ["religion", "politics", "education", "nicotine", "identityLabel"],
          }),
        },
      ]);
    });

    it("shows a stored hide as the box unticked, and saves it ticked again", async () => {
      const { writes } = fakeApi({
        gender: "non_binary",
        label: ["agender"],
        hidden: ["identityLabel"],
      });
      const view = await show();
      expect(cardBox().props.accessibilityState?.checked).toBe(false);
      await press(cardBox());
      await leaveAndGo(view);
      expect(writes).toEqual([
        {
          path: "/profile",
          body: expect.objectContaining({
            hiddenFields: ["religion", "politics", "education", "nicotine"],
          }),
        },
      ]);
    });

    it("does not send a word left behind for another gender", async () => {
      const { writes } = fakeApi();
      const view = await show();
      await choose("Non-binary");
      await choose("Genderfluid");
      await choose("Man");
      await leaveAndGo(view);
      expect(writes).toEqual([{ path: "/account/gender", body: { gender: "man" } }]);
    });
  });

  describe("reading", () => {
    it("says so while the answers are on their way", async () => {
      globalThis.fetch = jest.fn(() => new Promise(() => undefined)) as unknown as typeof fetch;
      await show();
      expect(screen.getByText("Loading…")).toBeTruthy();
    });

    it.each([
      ["the status", { statusFails: true }],
      ["the profile", { profileFails: true }],
    ])("says when %s could not be read, and Try again reads it", async (_, failing) => {
      fakeApi(failing);
      await show();
      expect(screen.getByText(FAILED_TO_LOAD)).toBeTruthy();
      await press(screen.getByRole("button", { name: /try again/i }));
      await waitFor(() => expect(selected("Woman")).toBe(true));
    });

    it("opens with nothing chosen for somebody whose gender did not save after the bank, and saves the one chosen (#922)", async () => {
      const { server } = fakeApi({ gender: null });
      const view = await show();
      expect(router.dismissTo).not.toHaveBeenCalled();
      for (const name of ["Woman", "Man", "Non-binary"]) expect(selected(name)).toBe(false);
      await choose("Man");
      await leaveAndGo(view);
      expect(server.gender).toBe("man");
    });

    it("saves nothing for somebody with no gender yet who leaves without choosing (#922)", async () => {
      const { server, writes } = fakeApi({ gender: null });
      const view = await show();
      await leaveAndGo(view);
      expect(writes).toEqual([]);
      expect(server.gender).toBeNull();
    });
  });

  it("cuts no text at the largest size, with everything on the screen at once", async () => {
    jest.spyOn(PixelRatio, "getFontScale").mockReturnValue(MAX_FONT_SCALE);
    fakeApi({ gender: "non_binary", nextChange: FROM });
    await show();
    expect(screen.getByText(WAITING)).toBeTruthy();
    expect(screen.getByText("Would you like to describe your gender in more detail?")).toBeTruthy();
    expect(hasCutText(screen.toJSON() as HostNode)).toBe(false);
  });

  it.each([
    [
      "fi-FI",
      "Sukupuoli",
      "Mies",
      `Muutit tätä äskettäin. Voit muuttaa sitä uudelleen ${WHEN("fi")}.`,
      "Sukupuolesi näkyy kortillasi. Jos muutat sitä, sinun täytyy odottaa ennen seuraavaa muutosta.",
    ],
    [
      "sv-FI",
      "Kön",
      "Man",
      `Du ändrade ditt svar nyligen. Du kan ändra det igen ${WHEN("sv")}.`,
      "Ditt kön syns på kortet. Om du ändrar det behöver du vänta ett tag innan du kan ändra det igen.",
    ],
  ])("speaks %s", async (tag, title, man, waiting, lead) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    fakeApi({ nextChange: FROM });
    await show();
    expect(screen.getByRole("heading", { name: title })).toBeTruthy();
    expect(screen.getByLabelText(title).props.accessibilityRole).toBe("radiogroup");
    expect(option(man)).toBeTruthy();
    expect(screen.getByText(waiting)).toBeTruthy();
    expect(screen.getByText(lead)).toBeTruthy();
  });
});
