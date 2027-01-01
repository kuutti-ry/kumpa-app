import { CONSENT_VERSIONS } from "@kuutti/i18n";
import {
  NOT_TOLD,
  PROMPT_KEYS,
  type PromptAnswer,
  type PromptKey,
  STARTS_OFF_CARD,
} from "@kuutti/schema";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { File } from "expo-file-system";
import { useLocales } from "expo-localization";
import * as SecureStore from "expo-secure-store";
import { useState } from "react";
import { BackHandler, Platform } from "react-native";
import { writePreference } from "@/lib/preferences";
import { a11yProblems, type HostNode, pressables, scrolls, visit } from "@/test/a11y";
import { installCropper, openCropper, removeCropper } from "@/test/cropper";
import { deferred } from "@/test/deferred";
import { renderWithTheme } from "@/test/render";
import { FakeXhr } from "@/test/xhr";
import {
  dropHeldAnswers,
  type HeldAnswers,
  holdAnswers,
  keepPhoto,
  readHeldAnswers,
} from "../held-answers";
import type { WalkStep } from "./steps";
import { Walk } from "./Walk";

/**
 * Everything a newcomer answers before the bank (#863, #958, ADR-010 §23), one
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
const OFF = [...STARTS_OFF_CARD];

/** The profile's answers the walk waits for. */
const FIELDS = {
  height: 172,
  education: "kandi",
  languages: ["fi"],
  hasKids: "no",
  wantsKids: "want",
  smoking: "never",
  intent: "casual",
} satisfies HeldAnswers["fields"];
/** Everything the walk waits for but the photos and the questions: no consent, which the terms ask after it. */
const NEEDED: Partial<HeldAnswers> = {
  name: "Aino",
  gender: "woman",
  seeks: ["man"],
  fields: FIELDS,
  postalCode: "00530",
};
/** The profile's answers without some of them. */
const without = (...keys: (keyof typeof FIELDS)[]): Partial<HeldAnswers> => ({
  fields: Object.fromEntries(
    Object.entries(FIELDS).filter(([key]) => !(keys as string[]).includes(key)),
  ) as HeldAnswers["fields"],
});
/**
 * The walk opened on one screen, with what is needed and this besides held. The
 * questions come after the photos and the last screen after both, so there it
 * holds what the screens before let it past with.
 */
