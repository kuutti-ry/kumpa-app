import { LATER_FIELD_ORDER } from "@kuutti/schema";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import type * as React from "react";
import { StrictMode } from "react";
import { AccessibilityInfo, Platform } from "react-native";
import { saveSession } from "@/lib/session";
import { a11yProblems, type HostNode, nameOf, optionName, pressables } from "@/test/a11y";
import { FAILED_TO_LOAD } from "@/test/failed";
import { expectPinnedHeader } from "@/test/layout";
import { renderWithTheme, underProviders } from "@/test/render";
import { LaterFieldScreen, laterFieldsShown, laterProgress, screenOpen } from "./LaterFieldScreen";

/** What the page brought into sight; which part, and how a page scrolls, are FieldEditor's and reveal.scroll's tests. */
const mockReveal = jest.fn();
jest.mock("@/lib/reveal", () => {
  const actual = jest.requireActual<typeof import("@/lib/reveal")>("@/lib/reveal");
  return { ...actual, useReveal: () => ({ ...actual.useReveal(), reveal: mockReveal }) };
});
beforeEach(() => mockReveal.mockReset());

/** The names of the radio groups on the screen, each a plain view that a role query would leave out. */
const radioGroups = () =>
  screen.container
    .queryAll(
      (node) => typeof node.type === "string" && node.props.accessibilityRole === "radiogroup",
    )
    .map((node) => String(node.props.accessibilityLabel));

const { __router: router, __navigation: navigation } = jest.requireMock("expo-router") as {
  __router: { push: jest.Mock; replace: jest.Mock; back: jest.Mock; dismissTo: jest.Mock };
  __navigation: {
    dispatch: jest.Mock;
    setOptions: jest.Mock;
    emit: (name: string, event: unknown) => void;
  };
};
const settle = (ms = 30) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** The arrow, Android's back key or a pop of several screens, as the stack reports it. */
const leave = async () => {
  const event = { preventDefault: jest.fn(), data: { action: { type: "POP_TO" } } };
  await act(async () => {
    navigation.emit("beforeRemove", event);
    await settle();
  });
  return event;
};
const show = (ui: React.ReactElement) =>
  act(async () => {
    renderWithTheme(ui);
    await settle();
  });
const press = (element: ReturnType<typeof screen.getByRole>) =>
  act(async () => {
    fireEvent.press(element);
    await settle();
  });
const type = (element: ReturnType<typeof screen.getByLabelText>, text: string) =>
  act(async () => {
    fireEvent.changeText(element, text);
    await settle();
  });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const SPECIAL = "2026-10-draft-2";

type Profile = {
  displayName: string;
  bio: string | null;
  fields: Record<string, unknown>;
  prompts: { key: string; answer: string }[];
};

/** A tiny server for the profile: the later screens read it, "Continue" writes it whole. */
function fakeApi(profile: Profile | null = null) {
  const server = { profile };
  const puts: Profile[] = [];
  const response = () => ({
    profile: server.profile
      ? {
          ...server.profile,
          // The document echoes the consent row; the seeks step gave it, so anyone here has it.
          specialCategoryConsent: { version: SPECIAL, at: "2026-10-08T10:00:00.000Z" },
          updatedAt: "2026-10-08T10:00:00.000Z",
        }
      : null,
    completeness: { complete: false, missing: ["photos"] },
    home: null,
  });
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const path = new URL(request.url).pathname;
    if (path === "/profile" && request.method === "GET") return json(response());
    if (path === "/profile" && request.method === "PUT") {
      const body = (await request.json()) as Profile;
      puts.push(body);
      server.profile = body;
      return json(response());
    }
    return json({ error: { code: "not_found", message: "no", requestId: "r" } }, 404);
  }) as unknown as typeof fetch;
  return { server, puts };
}

const named = (fields: Record<string, unknown>): Profile => ({
  displayName: "Aino",
  bio: null,
  fields,
  prompts: [],
});

/** What a card needs, which onboarding asks of everybody and the later questions come to first. */
const NEEDED_FIRST = { height: 170, education: "kandi", languages: ["fi"] };

const checkA11y = () => {
  const found = pressables(screen.toJSON() as HostNode);
  expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
};

/** An answer that is a whole-width row by its word, chosen or not: the chosen one's name carries its mark. */
const answer = (name: string) =>
  screen.getByRole(/^(radio|checkbox)$/, { name: new RegExp(`^(✓ )?${name}$`) });
const checked = (name: string) => answer(name).props.accessibilityState?.checked;

beforeEach(async () => {
  router.push.mockReset();
  router.replace.mockReset();
  await saveSession({
    sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
    accessToken: token("access"),
    accessExpiresAt: "2030-01-01T00:15:00.000Z",
    refreshToken: `${token("family")}.${token("refresh")}`,
    refreshExpiresAt: "2030-04-01T00:00:00.000Z",
  });
});

describe("screenOpen", () => {
  it("keeps a screen open while its field or a companion that counts is unanswered (#239)", () => {
    expect(screenOpen({}, "smoking")).toBe(true);
    expect(screenOpen({ smoking: "never" }, "smoking")).toBe(true);
    expect(screenOpen({ nicotine: ["snus"] }, "smoking")).toBe(true);
    expect(screenOpen({ smoking: "never", nicotine: ["none"] }, "smoking")).toBe(false);
  });

  it("closes a screen whose companion is a setting or a free text once its own field is answered", () => {
    expect(screenOpen({ field: ["tech"] }, "field")).toBe(false);
    expect(screenOpen({ field: ["tech"], occupationTitle: "Nurse" }, "field")).toBe(false);
    expect(screenOpen({}, "status")).toBe(true);
    expect(screenOpen({ status: ["student"] }, "status")).toBe(false);
    expect(screenOpen({ hasKids: "no" }, "hasKids")).toBe(false);
  });

  it("closes the education's screen on the education alone: the school and the guild are no gap (#677)", () => {
    expect(screenOpen({}, "education")).toBe(true);
    expect(screenOpen({ education: "kandi" }, "education")).toBe(false);
    expect(screenOpen({ education: "kandi", university: ["laurea"] }, "education")).toBe(false);
    // A school named without the education still leaves the education to ask.
    expect(screenOpen({ university: ["laurea"], guild: ["laurea_lato"] }, "education")).toBe(true);
  });
});

