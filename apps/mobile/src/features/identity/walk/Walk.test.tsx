import { CONSENT_VERSIONS } from "@kuutti/i18n";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { File } from "expo-file-system";
import { useLocales } from "expo-localization";
import * as SecureStore from "expo-secure-store";
import { useState } from "react";
import { AppState, BackHandler, Platform } from "react-native";
import { a11yProblems, type HostNode, pressables, scrolls, visit } from "@/test/a11y";
import { deferred } from "@/test/deferred";
import { renderWithTheme } from "@/test/render";
import {
  consentHeld,
  dropHeldAnswers,
  type HeldAnswers,
  holdAnswers,
  keepPhoto,
  readHeldAnswers,
} from "../held-answers";
import type { WalkStep } from "./steps";
import { Walk } from "./Walk";

/**
 * Everything a newcomer answers before the bank (#863, ADR-010 §23), one
 * screen at a time: what each screen holds as it is left, what it refuses, and
 * that none of it leaves the phone. The pieces the screens share with the
 * profile have tests of their own.
 */

const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};
const { __files: files } = jest.requireMock("expo-file-system") as { __files: Map<string, string> };
const { launchImageLibraryAsync: library } = jest.requireMock("expo-image-picker") as {
  launchImageLibraryAsync: jest.Mock;
};
const HELD = "kuutti.heldAnswers";
const OFFERED = "kuutti.preference.profileOffered";
const CONSENT = { version: String(CONSENT_VERSIONS.special_category), locale: "en" } as const;
const REFUSED =
  "Remove any e-mail addresses, links, phone numbers or social media handles from your profile. You can share contact details after you match.";
const AGREE = "I agree to Kuutti ry processing these sensitive answers";

const held = (): Record<string, unknown> => JSON.parse(store.get(HELD) ?? "{}");
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = async (name: string | RegExp) =>
  fireEvent.press(await screen.findByRole("button", { name }));
const disabled = (name: string) => button(name).props.accessibilityState?.disabled === true;
const row = (name: string) =>
  screen.getByRole(/^(radio|checkbox)$/, { name: new RegExp(`^(✓ )?${name}$`) });
const title = (name: string) => screen.findByRole("heading", { name });
/** A question is picked on a page of its own, which "Add a question" opens. */
const addQuestion = async (question: string) => {
  await press("Add a question");
  await press(question);
};
const consent = () => screen.getByLabelText(AGREE);
const consentOn = () => consent().props.accessibilityState?.checked;

/**
 * Role, label and target of everything pressable. A slider's track answers a
 * finger too, and its knobs are what a screen reader has: they are looked at.
 */
const noProblems = () => {
  const found = pressables(screen.toJSON() as HostNode).filter((node) => {
    let knobs = 0;
    visit(node, (inner) => {
      if (inner !== node && inner.props.accessibilityRole === "adjustable") knobs += 1;
    });
    return knobs === 0;
  });
  expect(found.length).toBeGreaterThan(0);
  expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
};

const onDone = jest.fn();
const onBack = jest.fn();
/** The walk as the sign-in screen has it: what it holds comes back as what is held. */
function Harness({ start }: { start: HeldAnswers | null }) {
  const [now, setNow] = useState(start);
  return <Walk held={now} onHeld={setNow} onDone={onDone} onBack={onBack} />;
}

/** A photo as the picker's step hands it on, resized. */
const taken = (n: number) => ({
  uri: `file:///picker/${n}.jpg`,
  width: 1600,
  height: 1067,
  mimeType: "image/jpeg",
});
const picked = (n: number) => ({ uri: `file:///picker/${n}.jpg`, width: 3000, height: 2000 });
const choose = (...numbers: number[]) =>
  library.mockResolvedValueOnce({ canceled: false, assets: numbers.map(picked) });

/** Everything the app cannot do without but the photos, as this run holds it. */
const NEEDED: Partial<HeldAnswers> = {
  name: "Aino",
  gender: "woman",
  seeks: ["man"],
  ageWindow: { min: 28, max: 40 },
  fields: { intent: "casual" },
  postalCode: "00530",
  specialCategory: CONSENT,
};
/**
 * The walk opened on one screen, with what is needed and this besides held. Its
 * own words come after the photos, so there it holds the two the photos' screen
 * let it past with.
 */