async function openAt(step: WalkStep, more: Partial<HeldAnswers> = {}) {
  const photos =
    step === "prompts" || step === "toBank"
      ? await Promise.all([1, 2].map((n) => keepPhoto(taken(n))))
      : undefined;
  const prompts = step === "toBank" ? THREE : undefined;
  const start = await holdAnswers({ ...NEEDED, photos, prompts, ...more, step });
  return renderWithTheme(<Harness start={start} />);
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

/** The line over a page's answers, or over each question of a page that asks several. */
const CAPTIONS: [WalkStep, string[]][] = [
  ["name", ["Write your first name or a nickname."]],
  // Both on one screen, for somebody non-binary (the maintainer, 01/01/2027).
  ["gender", ["Pick the one that fits you best.", "Pick any that fit, or none."]],
  ["height", ["In centimetres, without shoes."]],
  ["home", ["Type your postal code, then pick what others see: your town or your area."]],
  [
    "education",
    [
      "Pick the highest one you have finished or are studying for.",
      "Add schools you study or studied at.",
    ],
  ],
  ["languages", ["Pick languages you could hold a conversation in."]],
  [
    "kids",
    [
      "Pick the one that is true for you now.",
      "Pick what you think today. You can change it later.",
    ],
  ],
  [
    "smoking",
    ["Pick the one closest to you. Vapes, snus and pouches come next.", "Pick what you use."],
  ],
  ["seeks", ["Choose who you want to meet. You can pick more than one."]],
  ["intent", ["Pick one. You will meet people looking for the same."]],
  ["photos", ["Add 2 to 6 photos of you. Start with one that shows your face clearly."]],
  ["prompts", ["Pick 3 to 6 questions and answer each in a sentence or two."]],
];

describe("how to fill in an answer, under its question (#958)", () => {
  it.each(CAPTIONS)("is said once on the screen of %s", async (step, lines) => {
    await openAt(step, { gender: "non_binary" });
    for (const line of lines) expect(screen.getAllByText(line)).toHaveLength(1);
    // And nothing of another screen's.
    const others = CAPTIONS.filter(([other]) => other !== step).flatMap(([, line]) => line);
    for (const line of others) expect(screen.queryByText(line)).toBeNull();
  });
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

  it.each<[WalkStep, string]>([
    ["name", "Always on your card"],
    ["gender", "Always on your card"],
    ["height", "Always on your card"],
    ["languages", "Show on my card"],
    ["seeks", "Never shown to anyone. Only used for matching."],
    ["intent", "Show on my card"],
    ["photos", "Always on your card"],
    ["prompts", "On your card"],
  ])(
    "stands over the button of a screen that asks one thing, where no list hides it: %s",
    async (step, line) => {
      await openAt(step);
      expect(places(line)).toEqual({ scrolling: 0, atTheFoot: 1 });
    },
  );

  it("stands by the gender itself once its words in more detail are under it, which have a box of their own", async () => {
    await openAt("gender");
    await fireEvent.press(row("Non-binary"));
    expect(places("Always on your card")).toEqual({ scrolling: 1, atTheFoot: 0 });
    // Nothing to show or to hide before there is a word that says more than the gender.
    expect(screen.queryByText("Show on my card")).toBeNull();
    await fireEvent.press(row("Just non-binary"));
    expect(screen.queryByText("Show on my card")).toBeNull();
    await fireEvent.press(row("Agender"));
    expect(places("Show on my card")).toEqual({ scrolling: 1, atTheFoot: 0 });
  });

  it.each<[WalkStep, number]>([
    // The level, and the school it has.
    ["education", 2],
    ["kids", 2],
    ["smoking", 2],
  ])("stands under each question of a screen that asks several: %s", async (step, boxes) => {
    await openAt(step);
    expect(places("Show on my card")).toEqual({ scrolling: boxes, atTheFoot: 0 });
  });

  it("is ticked and unticked over the button, and held with the answer", async () => {
    await openAt("languages");
    await fireEvent.press(screen.getByLabelText("Show on my card: Languages"));
    // The box says it, and no line adds what matching reads (the maintainer, 01/01/2027).
    expect(places("Show on my card")).toEqual({ scrolling: 0, atTheFoot: 1 });
    expect(screen.queryByText(/hidden|matching/i)).toBeNull();
    await press("Continue");
    await title("Kids");
    // The level of education was answered here, and is on the card by its owner's word.
    const off = OFF.filter((field) => field !== "education");
    expect(held().hiddenFields).toEqual([...off, "languages"]);
    await press("Back");
    await title("Which languages do you speak?");
    await fireEvent.press(screen.getByLabelText("Show on my card: Languages"));
    await press("Continue");
    await title("Kids");
    expect(held().hiddenFields).toEqual(off);
  });

  it("starts the level of education off the card, and holds it there or on it, as its box says (#958)", async () => {
    const box = () => screen.getByLabelText("Show on my card: Education level");
    const ticked = () => box().props.accessibilityState?.checked;
    const view = await openAt("education", without("education"));
    await fireEvent.press(row("Doctorate"));
    expect(ticked()).toBe(false);
    await press("Continue");
    await title("Which languages do you speak?");
    expect(held()).toMatchObject({ fields: { education: "tohtori" }, hiddenFields: OFF });
    await view.unmount();

    await openAt("education", without("education"));
    await fireEvent.press(row("Doctorate"));
    await fireEvent.press(box());
    expect(ticked()).toBe(true);
    await press("Continue");
    await title("Which languages do you speak?");
    expect(held().hiddenFields).toEqual(OFF.filter((field) => field !== "education"));
  });
});

describe("the walk before the bank (#863, #958, ADR-010 §23)", () => {
  it("asks everything in its order, holds each answer as its screen is left, and logs none of it", async () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      jest.spyOn(console, level).mockImplementation(() => undefined),
    );
    await renderWithTheme(<Harness start={null} />);

    await title("What should we call you?");
    expect(screen.getByText("About you 1 of 8")).toBeTruthy();
    expect(disabled("Continue")).toBe(true);
    await fireEvent.changeText(screen.getByLabelText("Name on your card"), "   ");
    expect(disabled("Continue")).toBe(true);
    await fireEvent.changeText(screen.getByLabelText("Name on your card"), "  Aino ");
    noProblems();
    await press("Continue");

    await title("How do you describe yourself?");
    expect(screen.getByText("About you 2 of 8")).toBeTruthy();
    expect(held()).toMatchObject({ name: "Aino", step: "gender" });
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Woman"));
    noProblems();
    await press("Continue");

    await title("How tall are you?");
    expect(screen.getByText("About you 3 of 8")).toBeTruthy();
    expect(held()).toMatchObject({ gender: "woman" });
    await fireEvent(screen.getByRole("adjustable", { name: "Height" }), "accessibilityAction", {
      nativeEvent: { actionName: "decrement" },
    });
    noProblems();
    await press("Continue");

    await title("Where do you live?");
    expect(screen.getByText("About you 4 of 8")).toBeTruthy();
    expect(held()).toMatchObject({ fields: { height: 162 } });
    expect(disabled("Continue")).toBe(true);
    await fireEvent.changeText(screen.getByLabelText("Postal code"), "00530");
    await title("What should your card show?");
    await fireEvent.press(row("Kallio"));
    noProblems();
    await press("Continue");

    await title("Education");
    expect(screen.getByText("About you 5 of 8")).toBeTruthy();
    expect(held()).toMatchObject({ postalCode: "00530", showArea: true });
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Master's or YAMK"));
    noProblems();
    await press("Continue");

    await title("Which languages do you speak?");
    expect(screen.getByText("About you 6 of 8")).toBeTruthy();
    expect(held()).toMatchObject({ fields: { height: 162, education: "maisteri" } });
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Finnish"));
    await fireEvent.press(row("Swedish"));
    noProblems();
    await press("Continue");

    await title("Kids");
    expect(screen.getByText("About you 7 of 8")).toBeTruthy();
    expect(held()).toMatchObject({ fields: { languages: ["fi", "sv"] } });
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("No kids"));
    await fireEvent.press(row("Haven't decided yet"));
    noProblems();
    await press("Continue");

    await title("Smoking and nicotine");
    expect(screen.getByText("About you 8 of 8")).toBeTruthy();
    expect(held()).toMatchObject({ fields: { hasKids: "no", wantsKids: "not_sure" } });
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Sometimes"));
    await fireEvent.press(row("Snus"));
    noProblems();
    await press("Continue");

    await title("Nice to meet you");
    expect(held()).toMatchObject({
      fields: { smoking: "sometimes", nicotine: ["snus"] },
      step: "toSeek",
    });
    await press("Continue");

    await title("Who are you looking for?");
    expect(screen.getByText("Looking for 1 of 2")).toBeTruthy();
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Men"));
    noProblems();
    await press("Continue");

    await title("What are you here for?");
    expect(screen.getByText("Looking for 2 of 2")).toBeTruthy();
    expect(held()).toMatchObject({ seeks: ["man"] });
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Something casual"));
    noProblems();
    await press("Continue");

    await title("Now the fun part");
    expect(held()).toMatchObject({ fields: { intent: "casual" }, step: "toPhotos" });
    await press("Continue");

    await title("Your photos");
    expect(screen.getByText("Photos and words 1 of 2")).toBeTruthy();
    expect(disabled("Continue")).toBe(true);
    choose(1, 2);
    await press("Add a photo");
    await listed(2);
    noProblems();
    await press("Continue");

    await title("Questions");
    expect(screen.getByText("Photos and words 2 of 2")).toBeTruthy();
    expect(disabled("Continue")).toBe(true);
    noProblems();
    await addQuestion("My ideal Sunday", " Rye bread ");
    await addQuestion("Teach me", "Chess");
    expect(disabled("Continue")).toBe(true);
    await addQuestion("Overrated", "Brunch");
    noProblems();
    await press("Continue");

    await title("That’s your profile");
    expect(held()).toMatchObject({ prompts: THREE, step: "toBank" });
    expect(onDone).not.toHaveBeenCalled();
    await press("Continue");

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    const photos = held().photos as { uri: string }[];
    // What can wait is asked after the bank (#958): no ages, no relationship
    // structure, no voice and no words about oneself are held. Nor is a consent:
    // it is asked with the terms.
    expect(await readHeldAnswers()).toEqual({
      name: "Aino",
      gender: "woman",
      seeks: ["man"],
      postalCode: "00530",
      showArea: true,
      fields: {
        height: 162,
        education: "maisteri",
        languages: ["fi", "sv"],
        hasKids: "no",
        wantsKids: "not_sure",
        smoking: "sometimes",
        nicotine: ["snus"],
        intent: "casual",
      },
      hiddenFields: OFF,
      prompts: THREE,
      photos,
      // Walked to its end: the terms are the screen to go on from.
      step: "terms",
      at: expect.any(Number),
    });
    // The photos are files of the app's own, and the store holds only where they lie.
    expect(photos).toHaveLength(2);
    expect([...files.keys()].sort()).toEqual(photos.map(({ uri }) => uri).sort());
    // No answer in a log: a name, whom one seeks, a home or the words.
    const logged = JSON.stringify(logs.flatMap((log) => log.mock.calls));
    for (const word of ["Aino", "00530", "not_sure", "snus", "Rye bread", "kumpa-held-photos"]) {
      expect(logged).not.toContain(word);
    }
    // Every screen of the walk in one test: under three seconds alone, and over Jest's five
    // on a loaded runner (the coverage run, 27/12/2026), so it gets room.
  }, 20_000);

  it("goes back a screen at a time with what was held still chosen, and out of the first", async () => {
    await openAt("intent");
    expect(row("Something casual").props.accessibilityState?.checked).toBe(true);
    await press("Back");
    await title("Who are you looking for?");
    expect(row("Men").props.accessibilityState?.checked).toBe(true);
    // The screen between the two parts asks nothing: Back passes it.
    await press("Back");
    await title("Smoking and nicotine");
    expect(row("Never").props.accessibilityState?.checked).toBe(true);
    await press("Back");
    await title("Kids");
    expect(row("No kids").props.accessibilityState?.checked).toBe(true);
    expect(row("Want kids").props.accessibilityState?.checked).toBe(true);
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

  it("holds nothing that was changed on a screen left by Back, when the one before goes on", async () => {
    await openAt("languages");
    await fireEvent.press(row("Swedish"));
    await press("Back");
    await title("Education");
    await press("Continue");
    await title("Which languages do you speak?");
    expect(row("Swedish").props.accessibilityState?.checked).toBe(false);
    expect(held().fields).toEqual(FIELDS);
  });

  it("goes back by Android's back key as by the arrow, and listens for none on an iPhone", async () => {
    const listen = jest.spyOn(BackHandler, "addEventListener");
    const iphone = await openAt("intent");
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
    await title("Your photos");
  });

  it.each<[WalkStep, string]>([
    ["intent", "Now the fun part"],
    ["toSeek", "Who are you looking for?"],
  ])(
    "holds %s once however often its button is pressed, and is not pressable meanwhile",
    async (step, next) => {
      await openAt(step);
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
      await title(next);
    },
  );

  it.each(CAPTIONS.map(([step]) => step))(
    "offers no way past %s without an answer",
    async (step) => {
      await openAt(step);
      expect(screen.queryByRole("button", { name: /^(Ask me later|Not now|Skip)$/ })).toBeNull();
      expect(screen.queryByText(/optional|skip a question/i)).toBeNull();
    },
  );
});

