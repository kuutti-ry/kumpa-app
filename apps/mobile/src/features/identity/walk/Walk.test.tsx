import { CONSENT_VERSIONS } from "@kuutti/i18n";
import { PROMPT_KEYS, type PromptAnswer, type PromptKey } from "@kuutti/schema";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { File } from "expo-file-system";
import { useLocales } from "expo-localization";
import * as SecureStore from "expo-secure-store";
import { useState } from "react";
import { AppState, BackHandler, Platform } from "react-native";
import { writePreference } from "@/lib/preferences";
import { a11yProblems, type HostNode, pressables, scrolls, visit } from "@/test/a11y";
import { fakeAudio } from "@/test/audio";
import { installCropper, openCropper, removeCropper } from "@/test/cropper";
import { deferred } from "@/test/deferred";
import { renderWithTheme } from "@/test/render";
import { FakeXhr } from "@/test/xhr";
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
 * that none of it leaves the phone but a photo, where the API checks them
 * (ADR-090). The pieces the screens share with the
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
const CONSENT = { version: String(CONSENT_VERSIONS.special_category), locale: "en" } as const;
const REFUSED =
  "Remove any e-mail addresses, links, phone numbers or social media handles from your profile. You can share contact details after you match.";
const WITHOUT = "Continue without this";
const AGREE = "I agree to Kuutti ry processing these sensitive answers";

const held = (): Record<string, unknown> => JSON.parse(store.get(HELD) ?? "{}");
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = async (name: string | RegExp) =>
  fireEvent.press(await screen.findByRole("button", { name }));
const disabled = (name: string) => button(name).props.accessibilityState?.disabled === true;
const row = (name: string) =>
  screen.getByRole(/^(radio|checkbox)$/, { name: new RegExp(`^(✓ )?${name}$`) });
const title = (name: string) => screen.findByRole("heading", { name });
/** The three questions a card needs, answered. */
const THREE: PromptAnswer[] = [
  { key: "sunday", answer: "Rye bread" },
  { key: "teach_me", answer: "Chess" },
  { key: "overrated", answer: "Brunch" },
];
/** A question is picked from the list: the page itself with none picked, else behind "Add a question". */
const addQuestion = async (question: string, answer?: string) => {
  await title("Questions");
  const add = screen.queryByRole("button", { name: "Add a question" });
  if (add) await fireEvent.press(add);
  await press(question);
  if (answer === undefined) return;
  await fireEvent.changeText(screen.getByLabelText(`Your answer to: ${question}`), answer);
};
/** One of a picked photo's actions, as a screen reader has them. */
const move = (photo: string, actionName: string) =>
  fireEvent(screen.getByLabelText(photo), "accessibilityAction", { nativeEvent: { actionName } });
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

/** What starts off the card until its box is ticked (#960). */
const OFF = ["religion", "politics"];

/** The profile's answers a card needs. */
const FIELDS = {
  height: 172,
  education: "kandi",
  languages: ["fi"],
  intent: "casual",
} satisfies HeldAnswers["fields"];
/** Everything a card needs but the photos and the questions, as this run holds it. */
const NEEDED: Partial<HeldAnswers> = {
  name: "Aino",
  gender: "woman",
  seeks: ["man"],
  ageWindow: { min: 28, max: 40 },
  fields: FIELDS,
  postalCode: "00530",
  specialCategory: CONSENT,
};
/**
 * The walk opened on one screen, with what is needed and this besides held. The
 * questions come after the photos and the few words after both, so there it
 * holds what the screens before let it past with.
 */
async function openAt(step: WalkStep, more: Partial<HeldAnswers> = {}) {
  const photos =
    step === "prompts" || step === "voice" || step === "bio"
      ? await Promise.all([1, 2].map((n) => keepPhoto(taken(n))))
      : undefined;
  const prompts = step === "voice" || step === "bio" ? THREE : undefined;
  const start = await holdAnswers({ ...NEEDED, photos, prompts, ...more, step });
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

const { __audio } = fakeAudio();
/** The question picked answered aloud, for this many seconds. */
async function record(seconds: number) {
  await press("Record");
  await screen.findByRole("button", { name: "Stop recording" });
  await act(async () => __audio.hear(new Array(seconds * 16_000).fill(900)));
  await press("Stop recording");
  await screen.findByText("Recorded. Tap to listen.");
}

/** The photos on the page now, in all: each is drawn, and no line counts them. */
const listed = (photos: number) =>
  waitFor(() =>
    expect(
      screen
        .queryAllByLabelText(/^Photo \d of \d$/)
        .map((node) => node.props.accessibilityLabel.split(" ").at(-1)),
    ).toEqual(new Array(photos).fill(String(photos))),
  );

const fetchMock = jest.fn();
const xhr = jest.fn();
/** The API says whether it checks photos before the bank (ADR-090); it does not, unless a test says so. */
const checksPhotos = (on: boolean) =>
  fetchMock.mockImplementation(
    async () =>
      new Response(JSON.stringify({ on }), { headers: { "content-type": "application/json" } }),
  );
const RealXhr = globalThis.XMLHttpRequest;
beforeEach(async () => {
  await dropHeldAnswers();
  store.clear();
  files.clear();
  __audio.reset();
  for (const mock of [onDone, onBack, fetchMock, xhr]) mock.mockReset();
  library.mockReset().mockResolvedValue({ canceled: true, assets: null });
  checksPhotos(false);
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  (globalThis as { XMLHttpRequest: unknown }).XMLHttpRequest = xhr;
  // The hundred questions in the list's own order, not shuffled: the first ten can be named.
  await writePreference(
    "promptDeck",
    JSON.stringify({ order: PROMPT_KEYS.map((_, place) => place), at: 0 }),
  );
});
afterEach(() => {
  // Whatever a test did here, nothing of it left the phone: the photos step
  // asks whether photos are checked, and says nothing by asking.
  for (const [request] of fetchMock.mock.calls) {
    expect([request.method, new URL(request.url).pathname, request.body]).toEqual([
      "GET",
      "/photo-check",
      null,
    ]);
  }
  expect(xhr).not.toHaveBeenCalled();
  removeCropper();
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
    ["height", "Always on your card"],
    ["religion", "Show on my card"],
    ["politics", "Show on my card"],
    ["languages", "Show on my card"],
    ["hobbies", "Show on my card"],
    ["zodiac", "Show on my card"],
    ["photos", "Always on your card"],
    ["prompts", "On your card"],
    ["voice", "On your card"],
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
    await press("Sports and wellbeing");
    await fireEvent.press(screen.getByRole("checkbox", { name: "Yoga" }));
    await fireEvent.press(screen.getByLabelText("Show on my card: Hobbies"));
    expect(places("Hidden from your card.")).toEqual({ scrolling: 0, atTheFoot: 1 });
    await press("Continue");
    expect(held()).toMatchObject({
      fields: { hobbies: ["yoga"] },
      hiddenFields: [...OFF, "hobbies"],
    });
  });
});