async function openAt(step: WalkStep, more: Partial<HeldAnswers> = {}) {
  const photos =
    step === "prompts" || step === "bio"
      ? await Promise.all([1, 2].map((n) => keepPhoto(taken(n))))
      : undefined;
  const start = await holdAnswers({ ...NEEDED, photos, ...more, step });
  return renderWithTheme(<Harness start={start} />);
}

/** The app's own changes of state, as the screen listens to them. */
function appStates() {
  const listeners: ((state: string) => void)[] = [];
  jest.spyOn(AppState, "addEventListener").mockImplementation((event, listener) => {
    if (event === "change") listeners.push(listener as (state: string) => void);
    return { remove: () => undefined } as never;
  });
  return (state: string) =>
    act(async () => {
      for (const listener of listeners) listener(state);
    });
}

const fetchMock = jest.fn();
const xhr = jest.fn();
const RealXhr = globalThis.XMLHttpRequest;
beforeEach(async () => {
  await dropHeldAnswers();
  store.clear();
  files.clear();
  for (const mock of [onDone, onBack, fetchMock, xhr]) mock.mockReset();
  library.mockReset().mockResolvedValue({ canceled: true, assets: null });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  (globalThis as { XMLHttpRequest: unknown }).XMLHttpRequest = xhr;
});
afterEach(() => {
  // Whatever a test did here, nothing of it left the phone.
  expect(fetchMock).not.toHaveBeenCalled();
  expect(xhr).not.toHaveBeenCalled();
  jest.restoreAllMocks();
  (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
  globalThis.XMLHttpRequest = RealXhr;
});

describe("what a card shows of an answer, said where it is given (#863)", () => {
  /** How many of the lines on the screen stand in what scrolls, and how many over the button. */
  const places = (line: string) => {
    const found = { scrolling: 0, atTheFoot: 0 };
    for (const text of screen.getAllByText(line)) {
      found[scrolls(text) ? "scrolling" : "atTheFoot"] += 1;
    }
    return found;
  };

  it.each([
    ["name", "Always on your card"],
    ["gender", "Always on your card"],
    ["seeks", "Never shown to anyone. Only used for matching."],
    ["ages", "Never shown to anyone. Only used for matching."],
    ["intent", "Show on my card"],
    ["monogamy", "Show on my card"],
    ["height", "Show on my card"],
    ["religion", "Show on my card"],
    ["politics", "Show on my card"],
    ["languages", "Show on my card"],
    ["hobbies", "Show on my card"],
    ["zodiac", "Show on my card"],
    ["photos", "Always on your card"],
    ["prompts", "On your card"],
    ["bio", "On your card"],
  ] as const)(
    "stands over the button of a screen that asks one thing, where no list hides it: %s",
    async (step, line) => {
      await openAt(step);
      expect(places(line)).toEqual({ scrolling: 0, atTheFoot: 1 });
    },
  );

  it("stands over the button for the word after Non-binary too", async () => {
    await openAt("identityLabel", { gender: "non_binary" });
    expect(places("Show on my card")).toEqual({ scrolling: 0, atTheFoot: 1 });
  });

  it.each([
    ["lifestyle", 4],
    ["kids", 2],
    ["education", 1],
    ["work", 3],
  ] as const)(
    "stands under each question of a screen that asks several: %s",
    async (step, boxes) => {
      await openAt(step);
      expect(places("Show on my card")).toEqual({ scrolling: boxes, atTheFoot: 0 });
    },
  );

  it("is ticked and unticked over the button, and held with the answer", async () => {
    await openAt("hobbies");
    await fireEvent.press(screen.getByRole("checkbox", { name: "Yoga" }));
    await fireEvent.press(screen.getByLabelText("Show on my card: Hobbies"));
    expect(places("Hidden from your card.")).toEqual({ scrolling: 0, atTheFoot: 1 });
    await press("Save and continue");
    expect(held()).toMatchObject({ fields: { hobbies: ["yoga"] }, hiddenFields: ["hobbies"] });
  });
});

describe("the walk before the bank (#863, ADR-010 §23)", () => {
  it("asks everything in its order, holds each answer as its screen is left, and logs none of it", async () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      jest.spyOn(console, level).mockImplementation(() => undefined),
    );
    await renderWithTheme(<Harness start={null} />);

    await title("What should we call you?");
    expect(screen.getByText("Step 1 of 8")).toBeTruthy();
    expect(screen.getByText("Always on your card")).toBeTruthy();
    expect(disabled("Continue")).toBe(true);
    await fireEvent.changeText(screen.getByLabelText("Name on your card"), "   ");
    expect(disabled("Continue")).toBe(true);
    await fireEvent.changeText(screen.getByLabelText("Name on your card"), "  Aino ");
    noProblems();
    await press("Continue");

    await title("How do you describe yourself?");
    expect(screen.getByText("Step 2 of 8")).toBeTruthy();
    expect(held()).toMatchObject({ name: "Aino", step: "gender" });
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Woman"));
    noProblems();
    await press("Continue");

    await title("Who are you looking for?");
    expect(screen.getByText("Step 3 of 8")).toBeTruthy();
    expect(screen.getByText("Never shown to anyone. Only used for matching.")).toBeTruthy();
    expect(held()).toMatchObject({ gender: "woman" });
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Men"));
    // Chosen, and not without the consent.
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(consent());
    noProblems();
    await press("Continue");

    await title("What age range?");
    expect(screen.getByText("Step 4 of 8")).toBeTruthy();
    expect(held()).toMatchObject({ seeks: ["man"] });
    expect(held()).not.toHaveProperty("specialCategory");
    await fireEvent(screen.getByRole("adjustable", { name: "Youngest" }), "accessibilityAction", {
      nativeEvent: { actionName: "increment" },
    });
    noProblems();
    await press("Continue");

    await title("What are you here for?");
    expect(screen.getByText("Step 5 of 8")).toBeTruthy();
    expect(held()).toMatchObject({ ageWindow: { min: 19, max: 99 } });
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Something casual"));
    noProblems();
    await press("Continue");

    await title("Relationship structure");
    expect(screen.getByText("Step 6 of 8")).toBeTruthy();
    expect(held()).toMatchObject({ fields: { intent: "casual" } });
    await fireEvent.press(row("Monogamous"));
    noProblems();
    await press("Continue");

    await title("Height");
    expect(screen.getByText("Step 7 of 8")).toBeTruthy();
    expect(held()).toMatchObject({ fields: { intent: "casual", monogamy: "monogamous" } });
    noProblems();
    await press("Continue");

    await title("Where do you live?");
    expect(screen.getByText("Step 8 of 8")).toBeTruthy();
    expect(held()).toMatchObject({ fields: { intent: "casual", monogamy: "monogamous" } });
    await fireEvent.changeText(screen.getByLabelText("Postal code"), "00530");
    noProblems();
    await press("0 0 5 3 0, Kallio");

    await title("Finish your profile");
    expect(screen.queryByText(/^(Step|About you|Your words) \d/)).toBeNull();
    expect(held()).toMatchObject({ postalCode: "00530", step: "offer" });
    noProblems();
    await press("Finish my profile");

    for (const [at, name] of [
      "Religion",
      "Parties you could vote for",
      "Lifestyle",
      "Kids",
      "Education",
      "Work",
      "Languages",
      "Hobbies",
      "Star sign",
    ].entries()) {
      await title(name);
      expect(screen.getByText(`About you ${at + 1} of 9`)).toBeTruthy();
      noProblems();
      if (name === "Religion") await fireEvent.press(row("Agnostic"));
      await press("Save and continue");
    }

    await title("Two photos of you");
    expect(held()).toMatchObject({ fields: { religion: "agnostic" }, step: "photos" });
    expect(disabled("Continue")).toBe(true);
    choose(1, 2);
    await press("Add a photo");
    await screen.findByText("2 photos, at most 6");
    noProblems();
    await press("Continue");

    await title("Questions");
    expect(screen.getByText("Your words 1 of 2")).toBeTruthy();
    await addQuestion("My ideal Sunday");
    await fireEvent.changeText(
      screen.getByLabelText("Your answer to: My ideal Sunday"),
      " Rye bread ",
    );
    noProblems();
    await press("Save and continue");

    await title("About you");
    expect(screen.getByText("Your words 2 of 2")).toBeTruthy();
    expect(held()).toMatchObject({ prompts: [{ key: "sunday", answer: "Rye bread" }] });
    await fireEvent.changeText(screen.getByLabelText("About you"), " I bake. ");
    noProblems();
    await press("Save and continue");

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    const photos = held().photos as { uri: string }[];
    expect(held()).toEqual({
      name: "Aino",
      gender: "woman",
      seeks: ["man"],
      ageWindow: { min: 19, max: 99 },
      postalCode: "00530",
      fields: { intent: "casual", monogamy: "monogamous", religion: "agnostic" },
      prompts: [{ key: "sunday", answer: "Rye bread" }],
      bio: "I bake.",
      photos,
      // Walked to its end: the terms are the screen to go on from.
      step: "terms",
      at: expect.any(Number),
    });
    // The photos are files of the app's own, and the store holds only where they lie.
    expect(photos).toHaveLength(2);
    expect([...files.keys()].sort()).toEqual(photos.map((photo) => photo.uri).sort());
    expect((await readHeldAnswers())?.specialCategory).toEqual(CONSENT);
    // No answer in a log: a name, whom one seeks, a home or the words.
    const logged = JSON.stringify(logs.flatMap((log) => log.mock.calls));
    for (const word of ["Aino", "00530", "agnostic", "Rye bread", "I bake", "kumpa-held-photos"]) {
      expect(logged).not.toContain(word);
    }
    // Every screen of the walk in one test: under three seconds alone, and over Jest's five
    // on a loaded runner (the coverage run, 27/12/2026), so it gets room.
  }, 20_000);

  it("goes back a screen at a time with what was held still chosen, and out of the first", async () => {
    await openAt("intent");
    await press("Back");
    await title("What age range?");
    expect(screen.getByText("28 – 40")).toBeTruthy();
    await press("Back");
    await title("Who are you looking for?");
    expect(row("Men").props.accessibilityState?.checked).toBe(true);
    expect(consentOn()).toBe(true);
    await press("Back");
    await title("How do you describe yourself?");
    expect(row("Woman").props.accessibilityState?.checked).toBe(true);
    await press("Back");
    await title("What should we call you?");
    expect(screen.getByLabelText("Name on your card").props.value).toBe("Aino");
    expect(onBack).not.toHaveBeenCalled();
    await press("Back");
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("goes back by Android's back key as by the arrow, and listens for none on an iPhone", async () => {
    const listen = jest.spyOn(BackHandler, "addEventListener");
    const iphone = await openAt("ages");
    expect(listen).not.toHaveBeenCalled();
    await iphone.unmount();

    jest.replaceProperty(Platform, "OS", "android");
    let key: () => unknown = () => false;
    const remove = jest.fn();
    listen.mockImplementation((_event, listener) => {
      key = () => listener({} as never);
      return { remove };
    });
    const view = await openAt("gender");
    await act(async () => expect(key()).toBe(true));
    await title("What should we call you?");
    await act(async () => expect(key()).toBe(true));
    expect(onBack).toHaveBeenCalledTimes(1);
    await view.unmount();
    expect(remove).toHaveBeenCalled();
  });

  it("holds an answer once however often its button is pressed, and is not pressable meanwhile", async () => {
    await openAt("ages");
    const { setItemAsync } = jest.requireMock("expo-secure-store") as { setItemAsync: jest.Mock };
    const writing = deferred<void>();
    setItemAsync.mockClear();
    setItemAsync.mockImplementationOnce(() => writing.promise);
    await press("Continue");
    await waitFor(() => expect(setItemAsync).toHaveBeenCalledTimes(1));
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(button("Continue"));
    expect(setItemAsync).toHaveBeenCalledTimes(1);
    await act(async () => writing.resolve());
    await title("What are you here for?");
  });
});

describe("the questions that can wait", () => {
  it("A question that can wait is left with Ask me later", async () => {
    await openAt("monogamy", { fields: { intent: "casual", monogamy: "non_monogamous" } });
    expect(screen.getByText("If you skip a question, it won’t appear on your card.")).toBeTruthy();
    await fireEvent.press(row("Monogamous"));
    await press("Ask me later");
    await title("Height");
    // As it was held before the screen, not as it was chosen on it.
    expect(held()).toMatchObject({
      fields: { intent: "casual", monogamy: "non_monogamous" },
      step: "height",
    });
    await press("Back");
    await title("Relationship structure");
    expect(row("Non-monogamous").props.accessibilityState?.checked).toBe(true);
  });

  it.each<[WalkStep, string, string]>([
    ["height", "Height", "Where do you live?"],
    ["religion", "Religion", "Parties you could vote for"],
    ["politics", "Parties you could vote for", "Lifestyle"],
    ["lifestyle", "Lifestyle", "Kids"],
    ["kids", "Kids", "Education"],
    ["education", "Education", "Work"],
    ["work", "Work", "Languages"],
    ["languages", "Languages", "Hobbies"],
    ["hobbies", "Hobbies", "Star sign"],
    ["zodiac", "Star sign", "Two photos of you"],
    ["prompts", "Questions", "About you"],
  ])("lets %s wait, holding nothing", async (step, name, next) => {
    await openAt(step);
    await title(name);
    await press("Ask me later");
    await title(next);
    expect(held()).toMatchObject({ fields: { intent: "casual" } });
    expect(held()).not.toHaveProperty("prompts");
  });

  it("ends the walk when the last screen waits, with the words typed there held nowhere", async () => {
    await openAt("bio");
    await fireEvent.changeText(screen.getByLabelText("About you"), "I bake.");
    await press("Ask me later");
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(held()).not.toHaveProperty("bio");
  });

  it.each<WalkStep>(["name", "gender", "seeks", "ages", "intent", "home", "offer", "photos"])(
    "does not offer to leave %s",
    async (step) => {
      await openAt(step);
      expect(screen.queryByRole("button", { name: /^(Ask me later|Skip)$/ })).toBeNull();
    },
  );

  it("counts what a screen of several asks: no switch, and a guild only with a school that has one", async () => {
    await openAt("work", {
      fields: { intent: "casual", hideFromField: true, status: ["student"] },
    });
    expect(screen.getByText("1 of 3 answered")).toBeTruthy();
    await press("Back");
    await title("Education");
    expect(screen.getByText("0 of 2 answered")).toBeTruthy();
    await fireEvent.press(row("Aalto University"));
    expect(screen.getByText("1 of 3 answered")).toBeTruthy();
  });

  it("holds what is left off the card with the answers, and nothing once it is all shown", async () => {
    await openAt("zodiac", { fields: { intent: "casual", zodiac: "leo" } });
    await fireEvent.press(screen.getByLabelText("Show on my card: Star sign"));
    await press("Save and continue");
    await title("Two photos of you");
    expect(held()).toMatchObject({ hiddenFields: ["zodiac"] });
    await press("Back");
    await title("Star sign");
    await fireEvent.press(screen.getByLabelText("Show on my card: Star sign"));
    await press("Save and continue");
    await title("Two photos of you");
    expect(held()).not.toHaveProperty("hiddenFields");
  });
});

describe("the offer in the middle of the walk", () => {
  it("The offer to finish the profile is made once, before the photos", async () => {
    // Not now: the photos next, and nothing after them.
    const view = await openAt("offer");
    expect(store.has(OFFERED)).toBe(false);
    await press("Not now");
    await title("Two photos of you");
    // What onboarding after the bank reads before it makes the offer itself.
    expect(store.get(OFFERED)).toBe("true");
    choose(1, 2);
    await press("Add a photo");
    await screen.findByText("2 photos, at most 6");
    await press("Continue");
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    await view.unmount();

    store.delete(OFFERED);
    await openAt("offer");
    await press("Finish my profile");
    await title("Religion");
    expect(store.get(OFFERED)).toBe("true");
  });

  it("stays turned down for a walk the system ended: from the photos to the terms, and back to the offer", async () => {
    const view = await openAt("offer");
    await press("Not now");
    await title("Two photos of you");
    expect(held()).toMatchObject({ step: "photos", passed: true });
    await view.unmount();

    const photos = await Promise.all([1, 2].map((n) => keepPhoto(taken(n))));
    const again = await renderWithTheme(<Harness start={await holdAnswers({ photos })} />);
    await title("Two photos of you");
    await press("Continue");
    // Never the two screens of words, which the offer turned down passes too.
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(held()).toMatchObject({ step: "terms", passed: true });
    await again.unmount();

    // Back from the terms: the walk's last screen on this way, the photos.
    await renderWithTheme(<Harness start={await readHeldAnswers()} />);
    await title("Two photos of you");
    await press("Back");
    await title("Finish your profile");
  });

  it("goes back from the photos to the offer once turned down, where it can be taken up", async () => {
    await openAt("offer");
    await press("Not now");
    await title("Two photos of you");
    await press("Back");
    await title("Finish your profile");
    expect(held()).toMatchObject({ passed: true });
    await press("Finish my profile");
    await title("Religion");
    expect(held()).not.toHaveProperty("passed");
    await press("Ask me later");
    await title("Parties you could vote for");
  });
});

describe("a text with a way to reach the person", () => {
  it("A text with a way to reach the person is refused on the phone", async () => {
    const type = (label: string, text: string) =>
      fireEvent.changeText(screen.getByLabelText(label), text);
    const places: [WalkStep, string, string, string, string, string, string][] = [
      [
        "name",
        "What should we call you?",
        "Name on your card",
        "Continue",
        "a@example.org",
        "Aino",
        "Aino",
      ],
      ["work", "Work", "Job title", "Save and continue", "Baker +358 40 1234567", "Baker", "Baker"],
      [
        "prompts",
        "Questions",
        "Your answer to: My ideal Sunday",
        "Save and continue",
        "Instagram: @aino_example",
        "Rye",
        "Rye",
      ],
      [
        "bio",
        "About you",
        "About you",
        "Save and continue",
        "See www.example.org",
        "I bake.",
        "I bake.",
      ],
    ];
    for (const [step, heading, label, onward, contact, plain, kept] of places) {
      const view = await openAt(step, step === "name" ? { name: undefined } : {});
      await title(heading);
      if (step === "prompts") await addQuestion("My ideal Sunday");
      const before = store.get(HELD);
      await type(label, contact);
      expect(screen.queryByText(REFUSED)).toBeNull();
      await press(onward);
      // Said, aloud too, and the screen stays with the text as typed; nothing of it is held.
      expect((await screen.findByText(REFUSED)).props.accessibilityLiveRegion).toBe("assertive");
      expect(screen.getByRole("heading", { name: heading })).toBeTruthy();
      expect(screen.getByLabelText(label).props.value).toBe(contact);
      expect(store.get(HELD)).toBe(before);
      // Without it the walk goes on, and the refusal is gone.
      await type(label, plain);
      await press(onward);
      await waitFor(() => expect(JSON.stringify(held())).toContain(kept));
      expect(screen.queryByText(REFUSED)).toBeNull();
      await view.unmount();
      await dropHeldAnswers();
    }
  });

  it("no longer says so on the screen before", async () => {
    await openAt("bio");
    await fireEvent.changeText(screen.getByLabelText("About you"), "a@example.org");
    await press("Save and continue");
    await screen.findByText(REFUSED);
    await press("Back");
    await title("Questions");
    expect(screen.queryByText(REFUSED)).toBeNull();
  });

  it("is held by no other screen after Back, and stops none of them", async () => {
    await openAt("work");
    await fireEvent.changeText(screen.getByLabelText("Job title"), "Baker @aino_example");
    await press("Save and continue");
    await screen.findByText(REFUSED);
    await press("Back");
    await title("Education");
    await press("Save and continue");
    await title("Work");
    expect(JSON.stringify(held())).not.toContain("@aino_example");
  });
});

describe("the word after a non-binary gender", () => {
  it("is asked after it, held with it, and shares its number", async () => {
    await openAt("gender");
    await fireEvent.press(row("Non-binary"));
    await press("Continue");
    await title("Would you like to describe your gender in more detail?");
    expect(screen.getByText("Step 2 of 8")).toBeTruthy();
    noProblems();
    await fireEvent.press(row("Genderqueer"));
    await press("Continue");
    await title("Who are you looking for?");
    expect(held()).toMatchObject({
      gender: "non_binary",
      fields: { intent: "casual", identityLabel: "genderqueer" },
    });
    await press("Back");
    await title("Would you like to describe your gender in more detail?");
    expect(row("Genderqueer").props.accessibilityState?.checked).toBe(true);
  });

  it("goes when it is skipped, the other answers kept", async () => {
    await openAt("identityLabel", {
      gender: "non_binary",
      fields: { intent: "casual", identityLabel: "agender" },
    });
    await press("Skip");
    await title("Who are you looking for?");
    expect(held().fields).toEqual({ intent: "casual" });
  });

  it("goes when the gender changes from non-binary, and is not asked of a man", async () => {
    await openAt("gender", {
      gender: "non_binary",
      fields: { intent: "casual", identityLabel: "agender" },
    });
    await fireEvent.press(row("Man"));
    await press("Continue");
    await title("Who are you looking for?");
    expect(held()).toMatchObject({ gender: "man" });
    expect(held().fields).toEqual({ intent: "casual" });
    await press("Back");
    await title("How do you describe yourself?");
  });
});

describe("the consent on the screen that asks whom one seeks (ADR-019 §4)", () => {
  it("goes off when the app leaves the screen, and only then", async () => {
    const appState = appStates();
    await openAt("seeks");
    expect(consentOn()).toBe(true);
    // A call sheet or the control centre over the app is no leaving.
    await appState("inactive");
    expect(consentOn()).toBe(true);
    await appState("background");
    await appState("active");
    expect(consentOn()).toBe(false);
    expect(disabled("Continue")).toBe(true);
  });

  it("is withdrawn at once as its switch goes off, whom one seeks still held and no longer than it was", async () => {
    await openAt("seeks");
    const early = { ...held(), at: Date.now() - 60_000 };
    store.set(HELD, JSON.stringify(early));
    const write = (SecureStore.setItemAsync as jest.Mock).mockClear();
    await fireEvent.press(consent());
    // In memory alone (#877): it waits for no keychain, and the answers' thirty days do not start again.
    expect(consentHeld()).toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect((await readHeldAnswers())?.specialCategory).toBeUndefined();
    expect(held()).toEqual(early);
    expect(held()).toMatchObject({ seeks: ["man"] });
    expect(disabled("Continue")).toBe(true);
  });

  it("holds nothing when a consent not yet given is turned on and off", async () => {
    await openAt("seeks", { specialCategory: undefined, seeks: undefined });
    const before = store.get(HELD);
    await fireEvent.press(consent());
    // Allowed, and still nobody chosen.
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(consent());
    expect(store.get(HELD)).toBe(before);
    expect(consentOn()).toBe(false);
  });

  it("is held with the language it was read in", async () => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: "fi-FI" }]);
    await openAt("seeks", { specialCategory: undefined });
    const agree = screen.getByRole("switch");
    await fireEvent.press(agree);
    await press("Jatka");
    await waitFor(async () =>
      expect((await readHeldAnswers())?.specialCategory).toEqual({ ...CONSENT, locale: "fi" }),
    );
  });
});