describe("the screens between two parts (#958)", () => {
  it.each<[WalkStep, string, string, string, string]>([
    [
      "toSeek",
      "Nice to meet you",
      "Next, who you’d like to meet.",
      "Smoking and nicotine",
      "Who are you looking for?",
    ],
    [
      "toPhotos",
      "Now the fun part",
      "Your photos, and a few questions to answer in your own words.",
      "What are you here for?",
      "Your photos",
    ],
    [
      "toBank",
      "That’s your profile",
      "Next, the terms and your bank ID. Everyone here has done the same.",
      "Questions",
      "",
    ],
  ])(
    "%s says what comes next, asks nothing and counts as no step",
    async (step, heading, body, before, next) => {
      const view = await openAt(step);
      await title(heading);
      expect(screen.getByText(body)).toBeTruthy();
      expect(screen.queryByText(/\d of \d/)).toBeNull();
      expect(screen.queryByText(/^Here comes a nice hand-drawn picture/)).toBeNull();
      expect(
        screen.getByText(/^Here comes a nice hand-drawn picture/, { includeHiddenElements: true }),
      ).toBeTruthy();
      noProblems();
      await press("Back");
      await title(before);
      await view.unmount();

      await renderWithTheme(<Harness start={await readHeldAnswers()} />);
      await press("Continue");
      if (next) await title(next);
      else await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    },
  );
});