describe("the religion and the parties start off the card (#960)", () => {
  const boxOf = (name: string) => screen.getByLabelText(`Show on my card: ${name}`);
  const ticked = (name: string) => boxOf(name).props.accessibilityState?.checked;

  it.each([
    ["religion", "Religion", "Agnostic", { religion: "agnostic" }, "politics"],
    ["politics", "Parties you could vote for", "Greens", { politics: ["vihr"] }, "religion"],
  ] as const)(
    "asks %s with its box unticked, and holds the answer off the card, or on it once the box is ticked",
    async (step, name, answer, fields, other) => {
      const view = await openAt(step);
      expect(ticked(name)).toBe(false);
      await fireEvent.press(row(answer));
      expect(ticked(name)).toBe(false);
      await press("Continue");
      expect(held()).toMatchObject({ fields, hiddenFields: OFF });
      await view.unmount();

      await openAt(step);
      await fireEvent.press(row(answer));
      await fireEvent.press(boxOf(name));
      expect(ticked(name)).toBe(true);
      await press("Continue");
      expect(held()).toMatchObject({ fields, hiddenFields: [other] });
    },
  );

  it("starts every other box ticked", async () => {
    await openAt("lifestyle");
    for (const name of ["Smoking", "Pets"]) expect(ticked(name)).toBe(true);
  });

  it("leaves the box as it was held with an answer given before", async () => {
    await openAt("religion", { fields: { ...FIELDS, religion: "agnostic" } });
    expect(ticked("Religion")).toBe(true);
  });
});

