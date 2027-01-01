import {
  type HomeSummary,
  LATER_FIELD_ORDER,
  PROFILE_FIELDS,
  type ProfileFieldKey,
} from "@kuutti/schema";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import type * as React from "react";
import { saveSession } from "@/lib/session";
import { a11yProblems, type HostNode, pressables } from "@/test/a11y";
import { FAILED_TO_LOAD } from "@/test/failed";
import { expectPinnedHeader } from "@/test/layout";
import { renderWithTheme } from "@/test/render";
import { ProfileScreen } from "./ProfileScreen";

/** A valid answer to any field of the registry, for a document that answers everything. */
function answerOf(key: ProfileFieldKey): unknown {
  const spec = PROFILE_FIELDS[key];
  if (spec.kind === "single") return spec.options[0];
  if (spec.kind === "multi") return [spec.options[0]];
  if (spec.kind === "number") return spec.min;
  if (spec.kind === "text") return "x";
  return true;
}

const NEEDED = "Required";
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 10));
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

const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

type Document = {
  displayName?: string;
  bio?: string | null;
  fields?: Record<string, unknown>;
  prompts?: Array<{ key: string; answer: string }>;
};

const approved = (n: number) => ({
  id: `0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a${n.toString(16).padStart(2, "0")}`,
  blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
  width: 1600,
  height: 1200,
  state: "approved",
  rejectionReason: null,
  appealable: false,
  position: n - 1,
  createdAt: "2026-09-25T12:00:00.000Z",
});

/**
 * GET /profile answering each read with the next list of what is missing, the
 * last one again after that; `document` the stored profile (none by
 * default); `photos` the photo list's photos (none by default), or "failing"
 * for a list that cannot be read; `home` the person's home (none by default);
 * `gender` the status's gender, or "failing" for a status that cannot be read;
 * `voice` the voice answer (none by default), or "failing" the same way.
 */
function fakeApi(
  missingByRead: string[][],
  {
    document,
    photos = [],
    home = null,
    gender = "woman",
    voice = null,
  }: {
    document?: Document;
    photos?: ReturnType<typeof approved>[] | "failing";
    home?: HomeSummary | null;
    gender?: string | (() => string) | "failing";
    voice?: object | null | "failing";
  } = {},
) {
  let reads = 0;
  let photoReads = 0;
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const path = new URL(request.url).pathname;
    if (path === "/profile" && request.method === "GET") {
      const missing = missingByRead[Math.min(reads, missingByRead.length - 1)] ?? [];
      reads += 1;
      return json({
        profile: document
          ? {
              displayName: "Aino",
              bio: null,
              fields: {},
              prompts: [],
              ...document,
              specialCategoryConsent: null,
              updatedAt: "2026-09-26T10:00:00.000Z",
            }
          : null,
        completeness: { complete: missing.length === 0, missing },
        home,
      });
    }
    if (path === "/photos" && request.method === "GET") {
      photoReads += 1;
      if (photos === "failing") {
        return json({ error: { code: "internal_error", message: "x", requestId: "r" } }, 500);
      }
      return json({ photos, maxPhotos: 6, tips: [] });
    }
    if (path === "/voice" && voice !== "failing") return json({ voice });
    if (path === "/onboarding" && request.method === "GET") {
      const answer = typeof gender === "function" ? gender() : gender;
      if (answer === "failing") {
        return json({ error: { code: "internal_error", message: "x", requestId: "r" } }, 500);
      }
      return json({
        state: "active",
        age: 36,
        gender: answer,
        home: null,
        preferences: { seeks: ["man"], ageWindow: { min: 25, max: 40 } },
        consents: { terms: "t", privacy: "p", specialCategory: "s" },
        currentVersions: { terms: "t", privacy: "p", special_category: "s" },
        nextChange: { gender: null },
        missing: [],
        complete: true,
      });
    }
    return json({ error: { code: "not_found", message: "no", requestId: "r" } }, 404);
  }) as unknown as typeof fetch;
  return { reads: () => reads, photoReads: () => photoReads };
}