describe("what each screen waits for (#958)", () => {
  // Where it stands at first is the average of the person's gender, and of
  // everybody for a non-binary person (the maintainer, 01/01/2027).
  it.each([
    ["woman", 163],
    ["man", 178],
    ["non_binary", 170],
  ] as const)(
    "holds the height its wheel stands at, turned or not: for a %s, %s cm",
    async (gender, cm) => {
      await openAt("height", { ...without("height"), gender });
      // What stands in the band is the answer the button takes: nothing says that there is none.
      expect(
        screen.getByRole("adjustable", { name: "Height" }).props.accessibilityValue,
      ).toMatchObject({ now: cm, text: `${cm}\u00a0cm` });
      await press("Continue");
      await title("Where do you live?");
      expect(held()).toMatchObject({ fields: { height: cm }, step: "home" });
    },
  );

  it("starts the height where the gender chosen just before has it, and keeps one that was held", async () => {
    const wheel = () => screen.getByRole("adjustable", { name: "Height" });
    await openAt("gender", without("height"));
    await fireEvent.press(row("Man"));
    await press("Continue");
    await title("How tall are you?");
    expect(wheel().props.accessibilityValue).toMatchObject({ now: 178 });
    await press("Continue");
    await title("Where do you live?");
    await press("Back");
    await press("Back");
    await title("How do you describe yourself?");
    await fireEvent.press(row("Woman"));
    await press("Continue");
    await title("How tall are you?");
    expect(wheel().props.accessibilityValue).toMatchObject({ now: 178 });
  });

  it("turns from the height held", async () => {
    await openAt("height");
    await fireEvent(screen.getByRole("adjustable", { name: "Height" }), "accessibilityAction", {
      nativeEvent: { actionName: "increment" },
    });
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
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Doctorate"));
    // The school is asked once there is a level, and may be left.
    expect(disabled("Continue")).toBe(false);
    await fireEvent.press(row("Aalto University"));
    await press("Continue");
    await title("Which languages do you speak?");
    expect(held()).toMatchObject({ fields: { education: "tohtori", university: ["aalto"] } });
  });

  it("The school is not asked after comprehensive school", async () => {
    await openAt("education", {
      fields: {
        ...FIELDS,
        university: ["aalto", "abroad"],
        universityAbroad: "University of Tartu",
        guild: ["aalto_fyysikkokilta"],
      },
    });
    const schools = "Add schools you study or studied at.";
    const chosen = (name: string) => row(name).props.accessibilityState?.checked;
    await fireEvent.press(row("Comprehensive school"));
    expect(screen.queryByText(schools)).toBeNull();
    // Any other level asks it again, of nothing chosen, with the schools that give it and no others.
    await fireEvent.press(row("Upper secondary or vocational school"));
    expect(screen.getByText(schools)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Other schools" })).toBeNull();
    expect(screen.queryByLabelText(/^(✓ )?Aalto University$/)).toBeNull();
    await fireEvent.press(row("Stadin ammattiopisto"));
    // A level that does not give the school takes it back; one that gives it leaves it.
    await fireEvent.press(row("Bachelor's or AMK"));
    expect(screen.queryByLabelText(/^(✓ )?Stadin ammattiopisto$/)).toBeNull();
    await fireEvent.press(row("Aalto University"));
    await fireEvent.press(row("Doctorate"));
    expect(chosen("Aalto University")).toBe(true);
    await fireEvent.press(row("Upper secondary or vocational school"));
    expect(chosen("Stadin ammattiopisto")).toBe(false);
    await fireEvent.press(row("Bachelor's or AMK"));
    expect(chosen("Aalto University")).toBe(false);
    await fireEvent.press(row("Comprehensive school"));
    await press("Continue");
    await title("Which languages do you speak?");
    expect(held().fields).toEqual({ ...FIELDS, education: "peruskoulu" });
  });

  it("waits for one language", async () => {
    await openAt("languages", without("languages"));
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Finnish"));
    expect(disabled("Continue")).toBe(false);
    await fireEvent.press(row("Finnish"));
    expect(disabled("Continue")).toBe(true);
  });

  it("waits for both of the kids' questions, and counts them", async () => {
    await openAt("kids", without("hasKids", "wantsKids"));
    expect(screen.getByText("0 of 2 answered")).toBeTruthy();
    await fireEvent.press(row("Want kids"));
    expect(screen.getByText("1 of 2 answered")).toBeTruthy();
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Yes, living with me"));
    expect(screen.getByText("2 of 2 answered")).toBeTruthy();
    await press("Continue");
    await title("Smoking and nicotine");
    expect(held()).toMatchObject({ fields: { hasKids: "yes_with_me", wantsKids: "want" } });
  });

  it("waits for the smoking and not for other nicotine, and counts neither", async () => {
    await openAt("smoking", without("smoking"));
    await fireEvent.press(row("Nicotine pouches"));
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Nicotine pouches"));
    await fireEvent.press(row("Regularly"));
    expect(screen.queryByText(/answered$/)).toBeNull();
    await press("Continue");
    await title("Nice to meet you");
    expect(held().fields).toEqual({ ...FIELDS, smoking: "regularly" });
  });

  it("takes Prefer not to say for an answer about kids and about smoking", async () => {
    await openAt("kids", without("hasKids", "smoking"));
    await fireEvent.press(row("Prefer not to say"));
    await press("Continue");
    await title("Smoking and nicotine");
    await fireEvent.press(row("Prefer not to say"));
    await press("Continue");
    await title("Nice to meet you");
    expect(held().fields).toEqual({ ...FIELDS, hasKids: NOT_TOLD, smoking: NOT_TOLD });
  });

  it("waits for whom one seeks and for nothing else: its consent is asked with the terms", async () => {
    await openAt("seeks", { seeks: undefined });
    expect(disabled("Continue")).toBe(true);
    // No switch, no legal text and no link to one: nothing here asks for a consent.
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(/consent|personal data|Sensitive answers/)).toBeNull();
    await fireEvent.press(row("Women"));
    await fireEvent.press(row("Men"));
    await fireEvent.press(row("Women"));
    await press("Continue");
    await title("What are you here for?");
    expect(held()).toMatchObject({ seeks: ["man"], step: "intent" });
    expect(held()).not.toHaveProperty("specialCategory");
  });

  it("leaves a consent given with the terms as it is, for somebody who came back to their answers", async () => {
    await openAt("seeks", { specialCategory: CONSENT });
    await fireEvent.press(row("Women"));
    await press("Continue");
    await title("What are you here for?");
    expect(held()).toMatchObject({ seeks: ["man", "woman"], specialCategory: CONSENT });
  });

  it("waits for what one is here for", async () => {
    await openAt("intent", without("intent"));
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Something casual"));
    expect(disabled("Continue")).toBe(false);
  });
});