describe("the walk before the bank (#863, ADR-010 §23)", () => {
  it("asks everything in its order, holds each answer as its screen is left, and logs none of it", async () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      jest.spyOn(console, level).mockImplementation(() => undefined),
    );
    await renderWithTheme(<Harness start={null} />);

    await title("What should we call you?");
    expect(screen.getByText("About you 1 of 6")).toBeTruthy();
    expect(screen.getByText("Always on your card")).toBeTruthy();
    expect(disabled("Continue")).toBe(true);
    await fireEvent.changeText(screen.getByLabelText("Name on your card"), "   ");
    expect(disabled("Continue")).toBe(true);
    await fireEvent.changeText(screen.getByLabelText("Name on your card"), "  Aino ");
    noProblems();
    await press("Continue");

    await title("How do you describe yourself?");
    expect(screen.getByText("About you 2 of 6")).toBeTruthy();
    expect(held()).toMatchObject({ name: "Aino", step: "gender" });
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Woman"));
    noProblems();
    await press("Continue");

    await title("How tall are you?");
    expect(screen.getByText("About you 3 of 6")).toBeTruthy();
    expect(held()).toMatchObject({ gender: "woman" });
    await fireEvent(screen.getByRole("adjustable", { name: "Height" }), "accessibilityAction", {
      nativeEvent: { actionName: "decrement" },
    });
    noProblems();
    await press("Continue");

    await title("Where do you live?");
    expect(screen.getByText("About you 4 of 6")).toBeTruthy();
    expect(held()).toMatchObject({ fields: { height: 174 } });
    expect(disabled("Continue")).toBe(true);
    await fireEvent.changeText(screen.getByLabelText("Postal code"), "00530");
    await title("What should your card show?");
    await fireEvent.press(row("Kallio"));
    noProblems();
    await press("Continue");

    await title("Education");
    expect(screen.getByText("About you 5 of 6")).toBeTruthy();
    expect(held()).toMatchObject({ postalCode: "00530", showArea: true });
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Master's or YAMK"));
    noProblems();
    await press("Continue");

    await title("Which languages do you speak?");
    expect(screen.getByText("About you 6 of 6")).toBeTruthy();
    expect(held()).toMatchObject({ fields: { height: 174, education: "maisteri" } });
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Finnish"));
    await fireEvent.press(row("Swedish"));
    noProblems();
    await press("Continue");

    await title("Who are you looking for?");
    expect(screen.getByText("Looking for 1 of 4")).toBeTruthy();
    expect(screen.getByText("Never shown to anyone. Only used for matching.")).toBeTruthy();
    expect(held()).toMatchObject({ fields: { languages: ["fi", "sv"] } });
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Men"));
    // Chosen, and not without the consent.
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(consent());
    noProblems();
    await press("Continue");

    await title("What age range?");
    expect(screen.getByText("Looking for 2 of 4")).toBeTruthy();
    expect(held()).toMatchObject({ seeks: ["man"] });
    expect(held()).not.toHaveProperty("specialCategory");
    await fireEvent(screen.getByRole("adjustable", { name: "Youngest" }), "accessibilityAction", {
      nativeEvent: { actionName: "increment" },
    });
    noProblems();
    await press("Continue");

    await title("What are you here for?");
    expect(screen.getByText("Looking for 3 of 4")).toBeTruthy();
    expect(held()).toMatchObject({ ageWindow: { min: 19, max: 99 } });
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Something casual"));
    noProblems();
    await press("Continue");

    await title("Relationship structure");
    expect(screen.getByText("Looking for 4 of 4")).toBeTruthy();
    expect(held()).toMatchObject({ fields: { intent: "casual" } });
    await fireEvent.press(row("Monogamous"));
    noProblems();
    await press("Continue");

    await title("Tell a little more?");
    expect(screen.queryByText(/ \d of \d$/)).toBeNull();
    expect(held()).toMatchObject({ fields: { monogamy: "monogamous" }, step: "offer" });
    noProblems();
    await press("Tell more");

    for (const [at, name] of [
      "Religion",
      "Parties you could vote for",
      "Lifestyle",
      "Kids",
      "Work",
      "Hobbies",
      "Star sign",
    ].entries()) {
      await title(name);
      expect(screen.getByText(`More about you ${at + 1} of 7`)).toBeTruthy();
      noProblems();
      if (name === "Religion") await fireEvent.press(row("Agnostic"));
      await press("Continue");
    }

    await title("Two photos of you");
    expect(screen.getByText("Photos and words 1 of 4")).toBeTruthy();
    expect(held()).toMatchObject({ fields: { religion: "agnostic" }, step: "photos" });
    expect(disabled("Continue")).toBe(true);
    choose(1, 2);
    await press("Add a photo");
    await listed(2);
    noProblems();
    await press("Continue");

    await title("Questions");
    expect(screen.getByText("Photos and words 2 of 4")).toBeTruthy();
    expect(disabled("Continue")).toBe(true);
    noProblems();
    await addQuestion("My ideal Sunday", " Rye bread ");
    await addQuestion("Teach me", "Chess");
    expect(disabled("Continue")).toBe(true);
    await addQuestion("Overrated", "Brunch");
    noProblems();
    await press("Continue");

    await title("Let them hear you");
    expect(screen.getByText("Photos and words 3 of 4")).toBeTruthy();
    expect(held()).toMatchObject({ prompts: THREE, step: "voice" });
    await fireEvent.press(row("My worst joke"));
    await record(2);
    noProblems();
    await press("Continue");

    await title("About you");
    expect(screen.getByText("Photos and words 4 of 4")).toBeTruthy();
    expect(held()).toMatchObject({ voice: { question: "worst_joke", durationMs: 2000 } });
    await fireEvent.changeText(screen.getByLabelText("About you"), " I bake. ");
    noProblems();
    await press("Continue");

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    const photos = held().photos as { uri: string }[];
    const voice = held().voice as { uri: string };
    expect(held()).toEqual({
      name: "Aino",
      gender: "woman",
      seeks: ["man"],
      ageWindow: { min: 19, max: 99 },
      postalCode: "00530",
      showArea: true,
      fields: {
        height: 174,
        education: "maisteri",
        languages: ["fi", "sv"],
        intent: "casual",
        monogamy: "monogamous",
        religion: "agnostic",
      },
      hiddenFields: OFF,
      prompts: THREE,
      voice,
      bio: "I bake.",
      photos,
      // Walked to its end: the terms are the screen to go on from.
      step: "terms",
      at: expect.any(Number),
    });
    // The photos and the recording are files of the app's own, and the store holds only where they lie.
    expect(photos).toHaveLength(2);
    expect([...files.keys()].sort()).toEqual([...photos, voice].map(({ uri }) => uri).sort());
    expect((await readHeldAnswers())?.specialCategory).toEqual(CONSENT);
    // No answer in a log: a name, whom one seeks, a home or the words.
    const logged = JSON.stringify(logs.flatMap((log) => log.mock.calls));
    for (const word of [
      "Aino",
      "00530",
      "agnostic",
      "Rye bread",
      "I bake",
      "kumpa-held-photos",
      "kumpa-voice",
      "worst_joke",
    ]) {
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
    await title("Which languages do you speak?");
    expect(row("Finnish").props.accessibilityState?.checked).toBe(true);
    await press("Back");
    await title("Education");
    expect(row("Bachelor's or AMK").props.accessibilityState?.checked).toBe(true);
    await press("Back");
    await title("Where do you live?");
    expect(screen.getByLabelText("Postal code").props.value).toBe("00530");
    expect(row("Helsinki").props.accessibilityState?.checked).toBe(true);
    await press("Back");
    await title("How tall are you?");
    expect(screen.getByRole("adjustable", { name: "Height" }).props.accessibilityValue).toEqual(
      expect.objectContaining({ now: 172, text: "172\u00a0cm" }),
    );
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
    // As the phone does it: the last to listen is asked first.
    const keys: (() => unknown)[] = [];
    const key = () => keys.at(-1)?.();
    listen.mockImplementation((_event, listener) => {
      const own = () => listener({} as never);
      keys.push(own);
      return { remove: () => void keys.splice(keys.indexOf(own), 1) };
    });
    const view = await openAt("gender");
    await act(async () => expect(key()).toBe(true));
    await title("What should we call you?");
    await act(async () => expect(key()).toBe(true));
    expect(onBack).toHaveBeenCalledTimes(1);
    await view.unmount();
    expect(keys).toEqual([]);

    // The list of questions over the cards is a page of its own, which the key leaves alone.
    await openAt("prompts", { prompts: THREE });
    await press("Add a question");
    await title("Add a question");
    await act(async () => expect(key()).toBe(true));
    await title("Questions");
    await act(async () => expect(key()).toBe(true));
    await title("Two photos of you");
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

describe("what a card needs, asked before the offer (the maintainer, 28/12/2026)", () => {
  /** The profile's answers without one of them. */
  const without = (key: keyof typeof FIELDS) => {
    const { [key]: _gone, ...fields } = FIELDS;
    return { fields } as unknown as Partial<HeldAnswers>;
  };

  it("holds the height its wheel stands at, turned or not, in centimetres", async () => {
    const view = await openAt("height", without("height"));
    const wheel = () => screen.getByRole("adjustable", { name: "Height" });
    // What stands in the band is the answer the button takes: nothing says that there is none.
    expect(wheel().props.accessibilityValue).toMatchObject({ now: 175, text: "175\u00a0cm" });
    await press("Continue");
    await title("Where do you live?");
    expect(held()).toMatchObject({ fields: { height: 175 }, step: "home" });
    await view.unmount();

    await openAt("height");
    await fireEvent(wheel(), "accessibilityAction", { nativeEvent: { actionName: "increment" } });
    await press("Continue");
    await title("Where do you live?");
    expect(held()).toMatchObject({ fields: { height: 173 } });
  });

  it("asks with the code what the card is to name, and holds the area only when it is chosen", async () => {
    await openAt("home", { postalCode: undefined });
    expect(disabled("Continue")).toBe(true);
    const type = (digits: string) =>
      fireEvent.changeText(screen.getByLabelText("Postal code"), digits);
    await type("0053");
    expect(disabled("Continue")).toBe(true);
    await type("00530");
    await title("What should your card show?");
    expect(row("Helsinki").props.accessibilityState?.checked).toBe(true);
    await fireEvent.press(row("Kallio"));
    await press("Continue");
    await title("Education");
    expect(held()).toMatchObject({ postalCode: "00530", showArea: true });

    await press("Back");
    await title("Where do you live?");
    await fireEvent.press(row("Helsinki"));
    await press("Continue");
    await title("Education");
    expect(held()).toMatchObject({ postalCode: "00530" });
    expect(held()).not.toHaveProperty("showArea");
  });

  it("waits for the level of education alone, and says which that is", async () => {
    await openAt("education", without("education"));
    expect(
      screen.getByLabelText("Education level, Needed before your card can be shown"),
    ).toBeTruthy();
    expect(screen.getByText("* Needed before your card can be shown")).toBeTruthy();
    await fireEvent.press(row("Aalto University"));
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Doctorate"));
    await press("Continue");
    await title("Which languages do you speak?");
    expect(held()).toMatchObject({ fields: { education: "tohtori", university: ["aalto"] } });
  });

  it("waits for one language", async () => {
    await openAt("languages", without("languages"));
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Finnish"));
    expect(disabled("Continue")).toBe(false);
    await fireEvent.press(row("Finnish"));
    expect(disabled("Continue")).toBe(true);
  });

  it.each<WalkStep>([
    "name",
    "gender",
    "height",
    "home",
    "education",
    "languages",
    "seeks",
    "ages",
    "intent",
    "offer",
    "photos",
    "prompts",
  ])("does not offer to leave %s", async (step) => {
    await openAt(step);
    expect(screen.queryByRole("button", { name: /^(Ask me later|Skip)$/ })).toBeNull();
  });
});

describe("the questions that can wait", () => {
  it("A question that can wait is left with Ask me later", async () => {
    await openAt("monogamy", {
      fields: { ...FIELDS, languages: ["fi"], monogamy: "figuring_out" },
    });
    expect(screen.getByText("If you skip a question, it won’t appear on your card.")).toBeTruthy();
    await fireEvent.press(row("Monogamous"));
    await press("Ask me later");
    await title("Tell a little more?");
    // As it was held before the screen, not as it was chosen on it.
    expect(held()).toMatchObject({ fields: { monogamy: "figuring_out" }, step: "offer" });
    await press("Back");
    await title("Relationship structure");
    expect(row("Still figuring it out").props.accessibilityState?.checked).toBe(true);
  });

  it.each<[WalkStep, string, string]>([
    ["monogamy", "Relationship structure", "Tell a little more?"],
    ["religion", "Religion", "Parties you could vote for"],
    ["politics", "Parties you could vote for", "Lifestyle"],
    ["lifestyle", "Lifestyle", "Kids"],
    ["kids", "Kids", "Work"],
    ["work", "Work", "Hobbies"],
    ["hobbies", "Hobbies", "Star sign"],
    ["zodiac", "Star sign", "Two photos of you"],
  ])("lets %s wait, holding nothing", async (step, name, next) => {
    await openAt(step);
    await title(name);
    await press("Ask me later");
    await title(next);
    expect(held().fields).toEqual(FIELDS);
  });

  it("ends the walk when the last screen waits, with the words typed there held nowhere", async () => {
    await openAt("bio");
    await fireEvent.changeText(screen.getByLabelText("About you"), "I bake.");
    await press("Ask me later");
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(held()).not.toHaveProperty("bio");
  });

  it("counts what is answered where a screen asks several, a switch apart, and not where it asks one", async () => {
    // One question's answer is in sight: "1 of 1 answered" said nothing (the maintainer, 28/12/2026).
    const view = await openAt("religion", {
      fields: { ...FIELDS, languages: ["fi"], religion: "agnostic" },
    });
    expect(screen.queryByText(/ answered$/)).toBeNull();
    await view.unmount();
    await openAt("work", {
      fields: { ...FIELDS, languages: ["fi"], hideFromField: true, status: ["student"] },
    });
    expect(screen.getByText("1 of 3 answered")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Job title"), "Baker");
    expect(screen.getByText("2 of 3 answered")).toBeTruthy();
  });

  it("holds what is left off the card with the answers, and what starts off it alone once the rest is shown", async () => {
    await openAt("zodiac", { fields: { ...FIELDS, languages: ["fi"], zodiac: "leo" } });
    await fireEvent.press(screen.getByLabelText("Show on my card: Star sign"));
    await press("Continue");
    await title("Two photos of you");
    expect(held()).toMatchObject({ hiddenFields: [...OFF, "zodiac"] });
    await press("Back");
    await title("Star sign");
    await fireEvent.press(screen.getByLabelText("Show on my card: Star sign"));
    await press("Continue");
    await title("Two photos of you");
    expect(held().hiddenFields).toEqual(OFF);
  });
});

describe("the offer in the middle of the walk", () => {
  it("The offer to tell more stands before the questions that can wait", async () => {
    // Not now: the photos and the three questions, which everybody is asked, and nothing after them.
    const view = await openAt("offer");
    await press("Not now");
    await title("Two photos of you");
    expect(screen.getByText("Photos and words 1 of 2")).toBeTruthy();
    choose(1, 2);
    await press("Add a photo");
    await listed(2);
    await press("Continue");
    await addQuestion("My ideal Sunday", "Rye bread");
    await addQuestion("Teach me", "Chess");
    await addQuestion("Overrated", "Brunch");
    await press("Continue");
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(held()).toMatchObject({ prompts: THREE, passed: true, step: "terms" });
    await view.unmount();

    await openAt("offer");
    await press("Tell more");
    await title("Religion");
    expect(held()).not.toHaveProperty("passed");
  });

  it("stays turned down for a walk the system ended: from the photos to the terms, and back to the offer", async () => {
    const view = await openAt("offer");
    await press("Not now");
    await title("Two photos of you");
    expect(held()).toMatchObject({ step: "photos", passed: true });
    await view.unmount();

    const photos = await Promise.all([1, 2].map((n) => keepPhoto(taken(n))));
    const again = await renderWithTheme(
      <Harness start={await holdAnswers({ photos, prompts: THREE })} />,
    );
    await title("Two photos of you");
    await press("Continue");
    await title("Questions");
    await press("Continue");
    // Never the few words about oneself, which the offer turned down passes too.
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(held()).toMatchObject({ step: "terms", passed: true });
    await again.unmount();

    // Back from the terms: the walk's last screen on this way, the questions.
    await renderWithTheme(<Harness start={await readHeldAnswers()} />);
    await title("Questions");
    await press("Back");
    await title("Two photos of you");
    await press("Back");
    await title("Tell a little more?");
  });

  it("goes back from the photos to the offer once turned down, where it can be taken up", async () => {
    await openAt("offer");
    await press("Not now");
    await title("Two photos of you");
    await press("Back");
    await title("Tell a little more?");
    expect(held()).toMatchObject({ passed: true });
    await press("Tell more");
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
    const places: [WalkStep, string, string, string, string, Partial<HeldAnswers>][] = [
      [
        "name",
        "What should we call you?",
        "Name on your card",
        "a@example.org",
        "Aino",
        { name: undefined },
      ],
      ["work", "Work", "Job title", "Baker +358 40 1234567", "Baker", {}],
      [
        "prompts",
        "Questions",
        "Your answer to: My ideal Sunday",
        "Instagram: @aino_example",
        "Rye",
        { prompts: THREE },
      ],
      ["bio", "About you", "About you", "See www.example.org", "I bake.", {}],
    ];
    for (const [step, heading, label, contact, plain, start] of places) {
      const view = await openAt(step, start);
      await title(heading);
      const before = store.get(HELD);
      await type(label, contact);
      // Said while it is typed, and the way on waits: nothing of it is held.
      expect(screen.getByText(REFUSED).props.accessibilityLiveRegion).toBe("assertive");
      expect(disabled("Continue")).toBe(true);
      await press("Continue");
      expect(screen.getByRole("heading", { name: heading })).toBeTruthy();
      expect(screen.getByLabelText(label).props.value).toBe(contact);
      expect(store.get(HELD)).toBe(before);
      // Without it the refusal is gone at once, and the walk goes on.
      await type(label, plain);
      expect(screen.queryByText(REFUSED)).toBeNull();
      await press("Continue");
      await waitFor(() => expect(JSON.stringify(held())).toContain(`"${plain}"`));
      await view.unmount();
      await dropHeldAnswers();
    }
  });

  it("no longer says so on the screen before", async () => {
    await openAt("bio");
    await fireEvent.changeText(screen.getByLabelText("About you"), "a@example.org");
    expect(screen.getByText(REFUSED)).toBeTruthy();
    await press("Back");
    await title("Let them hear you");
    expect(screen.queryByText(REFUSED)).toBeNull();
  });

  it("is held by no other screen after Back, and stops none of them", async () => {
    await openAt("work");
    await fireEvent.changeText(screen.getByLabelText("Job title"), "Baker @aino_example");
    expect(screen.getByText(REFUSED)).toBeTruthy();
    await press("Back");
    await title("Kids");
    await press("Continue");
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
    expect(screen.getByText("About you 2 of 6")).toBeTruthy();
    noProblems();
    await fireEvent.press(row("Genderqueer"));
    await press("Continue");
    await title("How tall are you?");
    expect(held()).toMatchObject({
      gender: "non_binary",
      fields: { ...FIELDS, identityLabel: "genderqueer" },
    });
    await press("Back");
    await title("Would you like to describe your gender in more detail?");
    expect(row("Genderqueer").props.accessibilityState?.checked).toBe(true);
  });

  it("goes when it is skipped, the other answers kept", async () => {
    await openAt("identityLabel", {
      gender: "non_binary",
      fields: { ...FIELDS, languages: ["fi"], identityLabel: "agender" },
    });
    await press("Skip");
    await title("How tall are you?");
    expect(held().fields).toEqual(FIELDS);
  });

  it("goes when the gender changes from non-binary, and is not asked of a man", async () => {
    await openAt("gender", {
      gender: "non_binary",
      fields: { ...FIELDS, languages: ["fi"], identityLabel: "agender" },
    });
    await fireEvent.press(row("Man"));
    await press("Continue");
    await title("How tall are you?");
    expect(held()).toMatchObject({ gender: "man" });
    expect(held().fields).toEqual(FIELDS);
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
    await listed(0);
    choose(1);
    await press("Add a photo");
    await listed(1);
    expect(disabled("Continue")).toBe(true);
    choose(2);
    await press("Add a photo");
    await listed(2);
    expect(disabled("Continue")).toBe(false);
    expect(labels()).toEqual(["Photo 1 of 2", "Photo 2 of 2"]);
    expect(uris()).toHaveLength(2);
    expect(uris().every((uri) => files.has(uri))).toBe(true);
    // The picker is asked for no more than there is room for.
    expect(library).toHaveBeenLastCalledWith(expect.objectContaining({ selectionLimit: 5 }));
    noProblems();
  });

  it("change their order by their actions and leave the list by their buttons, the file with it", async () => {
    await openAt("photos");
    choose(1, 2, 3);
    await press("Add a photo");
    await listed(3);
    const [one, two, three] = uris();
    await move("Photo 2 of 3", "moveEarlier");
    await waitFor(() => expect(uris()).toEqual([two, one, three]));
    await press("Remove photo 1");
    await listed(2);
    expect(uris()).toEqual([one, three]);
    expect([...files.keys()].sort()).toEqual([one, three].sort());
    await press("Remove photo 1");
    await listed(1);
    await press("Remove photo 1");
    await listed(0);
    expect(held()).not.toHaveProperty("photos");
    expect(files.size).toBe(0);
  });

  it("take a caption each, held with its photo through a move and a restart, and gone with No caption", async () => {
    const view = await openAt("photos");
    choose(1, 2);
    await press("Add a photo");
    await listed(2);
    const [one, two] = uris();
    const lines = () =>
      (held().photos as { uri: string; caption?: string }[]).map(({ uri, caption }) => [
        uri,
        caption,
      ]);
    const pick = async (position: number, caption: string) => {
      await press(`Caption of photo ${position}`);
      await fireEvent.press(await screen.findByRole("radio", { name: caption }));
    };
    await pick(2, "Travelling");
    await waitFor(() =>
      expect(lines()).toEqual([
        [one, undefined],
        [two, "travelling"],
      ]),
    );
    await move("Photo 2 of 2", "moveEarlier");
    await waitFor(() =>
      expect(lines()).toEqual([
        [two, "travelling"],
        [one, undefined],
      ]),
    );
    // Both photos still there: the walk goes on as it did without one.
    expect(files.size).toBe(2);
    expect(disabled("Continue")).toBe(false);

    // The app ended by the system and opened again: what the store gives back has it.
    await view.unmount();
    await renderWithTheme(<Harness start={await readHeldAnswers()} />);
    await title("Two photos of you");
    expect(button("Caption of photo 1").props.accessibilityValue).toEqual({ text: "Travelling" });
    expect(button("Caption of photo 2").props.accessibilityValue).toEqual({ text: "No caption" });
    await pick(1, "No caption");
    await waitFor(() =>
      expect(lines()).toEqual([
        [two, undefined],
        [one, undefined],
      ]),
    );
    expect(store.get(HELD)).not.toContain("caption");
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

  it("have the way on wait while the API looks at one, and take what it lets through (ADR-090)", async () => {
    checksPhotos(true);
    FakeXhr.install();
    const answers: Array<(refused: string | null) => void> = [];
    class Slow extends FakeXhr {
      override send(): void {
        answers.push((refused) => {
          this.status = 200;
          this.responseText = JSON.stringify({ refused });
          this.onload?.();
        });
      }
    }
    (globalThis as { XMLHttpRequest: unknown }).XMLHttpRequest = Slow;
    await openAt("photos", { withoutPhotos: true });
    await screen.findByText(/is sent to us to be checked/);
    choose(1, 2, 3);
    await press("Add a photo");
    await screen.findByText("Checking 3 photos…");
    expect(disabled("Continue")).toBe(true);
    expect(disabled(WITHOUT)).toBe(true);
    for (const refused of [null, "no_person", null]) {
      await waitFor(() => expect(answers).toHaveLength(1));
      await act(async () => answers.shift()?.(refused));
    }
    await listed(2);
    expect(uris()).toHaveLength(2);
    expect(screen.getByText("Not accepted. A profile photo has to show you.")).toBeTruthy();
    // The refused one is no reason to wait: two are there.
    await waitFor(() => expect(disabled("Continue")).toBe(false));
  });

  it("give their place to what is cut from them, the caption kept and the old file gone (#959)", async () => {
    installCropper();
    await openAt("photos");
    choose(1, 2);
    await press("Add a photo");
    await listed(2);
    const [one, two] = uris();
    await press("Caption of photo 2");
    await fireEvent.press(await screen.findByRole("radio", { name: "Travelling" }));
    openCropper.mockResolvedValue({ path: "file:///cache/cut.jpg" });
    await press("Crop photo 2");
    await waitFor(() => expect(uris()[1]).not.toBe(two));
    const [still, cut] = uris();
    expect(still).toBe(one);
    expect([...files.keys()].sort()).toEqual([one, cut].sort());
    expect((held().photos as { caption?: string }[])[1]?.caption).toBe("travelling");
    expect(disabled("Continue")).toBe(false);
  });

  it("give no other photo's place to what was cut from one taken off the list meanwhile", async () => {
    installCropper();
    await openAt("photos");
    choose(1, 2);
    await press("Add a photo");
    await listed(2);
    const [, two] = uris();
    const cut = deferred<unknown>();
    openCropper.mockReturnValueOnce(cut.promise);
    await press("Crop photo 1");
    // The page left and opened again does not wait for the cropper of the one before it.
    await press("Back");
    await press("Continue");
    await listed(2);
    await press("Remove photo 1");
    await listed(1);
    await act(async () => cut.resolve({ path: "file:///cache/cut.jpg" }));
    await waitFor(() => expect(openCropper).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    expect(uris()).toEqual([two]);
    expect([...files.keys()]).toEqual([two]);
  });

  it("stay six at most when a pick of a page left and opened again comes back", async () => {
    await openAt("photos");
    const pick = deferred<unknown>();
    library.mockReturnValueOnce(pick.promise);
    await press("Add a photo");
    await press("Back");
    await press("Continue");
    choose(1, 2, 3, 4, 5);
    await press("Add a photo");
    await listed(5);
    const before = uris();
    await act(async () => pick.resolve({ canceled: false, assets: [picked(6), picked(7)] }));
    await listed(6);
    expect(uris().slice(0, 5)).toEqual(before);
    // The one with no place left is gone from the phone too.
    expect([...files.keys()].sort()).toEqual([...uris()].sort());
  });

  it("stay as they were when the phone has no room for what was cut", async () => {
    installCropper();
    await openAt("photos");
    choose(1);
    await press("Add a photo");
    await listed(1);
    const before = uris();
    openCropper.mockResolvedValue({ path: "file:///cache/cut.jpg" });
    // The cropper's file is taken over; keeping it as a held photo fails.
    const copy = jest.spyOn(File.prototype, "copy");
    copy
      .mockImplementationOnce(async function (this: File, to) {
        files.set((to as File).uri, "cut");
      })
      .mockRejectedValueOnce(new Error("no room"));
    await press("Crop photo 1");
    await screen.findByText("That didn’t work. Try again.");
    expect(uris()).toEqual(before);
    expect([...files.keys()]).toEqual(before);
    await listed(1);
  });

  it("go with all that was held when the phone's store refuses the change, the new file too", async () => {
    installCropper();
    await openAt("photos");
    choose(1);
    await press("Add a photo");
    await listed(1);
    openCropper.mockResolvedValue({ path: "file:///cache/cut.jpg" });
    const write = SecureStore.setItemAsync as jest.Mock;
    const real = write.getMockImplementation();
    write.mockImplementation(async () => {
      throw new Error("full");
    });
    try {
      await press("Crop photo 1");
      await screen.findByText("That didn’t work. Try again.");
    } finally {
      write.mockImplementation(real);
    }
    expect(uris()).toEqual([]);
    expect(files.size).toBe(0);
    await listed(0);
  });

  it("stop at six", async () => {
    await openAt("photos");
    choose(1, 2, 3, 4, 5, 6, 7);
    await press("Add a photo");
    await listed(6);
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

  it("leave out one the phone could not keep, and the line under them says so", async () => {
    await openAt("photos");
    jest.spyOn(File.prototype, "copy").mockRejectedValueOnce(new Error("no room"));
    choose(1, 2);
    await press("Add a photo");
    await listed(1);
    expect(screen.getByText("One of the photos cannot be used.")).toBeTruthy();
    expect(uris()).toHaveLength(1);
    expect(disabled("Continue")).toBe(true);
    expect(button(WITHOUT)).toBeTruthy();
  });

  it("Somebody whose photos cannot be opened goes on without them", async () => {
    const view = await openAt("photos", { prompts: THREE });
    // Nobody is offered it before something fails.
    expect(screen.queryByRole("button", { name: WITHOUT })).toBeNull();
    library.mockRejectedValueOnce(new Error("no access"));
    await press("Add a photo");
    await screen.findByText(/could not open your photos/);
    expect(disabled("Continue")).toBe(true);
    noProblems();
    await press(WITHOUT);
    await title("Questions");
    expect(held()).toMatchObject({ withoutPhotos: true, step: "prompts" });
    expect(held()).not.toHaveProperty("photos");

    // The app ended and opened again goes on from there, and never back for the photos.
    await view.unmount();
    await renderWithTheme(<Harness start={await readHeldAnswers()} />);
    await title("Questions");
    await press("Back");
    await title("Two photos of you");
    // Passed once, the way on without them still stands; two photos make it Continue's again.
    expect(button(WITHOUT)).toBeTruthy();
    choose(1, 2);
    await press("Add a photo");
    await listed(2);
    expect(screen.queryByRole("button", { name: WITHOUT })).toBeNull();
    await press("Continue");
    await title("Questions");
    expect(held()).not.toHaveProperty("withoutPhotos");
  });

  it("are not said to be kept when the phone's store refuses them, and the walk can go on without (#922)", async () => {
    await openAt("photos");
    const write = SecureStore.setItemAsync as jest.Mock;
    const real = write.getMockImplementation();
    write.mockImplementation(async () => {
      throw new Error("full");
    });
    try {
      choose(1);
      await press("Add a photo");
      await screen.findByText("This photo cannot be used.");
    } finally {
      write.mockImplementation(real);
    }
    expect(button(WITHOUT)).toBeTruthy();
  });
});

describe("one's own words", () => {
  const answer = (question: string) => screen.getByLabelText(`Your answer to: ${question}`);

  it("goes on from three questions answered, says how many are, and holds none left without an answer", async () => {
    await openAt("prompts");
    expect(screen.getByText("0 of 3 answered")).toBeTruthy();
    await addQuestion("My ideal Sunday", "Rye bread");
    await addQuestion("Teach me", "Chess");
    await addQuestion("Overrated", "   ");
    // Three picked are not three answered: spaces are no answer.
    expect(screen.getByText("2 of 3 answered")).toBeTruthy();
    expect(disabled("Continue")).toBe(true);
    await addQuestion("A good first date is", "A swim");
    // The count stands over the button, where no list hides it.
    expect(scrolls(screen.getByText("3 of 3 answered"))).toBe(false);
    await press("Continue");
    await title("Let them hear you");
    expect(held().prompts).toEqual([
      { key: "sunday", answer: "Rye bread" },
      { key: "teach_me", answer: "Chess" },
      { key: "first_date", answer: "A swim" },
    ]);
    await press("Back");
    await title("Questions");
    await fireEvent.changeText(answer("Teach me"), "  ");
    expect(disabled("Continue")).toBe(true);
  });

  it("takes three to six, and counts to six once there are more than three", async () => {
    await openAt("prompts", { prompts: THREE });
    await addQuestion("Never again", "Camping");
    expect(screen.getByText("4 of 6 answered")).toBeTruthy();
    expect(disabled("Continue")).toBe(false);
    await addQuestion("My hidden talent", "Knots");
    await addQuestion("My unpopular opinion", "Salmiakki");
    expect(screen.getByText("6 of 6 answered")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add a question" })).toBeNull();
    await press("Continue");
    await title("Let them hear you");
    expect((held().prompts as { key: PromptKey }[]).map((prompt) => prompt.key)).toEqual([
      "sunday",
      "teach_me",
      "overrated",
      "never_again",
      "hidden_talent",
      "unpopular_opinion",
    ]);
  });

  it("picks another question on a page of its own, which its arrow leaves, the cards as they were", async () => {
    await openAt("prompts", { prompts: THREE });
    expect(screen.queryByRole("button", { name: "Show other questions" })).toBeNull();
    await press("Add a question");
    await title("Add a question");
    // The list alone, with the button for ten others in the page's corner: no way on, and no count.
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    expect(screen.queryByText(/Photos and words|answered$/)).toBeNull();
    expect(scrolls(button("Show other questions"))).toBe(false);
    noProblems();
    await press("Back");
    await title("Questions");
    expect(answer("My ideal Sunday").props.value).toBe("Rye bread");
    expect(screen.getByText("3 of 3 answered")).toBeTruthy();
  });

  it("brings ten other questions, the answers as they were, and takes another in the place of one", async () => {
    await openAt("prompts", { prompts: THREE });
    await press("Change the question: Teach me");
    await title("Change question");
    await press("Show other questions");
    expect(screen.queryByRole("button", { name: "A good first date is" })).toBeNull();
    await press("A bad day is saved by");
    await title("Questions");
    expect(answer("A bad day is saved by").props.value).toBe("Chess");
    await press("Continue");
    await title("Let them hear you");
    expect((held().prompts as { key: PromptKey }[]).map((prompt) => prompt.key)).toEqual([
      "sunday",
      "bad_day",
      "overrated",
    ]);
  });

  it("holds nothing of spaces", async () => {
    await openAt("bio");
    await fireEvent.changeText(screen.getByLabelText("About you"), "   ");
    await press("Continue");
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(held()).not.toHaveProperty("bio");
  });
});

describe("the question answered aloud (ADR-086)", () => {
  const voiceFiles = () => [...files.keys()].filter((uri) => uri.includes("kumpa-voice"));

  it("holds nothing where nothing was recorded, a question picked or not", async () => {
    await openAt("voice");
    expect(screen.getByText("Pick a question and record up to 30 seconds.")).toBeTruthy();
    // Those answered in writing are not asked again.
    expect(screen.queryByRole("radio", { name: "My ideal Sunday" })).toBeNull();
    await fireEvent.press(row("My worst joke"));
    await press("Continue");
    await title("About you");
    expect(held()).not.toHaveProperty("voice");
  });

  it("waits with its ways on while the microphone is open", async () => {
    await openAt("voice");
    await fireEvent.press(row("My worst joke"));
    await press("Record");
    await screen.findByRole("button", { name: "Stop recording" });
    expect(disabled("Continue")).toBe(true);
    expect(disabled("Ask me later")).toBe(true);
    await act(async () => __audio.hear(new Array(32_000).fill(900)));
    await press("Stop recording");
    await screen.findByText("Recorded. Tap to listen.");
    expect(disabled("Continue")).toBe(false);
    expect(disabled("Ask me later")).toBe(false);
  });

  it("shows the one held again, and holds the new one alone in its place", async () => {
    await openAt("voice");
    await fireEvent.press(row("My worst joke"));
    await record(2);
    await press("Continue");
    await title("About you");
    const [first] = voiceFiles();
    await press("Back");
    await title("Let them hear you");
    expect(row("My worst joke").props.accessibilityState?.checked).toBe(true);
    expect(screen.getByText("0:00 / 0:02")).toBeTruthy();

    await press("Record again");
    await fireEvent.press(row("A word in my dialect"));
    await record(3);
    await press("Continue");
    await title("About you");
    await waitFor(() => expect(voiceFiles()).toHaveLength(1));
    expect(held().voice).toEqual({
      uri: voiceFiles()[0],
      question: "my_dialect",
      durationMs: 3000,
    });
    expect(voiceFiles()[0]).not.toBe(first);
  });

  it.each(["Ask me later", "Back"])(
    "%s leaves it as it was held, and no other recording",
    async (way) => {
      await openAt("voice");
      await fireEvent.press(row("My worst joke"));
      await record(2);
      await press("Continue");
      await title("About you");
      const before = held().voice;
      await press("Back");
      await title("Let them hear you");
      await press("Record again");
      await record(4);
      expect(voiceFiles()).toHaveLength(2);
      await press(way);
      await title(way === "Back" ? "Questions" : "About you");
      expect(held().voice).toEqual(before);
      expect(voiceFiles()).toEqual([(before as { uri: string }).uri]);
    },
  );

  it("is taken back by going on with none", async () => {
    await openAt("voice");
    await fireEvent.press(row("My worst joke"));
    await record(2);
    await press("Continue");
    await title("About you");
    await press("Back");
    await press("Record again");
    await press("Continue");
    await title("About you");
    expect(held()).not.toHaveProperty("voice");
    await waitFor(() => expect(voiceFiles()).toEqual([]));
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