/** The check mark at the end of a row whose part is whole, hidden from a screen reader. */
const isMarkedDone = (name: string) =>
  within(screen.getByRole("button", { name })).queryByTestId("progress-done", {
    includeHiddenElements: true,
  }) !== null;

/** The list from top to bottom: each heading in capitals, as it is drawn, and each row by its name. */
function outline(node = screen.toJSON() as HostNode | string | null): string[] {
  if (node === null || typeof node === "string") return [];
  const { role, accessibilityRole, accessibilityLabel, children } = node.props as Record<
    string,
    unknown
  >;
  if (accessibilityRole === "button") return [accessibilityLabel as string];
  if (role === "heading" && node.props["aria-level"] === "2") {
    return [String(children ?? node.children).toUpperCase()];
  }
  return ((node.children ?? []) as (HostNode | string)[]).flatMap((child) => outline(child));
}

/** A row's accessibility value: how far it is filled, in words. */
const progressValue = (name: string) =>
  screen.getByRole("button", { name }).props.accessibilityValue?.text as string | undefined;

const { __router: router, __focus: focus } = jest.requireMock("expo-router") as {
  __router: { push: jest.Mock; back: jest.Mock };
  __focus: () => void;
};

beforeEach(async () => {
  router.push.mockClear();
  router.back.mockClear();
  await saveSession({
    sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
    accessToken: token("access"),
    accessExpiresAt: "2030-01-01T00:15:00.000Z",
    refreshToken: `${token("family")}.${token("refresh")}`,
    refreshExpiresAt: "2030-04-01T00:00:00.000Z",
  });
});