describe("a walk an app from before #958 left", () => {
  it("goes on from the first question it had not asked, and keeps what this one asks later", async () => {
    const photos = await Promise.all([1, 2].map((n) => keepPhoto(taken(n))));
    store.set(
      HELD,
      JSON.stringify({
        name: "Aino",
        gender: "non_binary",
        seeks: ["man"],
        ageWindow: { min: 28, max: 40 },
        postalCode: "00530",
        fields: {
          height: 172,
          education: "kandi",
          languages: ["fi"],
          intent: "casual",
          identityLabel: "agender",
          monogamy: "monogamous",
          religion: "agnostic",
          smoking: "vaping",
        },
        hiddenFields: ["politics"],
        bio: "I bake.",
        prompts: THREE,
        photos,
        passed: true,
        step: "bio",
        at: Date.now(),
      }),
    );
    await renderWithTheme(<Harness start={await readHeldAnswers()} />);
    await title("Kids");
    await fireEvent.press(row("No kids"));
    await fireEvent.press(row("Want kids"));
    await press("Continue");
    await title("Smoking and nicotine");
    expect(row("Vaping").props.accessibilityState?.checked).toBe(true);
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Never"));
    await press("Continue");
    await title("Nice to meet you");
    await press("Continue");
    await title("Who are you looking for?");
    for (const next of [
      "What are you here for?",
      "Now the fun part",
      "Your photos",
      "Questions",
      "That’s your profile",
    ]) {
      await press("Continue");
      await title(next);
    }
    await press("Continue");
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(await readHeldAnswers()).toMatchObject({
      ageWindow: { min: 28, max: 40 },
      bio: "I bake.",
      fields: {
        identityLabel: ["agender"],
        monogamy: "monogamous",
        religion: "agnostic",
        nicotine: ["vaping"],
        smoking: "never",
      },
      hiddenFields: ["politics", "education"],
    });
  });
});