describe("the photos, before there is an account to send them to", () => {
  /** The pictures' names, in the card's order. */
  const labels = () =>
    screen.getAllByLabelText(/^Photo \d of \d$/).map((node) => node.props.accessibilityLabel);
  const uris = () =>
    (held().photos as { uri: string }[] | undefined)?.map((photo) => photo.uri) ?? [];

  it("are kept as files of the app's own, two before the walk goes on", async () => {
    await openAt("photos");
    expect(screen.getByText("A new photo is checked before anyone else sees it.")).toBeTruthy();
    expect(screen.getByText("0 photos, at most 6")).toBeTruthy();
    choose(1);
    await press("Add a photo");
    await screen.findByText("1 photo, at most 6");
    expect(disabled("Continue")).toBe(true);
    choose(2);
    await press("Add a photo");
    await screen.findByText("2 photos, at most 6");
    expect(disabled("Continue")).toBe(false);
    expect(labels()).toEqual(["Photo 1 of 2", "Photo 2 of 2"]);
    expect(uris()).toHaveLength(2);
    expect(uris().every((uri) => files.has(uri))).toBe(true);
    // The picker is asked for no more than there is room for.
    expect(library).toHaveBeenLastCalledWith(expect.objectContaining({ selectionLimit: 5 }));
    noProblems();
  });

  it("take the main place and leave the list by their buttons, the file with it", async () => {
    await openAt("photos");
    choose(1, 2, 3);
    await press("Add a photo");
    await screen.findByText("3 photos, at most 6");
    const [one, two, three] = uris();
    await press("Make photo 2 the main photo");
    await waitFor(() => expect(uris()).toEqual([two, one, three]));
    await press("Remove photo 1");
    await screen.findByText("2 photos, at most 6");
    expect(uris()).toEqual([one, three]);
    expect([...files.keys()].sort()).toEqual([one, three].sort());
    await press("Remove photo 1");
    await screen.findByText("1 photo, at most 6");
    await press("Remove photo 1");
    await screen.findByText("0 photos, at most 6");
    expect(held()).not.toHaveProperty("photos");
    expect(files.size).toBe(0);
  });

  it("keep nothing of a pick the phone was still preparing when the walk was left and started over", async () => {
    const view = await openAt("photos");
    const pick = deferred<unknown>();
    library.mockReturnValueOnce(pick.promise);
    const copy = jest.spyOn(File.prototype, "copy");
    await press("Add a photo");
    // Back to the first screen and Start over, while the picker is still up.
    await view.unmount();
    await dropHeldAnswers();
    await act(async () => pick.resolve({ canceled: false, assets: [picked(1)] }));
    // The picture reached the app's folder, and went again: nothing lists it.
    await waitFor(() => expect(copy).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    expect(files.size).toBe(0);
    expect(store.has(HELD)).toBe(false);
  });

  it("stop at six", async () => {
    await openAt("photos");
    choose(1, 2, 3, 4, 5, 6, 7);
    await press("Add a photo");
    await screen.findByText("6 photos, at most 6");
    expect(screen.queryByRole("button", { name: "Add a photo" })).toBeNull();
    expect(uris()).toHaveLength(6);
  });

  it("say that the phone gives no access to them", async () => {
    await openAt("photos");
    library.mockRejectedValueOnce(new Error("no access"));
    await press("Add a photo");
    const said = await screen.findByText(
      "Kumpa could not open your photos. Allow access in the phone's settings and try again.",
    );
    expect(said.props.accessibilityLiveRegion).toBe("assertive");
    expect(held()).not.toHaveProperty("photos");
    // Gone with the next try, and a picker closed says nothing.
    await press("Add a photo");
    await waitFor(() => expect(screen.queryByText(/could not open your photos/)).toBeNull());
    expect(disabled("Add a photo")).toBe(false);
  });

  it("leave out one the phone could not keep, and the count says so", async () => {
    await openAt("photos");
    jest.spyOn(File.prototype, "copy").mockRejectedValueOnce(new Error("no room"));
    choose(1, 2);
    await press("Add a photo");
    await screen.findByText("1 photo, at most 6");
    expect(uris()).toHaveLength(1);
    expect(disabled("Continue")).toBe(true);
  });
});

describe("one's own words", () => {
  it("holds no question left without an answer", async () => {
    await openAt("prompts");
    await addQuestion("My ideal Sunday");
    await addQuestion("Overrated");
    await fireEvent.changeText(screen.getByLabelText("Your answer to: Overrated"), "Brunch");
    await press("Save and continue");
    await title("About you");
    expect(held().prompts).toEqual([{ key: "overrated", answer: "Brunch" }]);
    await press("Back");
    await title("Questions");
    await fireEvent.changeText(screen.getByLabelText("Your answer to: Overrated"), "  ");
    await press("Save and continue");
    await title("About you");
    expect(held()).not.toHaveProperty("prompts");
  });

  it("holds a ready line or one's own words, never both", async () => {
    await openAt("bio", { bioPreset: "photos_speak" });
    await fireEvent.changeText(screen.getByLabelText("About you"), "I bake.");
    await press("Save and continue");
    await waitFor(() => expect(held()).toMatchObject({ bio: "I bake." }));
    expect(held()).not.toHaveProperty("bioPreset");
    const [line] = screen.getAllByRole("radio");
    await fireEvent.press(line as never);
    await press("Save and continue");
    await waitFor(() => expect(held()).toHaveProperty("bioPreset"));
    expect(held()).not.toHaveProperty("bio");
  });

  it("holds nothing of spaces", async () => {
    await openAt("bio");
    await fireEvent.changeText(screen.getByLabelText("About you"), "   ");
    await press("Save and continue");
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(held()).not.toHaveProperty("bio");
    expect(held()).not.toHaveProperty("bioPreset");
  });
});

// Start over on the first screen removes the answers while a change made here
// can still wait for the keychain (#867): what comes back then is nothing, and
// the screen above must not take it for what is held.
describe("answers removed while a change of this screen still waits for the keychain", () => {
  it.each<[string, WalkStep, string, () => Promise<unknown>]>([
    ["a screen's Continue", "seeks", "Who are you looking for?", () => press("Continue")],
    [
      "a photo added",
      "photos",
      "Two photos of you",
      async () => {
        choose(1);
        await press("Add a photo");
      },
    ],
  ])("hands nothing on after %s, and stays where it is", async (_what, step, shown, change) => {
    const start = await holdAnswers({ ...NEEDED, step });
    const handed = jest.fn();
    await renderWithTheme(<Walk held={start} onHeld={handed} onDone={onDone} onBack={onBack} />);
    // The change's read of the keychain waits its turn; the removal goes first.
    const [asked, turn] = [deferred<void>(), deferred<void>()];
    const read = SecureStore.getItemAsync as jest.Mock;
    const plain = read.getMockImplementation() as (...args: unknown[]) => Promise<unknown>;
    read.mockImplementationOnce(async (...args: unknown[]) => {
      asked.resolve();
      await turn.promise;
      return plain(...args);
    });
    await change();
    await asked.promise;
    await act(async () => {
      await dropHeldAnswers();
      turn.resolve();
    });
    expect(handed).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    expect(store.has(HELD)).toBe(false);
    expect(files.size).toBe(0);
    expect(await title(shown)).toBeTruthy();
  });
});