describe("laterFieldsShown", () => {
  it("draws other nicotine alone once smoking is answered, and both while it is not (#616, #958)", () => {
    expect(laterFieldsShown({}, "smoking", false)).toEqual(["smoking", "nicotine"]);
    expect(laterFieldsShown({ smoking: "never" }, "smoking", false)).toEqual(["nicotine"]);
    expect(laterFieldsShown({ nicotine: ["snus"] }, "smoking", false)).toEqual([
      "smoking",
      "nicotine",
    ]);
    expect(laterFieldsShown({ smoking: "never", nicotine: ["none"] }, "smoking", false)).toEqual([
      "smoking",
      "nicotine",
    ]);
  });

  it("draws both halves on a screen opened for its one answer, and a setting or a free text with its field", () => {
    expect(laterFieldsShown({ smoking: "never" }, "smoking", true)).toEqual([
      "smoking",
      "nicotine",
    ]);
    // The field's screen holds the switch and the job title since study and work are one list (#863).
    expect(laterFieldsShown({ hideFromField: true }, "field", false)).toEqual([
      "field",
      "hideFromField",
      "occupationTitle",
    ]);
    expect(laterFieldsShown({}, "status", false)).toEqual(["status"]);
    expect(laterFieldsShown({ smoking: "never" }, "hasKids", false)).toEqual(["hasKids"]);
  });

  it.each([
    ["nothing answered", {}],
    ["the education answered", { education: "kandi" }],
    ["a school named and no education", { university: ["laurea"] }],
    ["all three answered", { education: "kandi", university: ["laurea"], guild: ["laurea_lato"] }],
  ])("draws the school and the guild beside the education, with %s (#677)", (_what, saved) => {
    for (const once of [false, true]) {
      expect(laterFieldsShown(saved, "education", once)).toEqual([
        "education",
        "university",
        "universityAbroad",
        "guild",
      ]);
    }
  });
});

/** The checkboxes that are answers: every one but the card's own, "Show on my card: …" (#863). */
const answerBoxes = () =>
  screen
    .queryAllByRole("checkbox")
    .filter((node) => !String(node.props.accessibilityLabel).startsWith("Show on my card:"));
/** A screen reader running: a number is a minus and a plus, not a slider (`usePlainButtons`, #861). */
const reader = (on: boolean) =>
  (AccessibilityInfo.isScreenReaderEnabled as jest.Mock).mockResolvedValue(on);
/** The count, which the dots draw and only a screen reader is told in words (the maintainer, 01/01/2027). */
const progress = (answered: number) => screen.getByLabelText(`${answered} of 16 answered`);
/** The questions whose dot is filled, by their place, and the long one's, this screen's own. */
const dots = () => {
  const drawn = screen.container
    .queryAll((node) => node.type === "View" && /\bh-\[7px\]/.test(String(node.props.className)))
    .map((node) => String(node.props.className));
  return {
    total: drawn.length,
    filled: drawn.flatMap((look, at) => (look.includes("bg-primary") ? [at + 1] : [])),
    long: drawn.flatMap((look, at) => (look.includes("w-[18px]") ? [at + 1] : [])),
  };
};
const cardBox = (field: string) =>
  screen.getByRole("checkbox", { name: `Show on my card: ${field}` });

beforeEach(() => reader(false));