describe("a walk an app from before 01/01/2027 left", () => {
  const leave = (more: object) =>
    store.set(HELD, JSON.stringify({ version: 2, ...NEEDED, at: Date.now(), ...more }));

  it("asks the languages again where another one was the only one, and goes on from there", async () => {
    leave({ fields: { ...FIELDS, languages: ["other"] }, step: "intent" });
    await renderWithTheme(<Harness start={await readHeldAnswers()} />);
    await title("Which languages do you speak?");
    expect(row("Finnish").props.accessibilityState?.checked).toBe(false);
    expect(screen.queryByLabelText(/^(✓ )?Other$/)).toBeNull();
    expect(disabled("Continue")).toBe(true);
    await fireEvent.press(row("Finnish"));
    await press("Continue");
    // What was answered after it is there still, one press a screen.
    await title("Kids");
    expect(disabled("Continue")).toBe(false);
    expect(held().fields).toEqual(FIELDS);
  });

  it("goes on past the screen the gender in more detail had of its own, its words kept with the gender", async () => {
    const { hasKids: _kids, ...answered } = FIELDS;
    leave({
      gender: "non_binary",
      fields: { ...answered, identityLabel: ["agender"] },
      step: "identityLabel",
    });
    await renderWithTheme(<Harness start={await readHeldAnswers()} />);
    await title("Kids");
    expect(screen.getByText("About you 7 of 8")).toBeTruthy();
    expect(held().fields).toMatchObject({ identityLabel: ["agender"] });
  });
});