describe("ProfileScreen", () => {
  describe("the voice answer's row (ADR-086)", () => {
    const answer = {
      id: "0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a01",
      question: "worst_joke",
      durationMs: 4200,
      state: "queued",
      rejectionReason: null,
      createdAt: "2026-12-29T12:00:00.000Z",
    };
    const row = () => screen.getByRole("button", { name: "Voice answer" });

    it.each([
      ["the question answered", answer, "My worst joke"],
      ["that there is none", null, "Not recorded"],
      ["nothing where it could not be read", "failing" as const, undefined],
    ])("says %s, and opens its page", async (_what, voice, words) => {
      fakeApi([[]], { voice });
      await show(<ProfileScreen />);
      await waitFor(() => expect(screen.getByText("Interests")).toBeTruthy());
      expect(row().props.accessibilityHint).toBe(words);
      await press(row());
      expect(router.push).toHaveBeenCalledWith("/profile/voice");
    });

    it.each([
      ["approved", "My worst joke, Done", true],
      ["pending", undefined, false],
      ["queued", undefined, false],
      ["rejected", undefined, false],
    ])(
      "has the check mark once it is approved, and none before (the maintainer, 01/01/2027): %s",
      async (state, heard, marked) => {
        fakeApi([[]], { voice: { ...answer, state } });
        await show(<ProfileScreen />);
        await screen.findByText("My worst joke");
        expect(progressValue("Voice answer")).toBe(heard);
        expect(isMarkedDone("Voice answer")).toBe(marked);
      },
    );

    it("reads it again when the list is back in front", async () => {
      fakeApi([[]], { voice: null });
      await show(<ProfileScreen />);
      await screen.findByText("Not recorded");
      fakeApi([[]], { voice: answer });
      await act(async () => {
        focus();
        await settle();
      });
      expect(await screen.findByText("My worst joke")).toBeTruthy();
    });
  });

  describe("the home's row (#514, ADR-061)", () => {
    const town = { fi: "Helsinki", sv: "Helsingfors" };
    const area = { fi: "Kallio", sv: "Berghäll" };
    const ready = async (home: HomeSummary | null) => {
      fakeApi([[]], { home });
      await show(<ProfileScreen />);
      await waitFor(() => expect(screen.getByText("Interests")).toBeTruthy());
    };

    it("opens the home's screen", async () => {
      await ready({ town, area, showArea: false });
      await press(screen.getByRole("button", { name: "Home" }));
      expect(router.push).toHaveBeenCalledWith("/profile/place");
    });

    it.each([
      ["the town", { town, area, showArea: false }, "Helsinki"],
      ["the area the person chose", { town, area, showArea: true }, "Kallio"],
      ["the town where no area is kept", { town, area: null, showArea: false }, "Helsinki"],
    ])(
      "says %s, what the card says, heard once with that it is done (#912)",
      async (_what, home, name) => {
        await ready(home);
        expect(screen.getByText(name)).toBeTruthy();
        expect(progressValue("Home")).toBe(`${name}, Done`);
        expect(screen.getByRole("button", { name: "Home" }).props.accessibilityHint).toBe(NEEDED);
        expect(isMarkedDone("Home")).toBe(true);
      },
    );

    it("says the name in the reader's language, and never digits", async () => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "sv-FI" }]);
      try {
        fakeApi([[]], { home: { town, area, showArea: false } });
        await show(<ProfileScreen />);
        await waitFor(() => expect(screen.getByText("Bostadsort *")).toBeTruthy());
        expect(screen.getByText("Helsingfors")).toBeTruthy();
        expect(screen.queryByText(/\d{5}/)).toBeNull();
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });

    it("has nothing under its title for somebody with no home, and still opens", async () => {
      await ready(null);
      const row = screen.getByRole("button", { name: "Home" });
      expect(row.props.accessibilityHint).toBe(NEEDED);
      expect(progressValue("Home")).toBeUndefined();
      expect(isMarkedDone("Home")).toBe(false);
      await press(row);
      expect(router.push).toHaveBeenCalledWith("/profile/place");
    });

    it("reads a new home when the list is back in front", async () => {
      const api = fakeApi([[]], { home: { town, area, showArea: false } });
      await show(<ProfileScreen />);
      await waitFor(() => expect(screen.getByText("Helsinki")).toBeTruthy());
      fakeApi([[]], { home: { town, area, showArea: true } });
      await act(async () => {
        focus();
        await settle();
      });
      await waitFor(() => expect(screen.getByText("Kallio")).toBeTruthy());
      expect(api.reads()).toBe(1);
    });
  });

  it("keeps the title, the way back and the card's button pinned above the list", async () => {
    fakeApi([["display_name", "photos"]]);
    await show(<ProfileScreen />);
    await waitFor(() => expect(screen.getByText("Interests")).toBeTruthy());
    expectPinnedHeader("Your profile", "Back");
    expectPinnedHeader("Your profile", "See your card");
  });

  it("has everything about oneself under one heading, then whom one looks for, then the later questions, in onboarding's order with a row for each page (#912; the maintainer, 01/01/2027)", async () => {
    fakeApi([["display_name", "photos"]]);
    await show(<ProfileScreen />);
    await waitFor(() => expect(screen.getByText("Interests")).toBeTruthy());
    expect(outline()).toEqual([
      "Back",
      "See your card",
      "ABOUT YOU",
      "Name",
      "Gender",
      "Height",
      "Home",
      "Education",
      "Languages",
      "Kids",
      "Smoking and nicotine",
      "Photos",
      "Questions",
      "Interests",
      "Religion",
      "Work",
      "Drinking and drugs",
      "Politics",
      "Exercise",
      "Star sign",
      "Pets",
      "Voice answer",
      "About me",
      "LOOKING FOR",
      "What you seek",
      "Relationship structure",
      "Fill in the rest when you have a moment",
    ]);
    expect(screen.getByText("Before your card can be shown")).toBeTruthy();
    expect(screen.getByText("At least 2 approved photos")).toBeTruthy();
    // No lead text about the card: a dating app's profile explains itself (#239).
    expect(screen.queryByText(/What others see on your card/)).toBeNull();
    // Nothing is edited on the list, so there is nothing to save.
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryAllByText(/^(profile|onboarding)\./)).toEqual([]);
    const found = pressables(screen.toJSON() as HostNode);
    expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
  });

  describe("what each row holds, heard and not drawn (#581)", () => {
    const row = (name: string) => screen.getByRole("button", { name });
    const ready = async () => {
      fakeApi([[]]);
      await show(<ProfileScreen />);
      await waitFor(() => expect(screen.getByText("Interests")).toBeTruthy());
    };
    const HINTS = [
      ["Politics", "Parties you could vote for"],
      ["Drinking and drugs", "How often you drink and your views on drug use"],
      ["Work", "Work status, field and job title"],
      ["Interests", "Things you like doing"],
    ];

    it.each(HINTS)(
      "says what %s holds to a screen reader, and draws no second line",
      async (title, hint) => {
        await ready();
        expect(row(title).props.accessibilityHint).toBe(hint);
        expect(screen.queryByText(hint)).toBeNull();
        expect(screen.queryByText(hint, { includeHiddenElements: true })).toBeNull();
      },
    );

    it.each([
      ["Education", "Education level, school and guild"],
      ["Smoking and nicotine", "Smoking, vaping, snus and nicotine pouches"],
    ])("says it after what the star means, where a row has both: %s", async (title, hint) => {
      await ready();
      expect(row(title).props.accessibilityHint).toBe(`${NEEDED}, ${hint}`);
      expect(screen.queryByText(hint, { includeHiddenElements: true })).toBeNull();
    });

    it.each(["Relationship structure", "Religion", "Exercise", "Pets", "Star sign", "About me"])(
      "has none on %s, which its title says",
      async (title) => {
        await ready();
        expect(row(title).props.accessibilityHint).toBeUndefined();
      },
    );

    it.each([
      ["Questions", "Pick 3 to 6 questions and answer each in a sentence or two."],
      ["Photos", "What others see first on your card"],
      ["Kids", "Pick the one that is true for you now."],
      ["What you seek", "Whom, what ages, what you are here for and your deal-breakers"],
    ])("has only what the star says as the hint on %s, and no line (#616)", async (title, line) => {
      await ready();
      expect(row(title).props.accessibilityHint).toBe(NEEDED);
      expect(screen.queryByText(line)).toBeNull();
    });

    it("draws each row's title and count alone", async () => {
      await ready();
      const lines = (title: string) =>
        within(row(title))
          .getAllByText(/./, { includeHiddenElements: true })
          .map((node) => node.props.children);
      expect(lines("Drinking and drugs")).toEqual(["Drinking and drugs", "0/2"]);
      expect(lines("Questions")).toEqual(["Questions *", "0/3"]);
      expect(lines("Photos")).toEqual(["Photos *", "0/2"]);
      expect(lines("What you seek")).toEqual(["What you seek *", "2/3"]);
    });

    it.each([
      [
        "fi-FI",
        "Alkoholi ja huumeet",
        "Alkoholin käyttösi ja suhtautumisesi huumeisiin",
        "Kysymykset",
        "Pakollinen tieto",
      ],
      [
        "sv-FI",
        "Alkohol och droger",
        "Hur ofta du dricker och din inställning till droger",
        "Frågor",
        "Obligatorisk uppgift",
      ],
    ])("says it in %s", async (tag, title, hint, questions, needed) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        fakeApi([[]]);
        await show(<ProfileScreen />);
        await waitFor(() => expect(row(title)).toBeTruthy());
        expect(row(title).props.accessibilityHint).toBe(hint);
        expect(screen.queryByText(hint)).toBeNull();
        expect(row(questions).props.accessibilityHint).toBe(needed);
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });
  });

  it.each([
    [
      "en-US",
      [
        "Name",
        "Gender",
        "Height",
        "Home",
        "Education",
        "Languages",
        "Kids",
        "Smoking and nicotine",
        "Photos",
        "Questions",
        "What you seek",
      ],
      NEEDED,
    ],
    [
      "fi-FI",
      [
        "Nimi",
        "Sukupuoli",
        "Pituus",
        "Koti",
        "Koulutus",
        "Kielet",
        "Lapset",
        "Tupakka ja nikotiini",
        "Kuvat",
        "Kysymykset",
        "Mitä etsit",
      ],
      "Pakollinen tieto",
    ],
    [
      "sv-FI",
      [
        "Namn",
        "Kön",
        "Längd",
        "Bostadsort",
        "Utbildning",
        "Språk",
        "Barn",
        "Rökning och nikotin",
        "Foton",
        "Frågor",
        "Vad du söker",
      ],
      "Obligatorisk uppgift",
    ],
  ])(
    "stars in %s what onboarding cannot be left without, and nothing else, and says under the list what the star means, complete or not (#616, #912; the maintainer, 01/01/2027)",
    async (tag, titles, words) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        fakeApi([[]]);
        await show(<ProfileScreen />);
        await waitFor(() => expect(screen.getByText(`${titles[0]} *`)).toBeTruthy());
        expect(screen.getAllByText(/ \*$/).map((title) => title.props.children)).toEqual(
          titles.map((title) => `${title} *`),
        );
        const note = screen.getByText(`* ${words}`);
        // Heard without the star, which a screen reader would read out as a word.
        expect(note.props.accessibilityLabel).toBe(words);
        for (const name of titles) {
          const row = screen.getByRole("button", { name });
          expect(row.props.accessibilityHint).toMatch(new RegExp(`^${words}`));
        }
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    },
  );

  it("says that the gender, the home and what one is here for are missing, once it knows (#922)", async () => {
    // The API's own count is complete: these three it leaves out, since onboarding asks for them.
    fakeApi([[]], { document: { fields: {} } as Document, gender: () => null as never });
    await show(<ProfileScreen />);
    await waitFor(() => expect(screen.getByText("Before your card can be shown")).toBeTruthy());
    for (const line of ["Your gender", "Where you live", "What you’re here for"]) {
      expect(screen.getByText(line)).toBeTruthy();
    }
  });

  it("says nothing of a gender that could not be read (#922)", async () => {
    fakeApi([[]], { gender: "failing" });
    await show(<ProfileScreen />);
    await waitFor(() => expect(screen.getByText("Where you live")).toBeTruthy());
    expect(screen.queryByText("Your gender")).toBeNull();
  });

  it("says nothing about the card once it is complete (#239)", async () => {
    fakeApi([[]], {
      document: { fields: { intent: "casual" } } as Document,
      home: { town: { fi: "Helsinki", sv: "Helsingfors" }, area: null, showArea: false },
    });
    await show(<ProfileScreen />);
    await waitFor(() => expect(screen.getByText("Interests")).toBeTruthy());
    expect(screen.queryByText("Before your card can be shown")).toBeNull();
    expect(screen.queryByText(/complete/i)).toBeNull();
  });

  it("marks how far each part is filled: a check mark once done, the words for a screen reader (#239)", async () => {
    fakeApi([[]], {
      document: {
        displayName: "Aino",
        bio: "Long walks and short questions.",
        fields: {
          intent: "long_term",
          height: 172,
          languages: ["fi"],
          monogamy: "monogamous",
          hasKids: "no",
          wantsKids: "want",
          smoking: "never",
          hobbies: ["sauna"],
          // A setting and a free text: neither counts (the job title is no gap).
          hideFromField: true,
          occupationTitle: "Nurse",
          field: ["health"],
        },
        prompts: [{ key: "sunday", answer: "A long breakfast." }],
      },
      photos: [approved(1)],
    });
    await show(<ProfileScreen />);
    // Photos are approved, not answered.
    await waitFor(() => expect(progressValue("Photos")).toBe("1 of 2 approved"));
    expect(progressValue("Name")).toBe("Done");
    expect(progressValue("Education")).toBe("0 of 1 answered");
    expect(progressValue("What you seek")).toBe("Done");
    expect(progressValue("Relationship structure")).toBe("Done");
    expect(progressValue("Smoking and nicotine")).toBe("1 of 2 answered");
    expect(progressValue("Drinking and drugs")).toBe("0 of 2 answered");
    expect(progressValue("Kids")).toBe("Done");
    expect(progressValue("Work")).toBe("1 of 2 answered");
    expect(progressValue("Questions")).toBe("1 of 3 answered");
    expect(progressValue("About me")).toBe("Done");
    // The label stays the title alone, so the row is found by its name whatever its state.
    expect(screen.getByRole("button", { name: "Interests" }).props.accessibilityLabel).toBe(
      "Interests",
    );
    // A count on every part not yet done, where one question is one item (#581), and a
    // check mark on the rest, each hidden from screen readers, which hear the value instead.
    const hidden = { includeHiddenElements: true };
    expect(screen.getAllByText(/^\d+\/\d+$/, hidden).map((node) => node.props.children)).toEqual([
      "0/1", // Education
      "1/2", // Smoking and nicotine
      "1/2", // Photos
      "1/3", // Questions
      "0/1", // Religion
      "1/2", // Work
      "0/2", // Drinking and drugs
      "0/1", // Politics
      "0/1", // Exercise
      "0/1", // Star sign
      "0/1", // Pets
    ]);
    expect(screen.queryAllByText(/^\d+\/\d+$/)).toEqual([]);
    for (const name of ["Name", "Gender", "What you seek", "Kids", "Interests", "About me"]) {
      expect(isMarkedDone(name)).toBe(true);
    }
    expect(screen.queryAllByTestId("progress-done")).toEqual([]);
    // Nobody has to give a voice answer, so nothing counts one that is not there (ADR-086), and the later questions are no part one fills.
    expect(progressValue("Voice answer")).toBeUndefined();
    expect(isMarkedDone("Voice answer")).toBe(false);
    expect(progressValue("Fill in the rest when you have a moment")).toBeUndefined();
  });

  describe("What you seek's row (#542)", () => {
    const row = () => screen.getByRole("button", { name: "What you seek" });
    const ready = async (missing: string[], document?: Document) => {
      fakeApi([missing], { document });
      await show(<ProfileScreen />);
      await waitFor(() => expect(screen.getByText("Interests")).toBeTruthy());
    };

    it("opens the list", async () => {
      await ready([]);
      await press(row());
      expect(router.push).toHaveBeenCalledWith("/profile/seek");
    });

    it.each([
      ["whom, the ages and what one is here for", ["photos"], { intent: "casual" }, "Done"],
      ["all but what one is here for", [], {}, "2 of 3 answered"],
      ["all but whom", ["seeks"], { intent: "casual" }, "2 of 3 answered"],
      ["nothing", ["seeks", "age_window"], {}, "0 of 3 answered"],
    ])(
      "is marked for how much of it is answered, and never says the answers (#912): %s",
      async (_what, missing, fields, words) => {
        await ready(missing, { fields });
        expect(progressValue("What you seek")).toBe(words);
        expect(isMarkedDone("What you seek")).toBe(words === "Done");
        expect(row().props.accessibilityHint).toBe(NEEDED);
        expect(screen.queryByText("Something casual")).toBeNull();
      },
    );
  });

  describe("the gender's row (#552)", () => {
    const row = () => screen.getByRole("button", { name: "Gender" });
    const ready = async (gender?: string | (() => string) | "failing") => {
      fakeApi([[]], gender === undefined ? {} : { gender });
      await show(<ProfileScreen />);
      await waitFor(() => expect(screen.getByText("Interests")).toBeTruthy());
    };

    it("opens the gender's screen", async () => {
      await ready();
      await press(row());
      expect(router.push).toHaveBeenCalledWith("/profile/gender");
    });

    it("says the answer under its title, heard once with that it is done (#912)", async () => {
      await ready("non_binary");
      await waitFor(() => expect(screen.getByText("Non-binary")).toBeTruthy());
      expect(progressValue("Gender")).toBe("Non-binary, Done");
      expect(isMarkedDone("Gender")).toBe(true);
      expect(row().props.accessibilityHint).toBe(NEEDED);
    });

    it("reads the answer again when the list is back in front, after a change on its screen", async () => {
      let stored = "woman";
      await ready(() => stored);
      await waitFor(() => expect(screen.getByText("Woman")).toBeTruthy());
      stored = "man";
      await act(async () => {
        focus();
        await settle();
      });
      expect(screen.getByText("Man")).toBeTruthy();
      expect(screen.queryByText("Woman")).toBeNull();
    });

    it("shows its title alone when the status cannot be read: its screen says what failed", async () => {
      await ready("failing");
      expect(progressValue("Gender")).toBeUndefined();
      expect(isMarkedDone("Gender")).toBe(false);
      expect(screen.queryByText("Woman")).toBeNull();
    });

    it("takes back an answer it can no longer vouch for when a read again fails", async () => {
      let stored = "woman";
      await ready(() => stored);
      await waitFor(() => expect(screen.getByText("Woman")).toBeTruthy());
      stored = "failing";
      await act(async () => {
        focus();
        await settle();
      });
      expect(screen.queryByText("Woman")).toBeNull();
    });
  });

  describe("the photos a card still needs (the maintainer, 28/12/2026)", () => {
    const waiting = (n: number) => ({ ...approved(n), state: "pending" });
    const withPhotos = async (photos: ReturnType<typeof approved>[]) => {
      fakeApi([["photos", "prompts"]], { photos });
      await show(<ProfileScreen />);
      await waitFor(() => expect(progressValue("Photos")).toBeDefined());
    };

    it("are said to be in review once enough of them are picked", async () => {
      await withPhotos([approved(1), waiting(2)]);
      expect(screen.getByText("Your photos are in review")).toBeTruthy();
      expect(screen.queryByText("At least 2 approved photos")).toBeNull();
      // What else is missing keeps its own line.
      expect(screen.getByText("At least 3 answered questions")).toBeTruthy();
    });

    // A hidden one is nobody's to see, and a refused one never comes: one more is to pick.
    it.each([
      ["none beside it", []],
      ["a hidden one beside it", [{ ...waiting(2), hidden: true }]],
      ["a refused one beside it", [{ ...waiting(2), state: "rejected" }]],
    ])("are asked for with one in review and %s", async (_, others) => {
      await withPhotos([waiting(1), ...others]);
      expect(screen.getByText("At least 2 approved photos")).toBeTruthy();
      expect(screen.queryByText("Your photos are in review")).toBeNull();
    });
  });

  it("marks the photos done at the two a card needs, and leaves the mark out when the list cannot be read", async () => {
    fakeApi([[]], { photos: [approved(1), approved(2), approved(3)] });
    await show(<ProfileScreen />);
    await waitFor(() => expect(progressValue("Photos")).toBe("Done"));
    fakeApi([[]], { photos: "failing" });
    await show(<ProfileScreen />);
    await waitFor(() => expect(screen.getAllByText("Interests").length).toBeGreaterThan(0));
    expect(
      screen.getAllByRole("button", { name: "Photos" }).at(-1)?.props.accessibilityValue?.text,
    ).toBeUndefined();
  });

  it("invites to the later questions only while one is unanswered (#239)", async () => {
    const all = Object.fromEntries(
      [...LATER_FIELD_ORDER, "nicotine" as const].map((key) => [key, answerOf(key)]),
    ) as Record<string, unknown>;
    fakeApi([[]], { document: { fields: all } });
    await show(<ProfileScreen />);
    await waitFor(() => expect(progressValue("Interests")).toBe("Done"));
    expect(
      screen.queryByRole("button", { name: "Fill in the rest when you have a moment" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "What you seek" })).toBeTruthy();
  });

  it("keeps the invitation while other nicotine alone is unanswered, as the smoking screen asks it (#239)", async () => {
    const all = Object.fromEntries(LATER_FIELD_ORDER.map((key) => [key, answerOf(key)])) as Record<
      string,
      unknown
    >;
    fakeApi([[]], { document: { fields: all } });
    await show(<ProfileScreen />);
    await waitFor(() => expect(progressValue("Smoking and nicotine")).toBe("1 of 2 answered"));
    expect(
      screen.getByRole("button", { name: "Fill in the rest when you have a moment" }),
    ).toBeTruthy();
  });

  it("opens the photos, a section, the card from the eye, What you seek and the later questions", async () => {
    fakeApi([[]]);
    await show(<ProfileScreen />);
    await waitFor(() => expect(screen.getByText("Interests")).toBeTruthy());
    await press(screen.getByRole("button", { name: "Photos" }));
    await press(screen.getByRole("button", { name: "Smoking and nicotine" }));
    await press(screen.getByRole("button", { name: "See your card" }));
    await press(screen.getByRole("button", { name: "What you seek" }));
    await press(screen.getByRole("button", { name: "Fill in the rest when you have a moment" }));
    expect(router.push.mock.calls.map(([path]) => path)).toEqual([
      "/photos",
      "/profile/section/smoking",
      "/profile/card",
      "/profile/seek",
      expect.stringMatching(/^\/profile\/later\//),
    ]);
  });

  it("reads the profile again when a section hands back, and the checklist follows", async () => {
    const api = fakeApi([["display_name", "photos"], ["photos"]]);
    await show(<ProfileScreen />);
    await waitFor(() => expect(screen.getByText("A name on the card")).toBeTruthy());
    expect(api.reads()).toBe(1);
    expect(api.photoReads()).toBe(1);
    await act(async () => {
      focus();
      await settle();
    });
    expect(api.reads()).toBe(2);
    // The photos too: the photos screen hands back the same way.
    expect(api.photoReads()).toBe(2);
    expect(screen.queryByText("A name on the card")).toBeNull();
    // The list stays while it reads: no loading screen in between.
    expect(screen.getByText("At least 2 approved photos")).toBeTruthy();
  });

  it("says when the profile could not be loaded and tries again on request, the photos too", async () => {
    let failing = true;
    globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      if (failing) {
        return json({ error: { code: "internal_error", message: "x", requestId: "r" } }, 500);
      }
      if (new URL(request.url).pathname === "/photos") {
        return json({ photos: [approved(1), approved(2)], maxPhotos: 6, tips: [] });
      }
      return json({ profile: null, completeness: { complete: true, missing: [] }, home: null });
    }) as unknown as typeof fetch;
    await show(<ProfileScreen />);
    expect(screen.getByText(FAILED_TO_LOAD)).toBeTruthy();
    // Why, in words: the API answered 500.
    expect(
      screen.getByText("There’s a problem with Kumpa’s server. Try again in a moment."),
    ).toBeTruthy();
    failing = false;
    await press(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByText("Interests")).toBeTruthy());
    // The photos failed with the profile, and are read again with it.
    expect(progressValue("Photos")).toBe("Done");
  });

  it("offers to update the app when the API answers what this build cannot read", async () => {
    globalThis.fetch = jest.fn(async () =>
      json({
        profile: null,
        completeness: { complete: true, missing: ["a_later_item"] },
      }),
    ) as unknown as typeof fetch;
    await show(<ProfileScreen />);
    expect(screen.getByText(FAILED_TO_LOAD)).toBeTruthy();
    expect(screen.getByText(/You need a newer version of Kumpa/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Update the app" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("goes back with its back button", async () => {
    fakeApi([[]]);
    await show(<ProfileScreen />);
    await waitFor(() => expect(screen.getByText("Interests")).toBeTruthy());
    await press(screen.getByRole("button", { name: "Back" }));
    expect(router.back).toHaveBeenCalledTimes(1);
  });
});