describe("LaterFieldScreen", () => {
  it("asks the first unanswered field with the progress, skips without writing, and saves before moving on", async () => {
    const { puts } = fakeApi(named(NEEDED_FIRST));
    await show(<LaterFieldScreen field="religion" />);
    await waitFor(() => expect(screen.getByText("When you have a moment")).toBeTruthy());
    expect(progress(3).props.accessibilityLiveRegion).toBe("polite");
    expect(answer("Atheist")).toBeTruthy();
    checkA11y();
    await press(screen.getByRole("button", { name: "Skip" }));
    expect(router.push).toHaveBeenCalledWith("/profile/later/status");
    expect(puts).toEqual([]);
    await press(answer("Atheist"));
    await press(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({
      displayName: "Aino",
      fields: { ...NEEDED_FIRST, religion: "atheist" },
    });
    await waitFor(() => expect(router.push).toHaveBeenCalledTimes(2));
    expect(progress(4)).toBeTruthy();
  });

  it("draws a dot for each question, filled where it is answered, and the count in no words of its own (the maintainer, 01/01/2027)", async () => {
    // The fourth and the fifth, kids, were passed over; the sixth has a companion still to answer.
    fakeApi(named({ ...NEEDED_FIRST, smoking: "never" }));
    await show(<LaterFieldScreen field="religion" />);
    await waitFor(() => expect(progress(3)).toBeTruthy());
    const here = LATER_FIELD_ORDER.indexOf("religion") + 1;
    expect(dots()).toEqual({ total: 16, filled: [1, 2, 3, here], long: [here] });
    expect(screen.queryByText(/answered/)).toBeNull();
  });

  // The job title stands under the field of work, where the keyboard comes up.
  it("keeps the field typed into in sight above the keyboard, and a tap beside it counts", async () => {
    fakeApi(named({}));
    await show(<LaterFieldScreen field="field" />);
    await waitFor(() => expect(screen.getByLabelText("Job title")).toBeTruthy());
    const scroll = screen.container.queryAll((node) => node.type === "RCTScrollView")[0];
    expect(scroll?.props).toMatchObject({
      automaticallyAdjustKeyboardInsets: true,
      keyboardShouldPersistTaps: "handled",
    });
  });

  it("leaves the questions for the profile in one step from an arrow pinned above them, saving nothing", async () => {
    const { puts } = fakeApi(named({}));
    router.back.mockClear();
    router.dismissTo.mockClear();
    await show(<LaterFieldScreen field="hasKids" />);
    await waitFor(() => expect(screen.getByText("When you have a moment")).toBeTruthy());
    expectPinnedHeader("When you have a moment", "Back to your profile");
    await press(answer("Yes, living with me"));
    await press(screen.getByRole("button", { name: "Back to your profile" }));
    expect(router.dismissTo).toHaveBeenCalledWith("/profile");
    expect(router.back).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    expect(puts).toEqual([]);
  });

  it("asks before an answer not saved is left, and leaves only on the word", async () => {
    const { puts } = fakeApi(named({}));
    navigation.dispatch.mockClear();
    await show(<LaterFieldScreen field="hasKids" />);
    await waitFor(() => expect(screen.getByText("When you have a moment")).toBeTruthy());
    expect((await leave()).preventDefault).not.toHaveBeenCalled();
    await press(answer("Yes, living with me"));
    expect(navigation.setOptions.mock.lastCall?.[0]).toEqual({ gestureEnabled: false });

    expect((await leave()).preventDefault).toHaveBeenCalled();
    expect(screen.getByText("Leave without saving?")).toBeTruthy();
    await press(screen.getByRole("button", { name: "Keep editing" }));
    expect(navigation.dispatch).not.toHaveBeenCalled();

    await leave();
    await press(screen.getByRole("button", { name: "Leave without saving" }));
    expect(navigation.dispatch).toHaveBeenCalledWith({ type: "POP_TO" });
    expect(puts).toEqual([]);
    // Dropped: back to what is saved, so a screen a link left mounted holds nothing.
    expect(checked("Yes, living with me")).toBe(false);
  });

  describe("the one button at the foot (the maintainer, 01/01/2027)", () => {
    const waysOn = () =>
      screen
        .queryAllByRole("button", { name: /^(Skip|Continue|Ask me later)$/ })
        .map((way) => nameOf(way as unknown as HostNode));
    const look = (name: string) =>
      String(screen.getByRole("button", { name }).props.className).split(" ");

    it.each([
      ["one answer", "exercise", "Once a week"],
      ["an answer of several", "pets", "Dog"],
      ["the companion alone", "smoking", "Snus"],
    ])(
      "is a white Skip until there is %s, then Continue in colour, and Skip again without it",
      async (_what, field, word) => {
        const { puts } = fakeApi(named({}));
        await show(<LaterFieldScreen field={field} />);
        await waitFor(() => expect(answer(word)).toBeTruthy());
        expect(waysOn()).toEqual(["Skip"]);
        expect(look("Skip")).toContain("bg-card");
        await press(answer(word));
        expect(waysOn()).toEqual(["Continue"]);
        expect(look("Continue")).toContain("bg-primary");
        checkA11y();
        await press(answer(word));
        expect(waysOn()).toEqual(["Skip"]);
        // Nothing is held for the leaving to ask about.
        await press(screen.getByRole("button", { name: "Skip" }));
        expect((await leave()).preventDefault).not.toHaveBeenCalled();
        expect(router.push).toHaveBeenCalledTimes(1);
        expect(puts).toEqual([]);
      },
    );

    it("is Skip where the answer given before is not on the screen, and Continue where it is", async () => {
      fakeApi(named({ smoking: "never" }));
      await show(<LaterFieldScreen field="smoking" />);
      await waitFor(() => expect(answer("Snus")).toBeTruthy());
      expect(waysOn()).toEqual(["Skip"]);
      await show(<LaterFieldScreen field="smoking" once />);
      await waitFor(() => expect(answer("Never")).toBeTruthy());
      expect(waysOn()).toEqual(["Continue"]);
    });

    it("is Continue over an answer saved before, and saves that it was taken back", async () => {
      const { puts } = fakeApi(named({ pets: ["dog"] }));
      await show(<LaterFieldScreen field="pets" />);
      await waitFor(() => expect(checked("Dog")).toBe(true));
      expect(waysOn()).toEqual(["Continue"]);
      await press(answer("Dog"));
      expect(waysOn()).toEqual(["Continue"]);
      await press(screen.getByRole("button", { name: "Continue" }));
      expect(puts).toEqual([expect.objectContaining({ fields: {} })]);
      expect(router.push).toHaveBeenCalledWith("/account/email");
    });

    it.each([
      ["en-US", "Skip", "Continue"],
      ["fi-FI", "Ohita", "Jatka"],
      ["sv-FI", "Hoppa över", "Fortsätt"],
    ])("says so in %s", async (languageTag, skip, onward) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
      try {
        fakeApi(named({}));
        await show(<LaterFieldScreen field="hasKids" />);
        await waitFor(() => expect(screen.getByRole("button", { name: skip })).toBeTruthy());
        expect(screen.queryByRole("button", { name: onward })).toBeNull();
        await press(screen.getAllByRole("radio")[0] as ReturnType<typeof screen.getByRole>);
        expect(screen.getByRole("button", { name: onward })).toBeTruthy();
        expect(screen.queryByRole("button", { name: skip })).toBeNull();
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });
  });

  it("saves a Hide on Continue, with the answer or before there is one (#515)", async () => {
    const { puts } = fakeApi(named({}));
    await show(<LaterFieldScreen field="hasKids" />);
    await waitFor(() => expect(screen.getByText("When you have a moment")).toBeTruthy());
    await press(cardBox("Kids"));
    // Something to save, though no answer: Skip would drop it unsaid.
    expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();
    await press(answer("Yes, living with me"));
    await press(screen.getByRole("button", { name: "Continue" }));
    expect(puts).toMatchObject([
      {
        fields: { hasKids: "yes_with_me" },
        // With those that start off the card (#958, #960).
        hiddenFields: ["religion", "politics", "education", "nicotine", "hasKids"],
      },
    ]);
    checkA11y();
  });

  // Nobody who had a profile before #958 is asked these anywhere else: a card without them is shown.
  it.each([
    ["kids", NEEDED_FIRST, "hasKids"],
    ["wanting them", { ...NEEDED_FIRST, hasKids: "prefer_not_to_say" }, "wantsKids"],
    ["smoking", { ...NEEDED_FIRST, hasKids: "no", wantsKids: "not_sure" }, "smoking"],
    [
      "the hobbies, with smoking not told",
      {
        ...NEEDED_FIRST,
        hasKids: "no",
        wantsKids: "want",
        smoking: "prefer_not_to_say",
        nicotine: ["vaping"],
      },
      "hobbies",
    ],
  ])(
    "lands on the first unanswered field when the first one is answered already: %s",
    async (_what, answers, field) => {
      fakeApi(named(answers));
      await show(<LaterFieldScreen field="height" />);
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith(`/profile/later/${field}`));
    },
  );

  it("moves on past answered fields, to the next one without an answer", async () => {
    fakeApi(named({ status: ["at_work"], field: ["tech"] }));
    await show(<LaterFieldScreen field="religion" />);
    await waitFor(() => expect(progress(2)).toBeTruthy());
    expect(router.replace).not.toHaveBeenCalled();
    await press(screen.getByRole("button", { name: "Skip" }));
    expect(router.push).toHaveBeenCalledWith("/profile/later/drinking");
  });

  it("asks other nicotine of someone whose smoking was answered before it existed (#239)", async () => {
    // Sanna's history: smoking answered, no other nicotine.
    const history = { ...NEEDED_FIRST, hasKids: "no", wantsKids: "want", smoking: "never" };
    fakeApi(named(history));
    await show(<LaterFieldScreen field="height" />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/profile/later/smoking"));
    expect(laterProgress(history)).toEqual({ answered: 5, total: 16 });
  });

  it.each([
    [
      "en-US",
      ["Smoking", "Pick the one closest to you. Vapes, snus and pouches come next."],
      ["Other nicotine", "Pick what you use."],
    ],
    [
      "fi-FI",
      [
        "Tupakointi",
        "Valitse sinua lähin vaihtoehto. Sähkötupakasta, nuuskasta ja nikotiinipusseista kysytään seuraavaksi.",
      ],
      ["Muu nikotiini", "Valitse, mitä käytät."],
    ],
    [
      "sv-FI",
      [
        "Rökning",
        "Välj det som stämmer bäst på dig. E-cigaretter, snus och nikotinpåsar kommer härnäst.",
      ],
      ["Annat nikotin", "Välj vad du använder."],
    ],
  ])(
    "says under each question how to fill it in, and nothing over the first, in %s (#958)",
    async (tag, ...questions) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        fakeApi(named({ ...NEEDED_FIRST, hasKids: "no", wantsKids: "want" }));
        await show(<LaterFieldScreen field="smoking" />);
        for (const [name = "", caption = ""] of questions) {
          expect(screen.getByText(name)).toBeTruthy();
          expect(screen.getByText(caption)).toBeTruthy();
        }
        const said = JSON.stringify(screen.toJSON());
        expect(said.indexOf(questions[0]?.[1] ?? "")).toBeLessThan(
          said.indexOf(questions[1]?.[0] ?? ""),
        );
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    },
  );

  describe("what it draws the answers as (#581)", () => {
    it("one answer as radios, in a group the question names", async () => {
      fakeApi(named({}));
      await show(<LaterFieldScreen field="exercise" />);
      await waitFor(() => expect(answer("Once a week")).toBeTruthy());
      expect(screen.getByLabelText("Exercise").props.accessibilityRole).toBe("radiogroup");
      expect(screen.getAllByRole("radio")).toHaveLength(5);
      expect(screen.queryByRole("button", { name: "Once a week" })).toBeNull();
      checkA11y();
    });

    it("several answers as checkboxes", async () => {
      fakeApi(named({}));
      await show(<LaterFieldScreen field="pets" />);
      await waitFor(() => expect(answer("Dog")).toBeTruthy());
      expect(answerBoxes()).toHaveLength(5);
      expect(radioGroups()).toEqual([]);
      checkA11y();
    });

    it("a companion on the same screen, each by its own kind", async () => {
      fakeApi(named({}));
      await show(<LaterFieldScreen field="smoking" />);
      await waitFor(() => expect(answer("Never")).toBeTruthy());
      expect(screen.getAllByRole("radio")).toHaveLength(6);
      expect(answerBoxes()).toHaveLength(4);
    });

    it.each([
      ["the parties", "politics", "Greens", "checkbox"],
      ["the star signs", "zodiac", "Corgi", "radio"],
      ["the languages", "languages", "Finnish", "checkbox"],
    ] as const)("a long list as what its marks show, %s", async (_what, field, word, role) => {
      fakeApi(named({}));
      await show(<LaterFieldScreen field={field} />);
      await waitFor(() => expect(screen.getByRole(role, { name: word })).toBeTruthy());
      expect(screen.queryByRole("button", { name: word })).toBeNull();
      expect(role === "radio" ? answerBoxes() : screen.queryAllByRole("radio")).toEqual([]);
    });
  });

  it("adapts the wants-kids texts to the kids answer", async () => {
    fakeApi(named({ hasKids: "yes_with_me" }));
    await show(<LaterFieldScreen field="wantsKids" />);
    await waitFor(() => expect(screen.getByText("Want more")).toBeTruthy());
    expect(screen.getByText("No more")).toBeTruthy();
    expect(screen.getByText("Haven't decided yet")).toBeTruthy();
    expect(screen.queryByText("Want kids")).toBeNull();
    expect(laterProgress({ hasKids: "yes_with_me" })).toEqual({ answered: 1, total: 16 });
  });

  it("asks an article 9 field with no note or switch of its own, and saves the answer without a consent of its own", async () => {
    const { puts } = fakeApi(named({}));
    await show(<LaterFieldScreen field="politics" />);
    await waitFor(() => expect(screen.getByText("Greens")).toBeTruthy());
    // No second switch (#204) and no note (#239): the consent was given at the seeks step; Settings is the one place for it.
    expect(screen.queryByLabelText("Sensitive answers")).toBeNull();
    expect(screen.queryByText(/withdraw it in Settings/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
    checkA11y();
    await press(answer("Greens"));
    await press(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({ fields: { politics: ["vihr"] } });
    expect(puts[0]).not.toHaveProperty("specialCategoryConsent");
    expect(router.push).toHaveBeenCalledWith("/profile/later/exercise");
  });

  it("brings a long list ten at a time, with nothing to type into (the maintainer, 28/12/2026)", async () => {
    fakeApi(named({}));
    await show(<LaterFieldScreen field="languages" />);
    await waitFor(() => expect(answerBoxes()).toHaveLength(10));
    expect(screen.queryByText("German")).toBeNull();
    await press(screen.getByRole("button", { name: "Show more" }));
    expect(answerBoxes()).toHaveLength(20);
    await press(screen.getByRole("button", { name: "Show more" }));
    expect(answerBoxes()).toHaveLength(30);
    expect(screen.getByText("German")).toBeTruthy();
    expect(screen.container.queryAll((node) => node.type === "TextInput")).toEqual([]);
    checkA11y();
  });

  it("opens one group of the hobbies at a time, and keeps the companion of a field on its screen", async () => {
    fakeApi(named({}));
    await show(<LaterFieldScreen field="hobbies" />);
    await waitFor(() => expect(screen.getByText("Outdoors")).toBeTruthy());
    expect(answerBoxes().map((box) => box.props.accessibilityLabel)).toEqual(["Something else"]);
    await press(screen.getByRole("button", { name: "Outdoors" }));
    expect(answer("Hiking")).toBeTruthy();
    await press(screen.getByRole("button", { name: "Sports and wellbeing" }));
    expect(answer("Yoga")).toBeTruthy();
    expect(screen.queryByText("Hiking")).toBeNull();
    checkA11y();
    const { unmount } = await act(async () => {
      const rendered = renderWithTheme(<LaterFieldScreen field="field" />);
      await settle();
      return rendered;
    });
    await waitFor(() => expect(screen.getByText("Hide me from people in my field")).toBeTruthy());
    unmount();
  });

  it("asks only other nicotine of someone whose smoking was answered before it existed, and keeps the smoking answer (#616)", async () => {
    const { puts } = fakeApi(named({ smoking: "never" }));
    await show(<LaterFieldScreen field="smoking" />);
    await waitFor(() => expect(screen.getByText("Other nicotine")).toBeTruthy());
    // Smoking's answers are radios, other nicotine's checkboxes (#581): none of smoking's is drawn.
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    expect(answerBoxes()).toHaveLength(4);
    checkA11y();
    await press(answer("Snus"));
    // Answered on the screen, nothing comes back or goes: the screen reads the stored document.
    expect(answer("Snus")).toBeTruthy();
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    await press(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({ fields: { smoking: "never", nicotine: ["snus"] } });
  });

  it("asks smoking above other nicotine of someone who answered the second alone (#958)", async () => {
    // Who had vaping for smoking has it under other nicotine since migration 0033.
    fakeApi(named({ nicotine: ["vaping"] }));
    await show(<LaterFieldScreen field="smoking" />);
    await waitFor(() => expect(answer("Never")).toBeTruthy());
    expect(screen.getAllByRole("radio")).toHaveLength(6);
    expect(answer("Vaping")).toBeChecked();
  });

  it("asks other nicotine on the smoking screen, and saves both with one press (#239)", async () => {
    const { puts } = fakeApi(named({}));
    await show(<LaterFieldScreen field="smoking" />);
    await waitFor(() => expect(screen.getByText("Other nicotine")).toBeTruthy());
    checkA11y();
    await press(answer("Quitting"));
    // Smoking answered on the screen stays there beside other nicotine (#616).
    expect(screen.getAllByRole("radio")).toHaveLength(6);
    await press(answer("Vaping"));
    await press(answer("Snus"));
    await press(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({
      fields: { smoking: "quitting", nicotine: ["vaping", "snus"] },
    });
  });

  describe("the school and the guild, beside the education (#677)", () => {
    const school = (name: string) => screen.getByRole("checkbox", { name: optionName(name) });

    it("asks the school once there is a level, the guild once a school is named, and saves all three with one press", async () => {
      const { puts } = fakeApi(named({}));
      await show(<LaterFieldScreen field="education" />);
      await waitFor(() => expect(answer("Master's or YAMK")).toBeTruthy());
      // The education is its screen's one counted answer, as rows, five levels since #863; the schools are chips.
      expect(screen.getAllByRole("radio").map((row) => row.props.accessibilityLabel)).toEqual([
        "Comprehensive school",
        "Upper secondary or vocational school",
        "Bachelor's or AMK",
        "Master's or YAMK",
        "Doctorate",
      ]);
      expect(screen.queryByText("School")).toBeNull();
      await press(answer("Master's or YAMK"));
      expect(screen.getByText("School")).toBeTruthy();
      expect(school("Aalto University")).toBeTruthy();
      expect(screen.queryByText("Guild or student association")).toBeNull();
      expect(screen.queryByRole("button", { name: "Fyysikkokilta (FK)" })).toBeNull();
      await press(school("Aalto University"));
      expect(screen.getByText("Guild or student association")).toBeTruthy();
      checkA11y();
      // The guilds' own list comes ten at a time too, under the schools'.
      const more = () => screen.queryAllByRole("button", { name: "Show more" });
      while (screen.queryByRole("checkbox", { name: "Fyysikkokilta (FK)" }) === null) {
        await press(more().at(-1) as ReturnType<typeof screen.getByRole>);
      }
      await press(school("Fyysikkokilta (FK)"));
      await press(screen.getByRole("button", { name: "Continue" }));
      await waitFor(() => expect(puts).toHaveLength(1));
      expect(puts[0]?.fields).toEqual({
        education: "maisteri",
        university: ["aalto"],
        guild: ["aalto_fyysikkokilta"],
      });
    });

    it("counts the screen done with the education alone, and still sixteen screens", async () => {
      fakeApi(named({ education: "kandi" }));
      await show(<LaterFieldScreen field="hasKids" />);
      await waitFor(() => expect(progress(1)).toBeTruthy());
      expect(laterProgress({ university: ["laurea"], guild: ["laurea_lato"] })).toEqual({
        answered: 0,
        total: 16,
      });
    });

    it("takes the guild back with its school on the screen, and saves neither", async () => {
      const { puts } = fakeApi(
        named({ education: "kandi", university: ["aalto"], guild: ["aalto_fyysikkokilta"] }),
      );
      await show(<LaterFieldScreen field="education" once />);
      await waitFor(() => expect(school("Fyysikkokilta (FK)")).toBeTruthy());
      await press(school("Aalto University"));
      expect(screen.queryByText("Guild or student association")).toBeNull();
      await press(screen.getByRole("button", { name: "Continue" }));
      await waitFor(() => expect(puts).toHaveLength(1));
      expect(puts[0]?.fields).toEqual({ education: "kandi" });
    });

    it("asks after upper secondary school for the vocational schools alone, and after comprehensive school for none (the maintainer, 01/01/2027)", async () => {
      const { puts } = fakeApi(named({}));
      await show(<LaterFieldScreen field="education" />);
      await waitFor(() => expect(answer("Comprehensive school")).toBeTruthy());
      await press(answer("Upper secondary or vocational school"));
      expect(screen.queryByRole("checkbox", { name: optionName("Aalto University") })).toBeNull();
      await press(school("Stadin ammattiopisto"));
      for (let more = true; more; more = screen.queryByText("Show more") !== null) {
        await press(screen.getByRole("button", { name: "Show more" }));
      }
      expect(school("Another vocational school")).toBeTruthy();
      expect(screen.queryByRole("checkbox", { name: optionName("Aalto University") })).toBeNull();
      await press(answer("Comprehensive school"));
      expect(screen.queryByText("School")).toBeNull();
      await press(screen.getByRole("button", { name: "Continue" }));
      await waitFor(() => expect(puts).toHaveLength(1));
      expect(puts[0]?.fields).toEqual({ education: "peruskoulu" });
    });

    it("brings the school into sight as a level leads to it, and nothing as it opens with one (the maintainer, 01/01/2027)", async () => {
      fakeApi(named({}));
      await show(<LaterFieldScreen field="education" />);
      await waitFor(() => expect(answer("Doctorate")).toBeTruthy());
      expect(mockReveal).not.toHaveBeenCalled();
      await press(answer("Doctorate"));
      await waitFor(() => expect(mockReveal).toHaveBeenCalledTimes(1));

      mockReveal.mockReset();
      fakeApi(named({ education: "tohtori", university: ["aalto"] }));
      await show(<LaterFieldScreen field="education" once />);
      await waitFor(() => expect(school("Aalto University")).toBeTruthy());
      expect(mockReveal).not.toHaveBeenCalled();
    });
  });

  it("takes the height from its wheel, in centimetres, and never takes it back", async () => {
    const { puts } = fakeApi(named({}));
    await show(<LaterFieldScreen field="height" />);
    const wheel = () => screen.getByRole("adjustable", { name: "Height" });
    await waitFor(() => expect(wheel()).toBeTruthy());
    expect(wheel().props.accessibilityValue).toMatchObject({ text: "No answer yet" });
    const turn = (actionName: string) =>
      act(async () => {
        fireEvent(wheel(), "accessibilityAction", { nativeEvent: { actionName } });
        await settle();
      });
    // From the average it stands at, which is no answer until it is moved.
    await turn("increment");
    await turn("increment");
    expect(wheel().props.accessibilityValue).toMatchObject({ text: "172\u00a0cm" });
    await press(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]?.fields).toEqual({ height: 172 });
    // A card needs it (the maintainer, 28/12/2026).
    expect(screen.queryByRole("button", { name: "Clear the answer" })).toBeNull();
  });

  it("leads from the last field to the e-mail, and from an unknown one to the first", async () => {
    fakeApi(named({}));
    await show(<LaterFieldScreen field="pets" />);
    await waitFor(() => expect(screen.getByText("Dog")).toBeTruthy());
    await press(screen.getByRole("button", { name: "Skip" }));
    expect(router.push).toHaveBeenCalledWith("/account/email");
    const { unmount } = await act(async () => {
      const rendered = renderWithTheme(<LaterFieldScreen field="nope" />);
      await settle();
      return rendered;
    });
    expect(router.replace).toHaveBeenCalledWith("/profile/later/height");
    unmount();
  });

  const ALL_ANSWERED = {
    hasKids: "no",
    wantsKids: "want",
    smoking: "never",
    languages: ["fi"],
    education: "kandi",
    drinking: "never",
    drugsAttitude: "not_for_me",
    hobbies: ["yoga"],
    height: 170,
    exercise: "once_a_week",
    pets: ["dog"],
    status: ["at_work"],
    field: ["tech"],
    politics: ["kok"],
    religion: "atheist",
    zodiac: "aries",
    nicotine: ["snus"],
  };

  it("stays on the first field when every later field is answered, and leads on to the e-mail", async () => {
    fakeApi(named(ALL_ANSWERED));
    await show(<LaterFieldScreen field="height" />);
    await waitFor(() => expect(progress(16)).toBeTruthy());
    expect(router.replace).not.toHaveBeenCalled();
    await press(screen.getByRole("button", { name: "Continue" }));
    expect(router.push).toHaveBeenCalledWith("/account/email");
  });

  it("says when the profile could not be loaded and tries again on request", async () => {
    let failing = true;
    globalThis.fetch = jest.fn(async () =>
      failing
        ? json({ error: { code: "internal_error", message: "x", requestId: "r" } }, 500)
        : json({ profile: null, completeness: { complete: false, missing: [] }, home: null }),
    ) as unknown as typeof fetch;
    await show(<LaterFieldScreen field="smoking" />);
    expect(screen.getByText(FAILED_TO_LOAD)).toBeTruthy();
    // Why, in words: the API answered 500.
    expect(
      screen.getByText("There’s a problem with Kumpa’s server. Try again in a moment."),
    ).toBeTruthy();
    failing = false;
    await press(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByText("When you have a moment")).toBeTruthy());
  });

  /** The profile read as usual; a save waits for the test, or is refused with a code. */
  function refusingSaves(code: string | null, saved: Record<string, unknown> = {}) {
    fakeApi(named(saved));
    const reads = globalThis.fetch;
    let answer: ((response: Response) => void) | undefined;
    globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      if (request.method !== "PUT") return reads(input, init);
      if (code) return json({ error: { code, message: "x", requestId: "r" } }, 400);
      return new Promise<Response>((resolve) => {
        answer = resolve;
      });
    }) as unknown as typeof fetch;
    return { answer: (response: Response) => answer?.(response) };
  }

  it("says a contact detail is not allowed yet as it is typed, and Continue waits until it is gone", async () => {
    const { puts } = fakeApi(named({}));
    await show(<LaterFieldScreen field="field" />);
    await waitFor(() => expect(screen.getByLabelText("Job title")).toBeTruthy());
    await type(screen.getByLabelText("Job title"), "aino@example.test");
    expect(screen.getByText(/Remove any e-mail addresses, links/)).toBeTruthy();
    const onward = () => screen.getByRole("button", { name: "Continue" });
    expect(onward().props.accessibilityState?.disabled).toBe(true);
    await press(onward());
    expect(puts).toEqual([]);
    checkA11y();
    await type(screen.getByLabelText("Job title"), "Nurse");
    expect(screen.queryByText(/Remove any e-mail addresses, links/)).toBeNull();
    await press(onward());
    expect(puts).toMatchObject([{ fields: { occupationTitle: "Nurse" } }]);
  });

  it("stays on a save the API refuses for a text the phone let through, and says why", async () => {
    refusingSaves("text_contact_details");
    await show(<LaterFieldScreen field="field" />);
    await waitFor(() => expect(screen.getByLabelText("Job title")).toBeTruthy());
    await type(screen.getByLabelText("Job title"), "Nurse");
    await press(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText(/Remove any e-mail addresses, links/)).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });

  it("gives any other refusal the generic line", async () => {
    refusingSaves("validation_failed");
    await show(<LaterFieldScreen field="smoking" />);
    await waitFor(() => expect(screen.getByText("When you have a moment")).toBeTruthy());
    await press(answer("Never"));
    await press(screen.getByRole("button", { name: "Continue" }));
    expect(
      screen.getByText("We couldn’t save your changes. Check your answers and try again."),
    ).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });

  describe("what it says as it saves (#581)", () => {
    afterEach(() => jest.restoreAllMocks());

    it.each([
      ["ios", "announceForAccessibilityWithOptions", [["Saving…", { queue: true }]]],
      ["android", "announceForAccessibility", [["Saving…"]]],
    ] as const)(
      "says it is saving aloud on %s, with no line that pushes the buttons down, once for a press",
      async (os, call, heard) => {
        jest.replaceProperty(Platform, "OS", os);
        const said = jest.spyOn(AccessibilityInfo, call).mockClear();
        const server = refusingSaves(null);
        await show(<LaterFieldScreen field="smoking" />);
        await waitFor(() => expect(answer("Never")).toBeTruthy());
        await press(answer("Never"));
        expect(said).not.toHaveBeenCalled();
        await press(screen.getByRole("button", { name: "Continue" }));
        expect(said.mock.calls).toEqual(heard);
        expect(screen.queryByText("Saving…")).toBeNull();
        // Answered, as the next test's read waits for a save on its way.
        await act(async () => {
          server.answer(
            json({
              profile: {
                ...named({ smoking: "never" }),
                specialCategoryConsent: null,
                updatedAt: "2026-10-08T10:00:00.000Z",
              },
              completeness: { complete: false, missing: ["photos"] },
              home: null,
            }),
          );
          await settle();
        });
      },
    );

    it("says nothing on Skip, which saves nothing", async () => {
      const said = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockClear();
      fakeApi(named({}));
      await show(<LaterFieldScreen field="smoking" />);
      await waitFor(() => expect(answer("Never")).toBeTruthy());
      await press(screen.getByRole("button", { name: "Skip" }));
      expect(said).not.toHaveBeenCalled();
    });
  });

  it("holds the button while it saves", async () => {
    const server = refusingSaves(null);
    await show(<LaterFieldScreen field="smoking" />);
    await waitFor(() => expect(screen.getByText("When you have a moment")).toBeTruthy());
    await press(answer("Never"));
    await press(screen.getByRole("button", { name: "Continue" }));
    const held = screen.getByRole("button", { name: "Continue" });
    expect(held.props.accessibilityState?.disabled).toBe(true);
    await act(async () => {
      server.answer(
        json({
          profile: {
            ...named({ smoking: "never" }),
            specialCategoryConsent: null,
            updatedAt: "2026-10-08T10:00:00.000Z",
          },
          completeness: { complete: false, missing: ["photos"] },
          home: null,
        }),
      );
      await settle();
    });
    expect(router.push).toHaveBeenCalledWith("/profile/later/hobbies");
  });

  /**
   * Continue over an answer given before, then away by the arrow with the save on
   * its way (#542): the stack takes the screen at once, and the save lands after it.
   */
  async function leftWhileSaving(ui: React.ReactElement, arrow: string) {
    const server = refusingSaves(null, { smoking: "never", nicotine: ["none"] });
    const { unmount } = await act(async () => {
      const rendered = renderWithTheme(ui);
      await settle();
      return rendered;
    });
    await waitFor(() => expect(screen.getByText("When you have a moment")).toBeTruthy());
    await press(screen.getByRole("button", { name: "Continue" }));
    await press(screen.getByRole("button", { name: arrow }));
    await act(async () => {
      unmount();
      await settle();
    });
    await act(async () => {
      server.answer(
        json({
          profile: {
            ...named({ smoking: "never", nicotine: ["none"] }),
            specialCategoryConsent: null,
            updatedAt: "2026-10-08T10:00:00.000Z",
          },
          completeness: { complete: false, missing: ["photos"] },
          home: null,
        }),
      );
      await settle();
    });
  }

  it("moves on to no next question when it was left while its save was on the way", async () => {
    router.dismissTo.mockClear();
    await leftWhileSaving(<LaterFieldScreen field="smoking" />, "Back to your profile");
    expect(router.dismissTo).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
  });

  // The second run of the effects comes after their cleanup, which marked the screen left.
  it("still moves on after a save once StrictMode has run the effects twice", async () => {
    const { puts } = fakeApi(named({}));
    // Around the root: below the providers, the effects run once.
    await act(async () => {
      render(underProviders(<LaterFieldScreen field="hasKids" />), { wrapper: StrictMode });
      await settle();
    });
    await waitFor(() => expect(screen.getByText("When you have a moment")).toBeTruthy());
    await press(answer("No kids"));
    await press(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/profile/later/wantsKids"));
  });

  describe("opened for its one answer (#542)", () => {
    const SAVE = "Continue";
    const SKIP = "Skip";
    const ARROW = "Back to your deal-breakers";
    const ASKED = "Leave without saving?";
    const button = (name: string) => screen.getByRole("button", { name });
    /** An answer, by its word: a row of a short list, a chip of a long one (the star signs). */
    const either = (name: string) =>
      screen.getByRole(/^(radio|checkbox|button)$/, { name: new RegExp(`^(✓ )?${name}$`) });

    /**
     * The stack as `router.back` drives it: `beforeRemove` in the same tick, ahead
     * of any render, so a screen that still thinks itself unsaved is caught at it.
     * `popped` is each leaving, with how many saves had landed by then.
     */
    function popping(puts: Profile[] = []) {
      const popped: { saved: number; preventDefault: jest.Mock }[] = [];
      router.back.mockImplementation(() => {
        const event = {
          saved: puts.length,
          preventDefault: jest.fn(),
          data: { action: { type: "GO_BACK" } },
        };
        popped.push(event);
        navigation.emit("beforeRemove", event);
      });
      return popped;
    }

    beforeEach(() => {
      router.dismissTo.mockClear();
    });
    afterEach(() => {
      router.back.mockReset();
    });

    it("goes back to what opened it from the arrow, never out to the profile, saving nothing", async () => {
      const { puts } = fakeApi(named({}));
      const popped = popping(puts);
      await show(<LaterFieldScreen field="hasKids" once />);
      await waitFor(() => expect(screen.getByText("When you have a moment")).toBeTruthy());
      await press(button(ARROW));
      expect(popped).toHaveLength(1);
      expect(popped[0]?.preventDefault).not.toHaveBeenCalled();
      expect(router.dismissTo).not.toHaveBeenCalled();
      expect(router.push).not.toHaveBeenCalled();
      expect(puts).toEqual([]);
    });

    it("draws smoking beside other nicotine, the reason it was opened (#616)", async () => {
      fakeApi(named({ smoking: "never" }));
      await show(<LaterFieldScreen field="smoking" once />);
      await waitFor(() => expect(screen.getByText("Other nicotine")).toBeTruthy());
      expect(screen.getAllByRole("radio")).toHaveLength(6);
      expect(answerBoxes()).toHaveLength(4);
    });

    it("still asks before the arrow leaves an answer not saved", async () => {
      const { puts } = fakeApi(named({}));
      const popped = popping(puts);
      await show(<LaterFieldScreen field="hasKids" once />);
      await waitFor(() => expect(screen.getByText("When you have a moment")).toBeTruthy());
      await press(answer("Yes, living with me"));
      await press(button(ARROW));
      expect(popped[0]?.preventDefault).toHaveBeenCalled();
      expect(screen.getByText(ASKED)).toBeTruthy();
      expect(puts).toEqual([]);
    });

    it.each([
      ["the first question", "hasKids", "No kids", { hasKids: "no" }],
      ["a question with a companion", "smoking", "Sometimes", { smoking: "sometimes" }],
      ["the last question", "pets", "Dog", { pets: ["dog"] }],
    ])(
      "saves %s, then goes back with nothing asked, on to no other screen",
      async (_what, field, word, fields) => {
        const { puts } = fakeApi(named({}));
        const popped = popping(puts);
        await show(<LaterFieldScreen field={field} once />);
        await waitFor(() => expect(either(word)).toBeTruthy());
        await press(either(word));
        await press(button(SAVE));
        await waitFor(() => expect(popped).toHaveLength(1));
        expect(puts).toEqual([expect.objectContaining({ fields })]);
        // The save first: back on the deal-breakers, the row reads what was stored.
        expect(popped[0]?.saved).toBe(1);
        expect(popped[0]?.preventDefault).not.toHaveBeenCalled();
        expect(screen.queryByText(ASKED)).toBeNull();
        expect(router.push).not.toHaveBeenCalled();
        expect(router.replace).not.toHaveBeenCalled();
        expect(router.dismissTo).not.toHaveBeenCalled();
      },
    );

    it("pops once when it was left while its save was on the way: a second pop would take what opened it", async () => {
      const popped = popping();
      await leftWhileSaving(<LaterFieldScreen field="smoking" once />, ARROW);
      expect(popped).toHaveLength(1);
      expect(popped[0]?.preventDefault).not.toHaveBeenCalled();
      expect(router.push).not.toHaveBeenCalled();
    });

    it("stays on a refused save, with the reason and the answer, and still asks before it is left", async () => {
      refusingSaves("validation_failed");
      const popped = popping();
      await show(<LaterFieldScreen field="smoking" once />);
      await waitFor(() => expect(screen.getByText("When you have a moment")).toBeTruthy());
      await press(answer("Never"));
      await press(button(SAVE));
      expect(
        screen.getByText("We couldn’t save your changes. Check your answers and try again."),
      ).toBeTruthy();
      expect(popped).toEqual([]);
      expect(router.push).not.toHaveBeenCalled();
      expect(checked("Never")).toBe(true);
      expect((await leave()).preventDefault).toHaveBeenCalled();
      expect(screen.getByText(ASKED)).toBeTruthy();
    });

    it("writes nothing on Skip and goes back with nothing asked", async () => {
      const { puts } = fakeApi(named({}));
      const popped = popping(puts);
      await show(<LaterFieldScreen field="hasKids" once />);
      await waitFor(() => expect(screen.getByText("When you have a moment")).toBeTruthy());
      await press(button(SKIP));
      expect(popped).toHaveLength(1);
      expect(popped[0]?.preventDefault).not.toHaveBeenCalled();
      expect(screen.queryByText(ASKED)).toBeNull();
      expect(puts).toEqual([]);
      expect(router.push).not.toHaveBeenCalled();
    });

    it("stays on the first field when it is answered already: the person came for this one", async () => {
      fakeApi(named({ hasKids: "no" }));
      await show(<LaterFieldScreen field="hasKids" once />);
      await waitFor(() => expect(screen.getByText("When you have a moment")).toBeTruthy());
      await waitFor(() => expect(checked("No kids")).toBe(true));
      expect(router.replace).not.toHaveBeenCalled();
    });

    it("goes back from the last field with every other answered too, never to the e-mail", async () => {
      const { puts } = fakeApi(named(ALL_ANSWERED));
      const popped = popping(puts);
      await show(<LaterFieldScreen field="pets" once />);
      await waitFor(() => expect(progress(16)).toBeTruthy());
      await press(button(SAVE));
      expect(popped).toHaveLength(1);
      expect(router.push).not.toHaveBeenCalled();
    });
  });
});