describe("a text with a way to reach the person", () => {
  const ABROAD: Partial<HeldAnswers> = { fields: { ...FIELDS, university: ["abroad"] } };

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
      [
        "education",
        "Education",
        "Name of the university abroad",
        "Tartu, www.example.org",
        "University of Tartu",
        ABROAD,
      ],
      [
        "prompts",
        "Questions",
        "Your answer to: My ideal Sunday",
        "Instagram: @aino_example",
        "Rye",
        { prompts: THREE },
      ],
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

  it("is held by no other screen after Back, and stops none of them", async () => {
    await openAt("education", ABROAD);
    await fireEvent.changeText(
      screen.getByLabelText("Name of the university abroad"),
      "Tartu @aino_example",
    );
    expect(screen.getByText(REFUSED)).toBeTruthy();
    await press("Back");
    await title("Where do you live?");
    expect(screen.queryByText(REFUSED)).toBeNull();
    await press("Continue");
    await title("Education");
    expect(screen.getByLabelText("Name of the university abroad").props.value).toBe("");
    expect(JSON.stringify(held())).not.toContain("@aino_example");
  });
});

describe("one's gender in more detail, under a non-binary one (#958)", () => {
  const TITLE = "Would you like to describe your gender in more detail?";
  const chosen = (name: string) => row(name).props.accessibilityState?.checked;
  const WITH_WORDS: Partial<HeldAnswers> = {
    gender: "non_binary",
    fields: { ...FIELDS, identityLabel: ["agender", "questioning"] },
  };

  it("opens on the gender's own page, takes as many words as fit, and is held with the gender", async () => {
    await openAt("gender");
    expect(screen.queryByRole("heading", { name: TITLE })).toBeNull();
    await fireEvent.press(row("Non-binary"));
    // The same page, and the same number: the gender is still there to change.
    expect(screen.getByRole("heading", { name: TITLE })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "How do you describe yourself?" })).toBeTruthy();
    expect(screen.getByText("About you 2 of 8")).toBeTruthy();
    expect(chosen("Non-binary")).toBe(true);
    noProblems();
    await fireEvent.press(row("Genderqueer"));
    await fireEvent.press(row("Transfeminine"));
    await press("Continue");
    await title("How tall are you?");
    expect(screen.getByText("About you 3 of 8")).toBeTruthy();
    expect(held()).toMatchObject({ gender: "non_binary" });
    expect(held().fields).toEqual({ ...FIELDS, identityLabel: ["genderqueer", "transfeminine"] });
    await press("Back");
    await title(TITLE);
    expect([chosen("Genderqueer"), chosen("Transfeminine"), chosen("Agender")]).toEqual([
      true,
      true,
      false,
    ]);
  });

  it("waits for no word, and holds none where none was picked", async () => {
    await openAt("gender");
    await fireEvent.press(row("Non-binary"));
    expect(disabled("Continue")).toBe(false);
    await press("Continue");
    await title("How tall are you?");
    expect(held()).toMatchObject({ gender: "non_binary" });
    expect(held().fields).toEqual(FIELDS);
  });

  it('has "Just non-binary" stand alone', async () => {
    await openAt("gender", WITH_WORDS);
    await fireEvent.press(row("Just non-binary"));
    expect([chosen("Just non-binary"), chosen("Agender"), chosen("Questioning")]).toEqual([
      true,
      false,
      false,
    ]);
    await press("Continue");
    await title("How tall are you?");
    expect(held().fields).toEqual({ ...FIELDS, identityLabel: ["non_binary"] });
  });

  it("is kept off the card by its own box, the gender always on it", async () => {
    await openAt("gender", WITH_WORDS);
    await fireEvent.press(screen.getByLabelText(/^Show on my card: /));
    await press("Continue");
    await title("How tall are you?");
    expect(held().hiddenFields).toEqual([
      ...OFF.filter((field) => field !== "education"),
      "identityLabel",
    ]);
  });

  it("goes when each word is taken back, the other answers kept", async () => {
    await openAt("gender", WITH_WORDS);
    await fireEvent.press(row("Agender"));
    await fireEvent.press(row("Questioning"));
    await press("Continue");
    await title("How tall are you?");
    expect(held()).toMatchObject({ gender: "non_binary" });
    expect(held().fields).toEqual(FIELDS);
  });

  it.each(["Man", "Woman"])(
    "goes when the gender changes from non-binary to %s, which is asked for none",
    async (other) => {
      await openAt("gender", WITH_WORDS);
      await fireEvent.press(row(other));
      expect(screen.queryByRole("heading", { name: TITLE })).toBeNull();
      await press("Continue");
      await title("How tall are you?");
      expect(held()).toMatchObject({ gender: other.toLowerCase() });
      expect(held().fields).toEqual(FIELDS);
      // And is not there again when the gender is non-binary again.
      await press("Back");
      await fireEvent.press(row("Non-binary"));
      expect([chosen("Agender"), chosen("Questioning")]).toEqual([false, false]);
    },
  );

  it("is still there for somebody who pressed another gender and came back before going on", async () => {
    await openAt("gender", WITH_WORDS);
    await fireEvent.press(row("Man"));
    await fireEvent.press(row("Non-binary"));
    expect([chosen("Agender"), chosen("Questioning")]).toEqual([true, true]);
    await press("Continue");
    await title("How tall are you?");
    expect(held()).toMatchObject(WITH_WORDS);
  });

  it.each([
    [
      "fi-FI",
      "Muunsukupuolinen",
      "Haluatko kuvailla sukupuoltasi tarkemmin?",
      "Valitse sopivat tai ei mitään.",
    ],
    [
      "sv-FI",
      "Icke-binär",
      "Vill du beskriva din könsidentitet närmare?",
      "Välj det som passar, eller inget.",
    ],
  ])("is asked in the phone's language: %s", async (languageTag, nonBinary, asked, caption) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
    await openAt("gender");
    await fireEvent.press(row(nonBinary));
    expect(screen.getByRole("heading", { name: asked })).toBeTruthy();
    expect(screen.getByText(caption)).toBeTruthy();
  });
});

describe("the photos, before there is an account to send them to", () => {
  /** The pictures' names, in the card's order. */
  const labels = () =>
    screen.getAllByLabelText(/^Photo \d of \d$/).map((node) => node.props.accessibilityLabel);
  const uris = () =>
    (held().photos as { uri: string }[] | undefined)?.map((photo) => photo.uri) ?? [];

  /** Back to the question before, and on again past the screen between the parts. */
  const leaveAndReturn = async () => {
    await press("Back");
    await title("What are you here for?");
    await press("Continue");
    await title("Now the fun part");
    await press("Continue");
    await title("Your photos");
  };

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
    await title("Your photos");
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

  it("are each on the list once: the same picture picked again is not added, after a restart either", async () => {
    // The mark of a picture is its own, whatever the picker calls the copy it hands over.
    Object.defineProperty(File.prototype, "md5", {
      configurable: true,
      get(this: File) {
        return this.name.replace(/\D/g, "").padStart(32, "0");
      },
    });
    try {
      const view = await openAt("photos");
      choose(1, 2);
      await press("Add a photo");
      await listed(2);
      const before = uris();
      await view.unmount();
      await renderWithTheme(<Harness start={await readHeldAnswers()} />);
      await title("Your photos");
      choose(2, 3);
      await press("Add a photo");
      await listed(3);
      expect(screen.getByText("You’ve already added this photo.")).toBeTruthy();
      expect(uris().slice(0, 2)).toEqual(before);
      expect([...files.keys()].sort()).toEqual([...uris()].sort());
    } finally {
      Reflect.deleteProperty(File.prototype, "md5");
    }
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
    await leaveAndReturn();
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
    await leaveAndReturn();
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
    await title("Your photos");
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
    await title("That’s your profile");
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
    await title("That’s your profile");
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
    await title("That’s your profile");
    expect((held().prompts as { key: PromptKey }[]).map((prompt) => prompt.key)).toEqual([
      "sunday",
      "bad_day",
      "overrated",
    ]);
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
      "Your photos",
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
