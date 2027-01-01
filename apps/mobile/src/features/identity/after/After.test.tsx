import { CONSENT_VERSIONS } from "@kuutti/i18n";
import type { OnboardingStatus } from "@kuutti/schema";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { BackHandler, Platform } from "react-native";
import { clearSession, saveSession } from "@/lib/session";
import { noProblems, optionName } from "@/test/a11y";
import { fakeAudio } from "@/test/audio";
import { deferred } from "@/test/deferred";
import { FAILED_TO_LOAD } from "@/test/failed";
import { renderWithTheme } from "@/test/render";
import { FakeXhr, partsOf } from "@/test/xhr";
import { After } from "./After";
import { afterAt } from "./mark";
import { AFTER_STEPS, type AfterAt, type AfterStep } from "./steps";

// The screens after the bank (#958): each question of the maintainer's sheet,
// what its Continue saves, what Skip leaves as it was, and where they open again.

const { __audio: audio } = fakeAudio();
const { __files: files } = jest.requireMock("expo-file-system") as {
  __files: Map<string, Uint8Array>;
};
const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};
const MARK = "kuutti.preference.afterBank";
const SESSION = "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b";
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refusal = (code: string, status = 400) =>
  json({ error: { code, message: "x", requestId: "r" } }, status);

/** What the walk before the bank left on a new account's profile. */
const MANDATORY = {
  height: 172,
  education: "maisteri",
  languages: ["fi"],
  hasKids: "no",
  wantsKids: "want",
  smoking: "never",
  intent: "long_term",
};
const PROMPTS = [
  { key: "sunday", answer: "Sauna, then nothing." },
  { key: "teach_me", answer: "To whistle." },
  { key: "overrated", answer: "Brunch." },
];
const statusOf = (more: Partial<OnboardingStatus> = {}): OnboardingStatus => ({
  state: "active",
  age: 36,
  gender: "woman",
  home: null,
  preferences: { seeks: ["man"], ageWindow: { min: 18, max: 99 } },
  consents: {
    terms: "2026-12-1",
    privacy: "2026-12-3",
    specialCategory: String(CONSENT_VERSIONS.special_category),
  },
  currentVersions: {
    terms: "2026-12-1",
    privacy: "2026-12-3",
    special_category: String(CONSENT_VERSIONS.special_category),
  },
  nextChange: { gender: null },
  missing: [],
  complete: true,
  ...more,
});
const withoutConsent = () => {
  const status = statusOf();
  return { ...status, consents: { ...status.consents, specialCategory: null } };
};

type Sent = { line: string; body: Record<string, unknown> };
/** The API as these screens use it. `refuse` answers a line in place of the usual. */
function serve({
  voice = null as object | null,
  refuse = (_line: string): Response | Promise<Response> | undefined => undefined,
} = {}) {
  let profile = {
    displayName: "Noa",
    bio: null as string | null,
    fields: MANDATORY as Record<string, unknown>,
    prompts: PROMPTS,
    hiddenFields: [] as string[],
  };
  const sent: Sent[] = [];
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const line = `${request.method} ${new URL(request.url).pathname}`;
    const body = request.method === "GET" ? {} : JSON.parse(await request.text());
    if (request.method !== "GET") sent.push({ line, body });
    const refused = await refuse(line);
    if (refused) return refused;
    if (line === "GET /voice") return json({ voice });
    if (line === "PUT /preferences") return json({ seeks: ["man"], ageWindow: body.ageWindow });
    if (line === "PUT /profile") profile = { ...profile, ...body };
    if (line === "GET /profile" || line === "PUT /profile")
      return json({
        profile: {
          ...profile,
          specialCategoryConsent: null,
          updatedAt: "2027-01-01T12:00:00.000Z",
        },
        completeness: { complete: true, missing: [] },
        home: null,
      });
    return refusal("not_found", 404);
  }) as unknown as typeof fetch;
  return { sent, profile: () => profile };
}

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
const onEnd = jest.fn();
const open = async (at: AfterAt = "start", status = statusOf()) => {
  const view = await renderWithTheme(<After at={at} status={status} onEnd={onEnd} />);
  await settle();
  return view;
};
const press = async (name: string | RegExp) => {
  await fireEvent.press(screen.getByRole("button", { name }));
  await settle();
};
const answer = (words: string) =>
  fireEvent.press(screen.getByRole(/^(radio|checkbox)$/, { name: optionName(words) }));
const at = (title: string, counted?: string) => {
  expect(screen.getByRole("heading", { name: title }).props["aria-level"]).toBe("1");
  if (counted) expect(screen.getByText(`Extra questions ${counted}`)).toBeTruthy();
};
const moveKnob = (name: string, actionName: "increment" | "decrement") =>
  fireEvent(screen.getByRole("adjustable", { name }), "accessibilityAction", {
    nativeEvent: { actionName },
  });
/** Records so many seconds for the question that is picked. */
async function record(seconds: number) {
  await press("Record");
  await screen.findByRole("button", { name: "Stop recording" });
  await act(async () => {
    for (let tenth = 0; tenth < seconds * 10; tenth += 1) audio.hear(new Array(1600).fill(900));
  });
  await press("Stop recording");
  await waitFor(() => expect(files.size).toBeGreaterThan(0));
}
const SAVED_VOICE = {
  id: "0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a01",
  question: "worst_joke",
  durationMs: 2000,
  state: "pending",
  rejectionReason: null,
  createdAt: "2027-01-01T12:00:00.000Z",
};

const TITLES: Record<AfterStep, string> = {
  ages: "What age range?",
  monogamy: "Relationship structure",
  voice: "Let them hear you",
  hobbies: "Hobbies",
  religion: "Religion",
  work: "Work",
  drinking: "Drinking and drugs",
  politics: "Parties you could vote for",
  exercise: "Exercise",
  zodiac: "Star sign",
  pets: "Pets",
  bio: "Anything we missed?",
};

/** What each screen says under its question, or under each of its questions, word for word as the sheet has it. */
const CAPTIONS: Record<AfterStep, string[]> = {
  ages: ["Set the youngest and the oldest you want to meet."],
  monogamy: ["Pick the kind of relationship you want."],
  voice: ["Pick a question and answer it out loud, up to 30 seconds."],
  hobbies: ["Pick as many as you like. If yours is missing, pick Something else and type it."],
  religion: ["Pick the one closest to your beliefs."],
  work: [
    "Pick all that fit you now.",
    "Pick all the fields you study or work in.",
    "Write what you do, but not who you work for.",
  ],
  drinking: ["Pick how often you drink.", "Pick what you think about it, not what you do."],
  politics: ["Pick every party you could vote for, or None of them."],
  exercise: ["Pick how often you exercise."],
  zodiac: ["Pick your sign. Corgi counts."],
  pets: ["Pick the pets you have, or No pets."],
  bio: ["Write anything the questions missed, up to 500 characters."],
};

const RealXhr = globalThis.XMLHttpRequest;
const RealFormData = globalThis.FormData;
beforeEach(async () => {
  store.delete(MARK);
  onEnd.mockReset();
  audio.reset();
  files.clear();
  FakeXhr.install();
  await saveSession({
    sessionId: SESSION,
    accessToken: token("access"),
    accessExpiresAt: "2030-01-01T00:15:00.000Z",
    refreshToken: `${token("family")}.${token("refresh")}`,
    refreshExpiresAt: "2030-04-01T00:00:00.000Z",
  });
});
afterEach(async () => {
  jest.restoreAllMocks();
  // The mark's memory goes with the session it names.
  await clearSession();
});
afterAll(() => {
  globalThis.XMLHttpRequest = RealXhr;
  globalThis.FormData = RealFormData;
});

describe("the screens after the bank (#958)", () => {
  it("come one after another, counted as extra questions, and Skip through all of them saves nothing", async () => {
    const { sent } = serve();
    await open();
    for (const [place, step] of AFTER_STEPS.entries()) {
      at(TITLES[step], `${place + 1} of 12`);
      for (const caption of CAPTIONS[step]) expect(screen.getAllByText(caption)).toHaveLength(1);
      noProblems();
      expect(onEnd).not.toHaveBeenCalled();
      await press("Skip");
    }
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([]);
    expect(FakeXhr.sent).toEqual([]);
    expect(await afterAt()).toBeNull();
    expect(store.has(MARK)).toBe(false);
  });

  it("have a way back on every one but the first", async () => {
    serve();
    await open();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    await press("Skip");
    await press("Back");
    at("What age range?", "1 of 12");
  });

  it.each<[AfterStep, string[], string, Record<string, unknown>]>([
    ["monogamy", ["Monogamous"], "Let them hear you", { monogamy: "monogamous" }],
    ["hobbies", ["Hiking", "Cycling"], "Religion", { hobbies: ["hiking", "cycling"] }],
    ["religion", ["Lutheran"], "Work", { religion: "lutheran" }],
    ["work", ["At work", "Tech"], "Drinking and drugs", { status: ["at_work"], field: ["tech"] }],
    [
      "drinking",
      ["Socially", "Not my thing"],
      "Parties you could vote for",
      { drinking: "socially", drugsAttitude: "not_my_thing" },
    ],
    ["politics", ["Social Democrats"], "Exercise", { politics: ["sdp"] }],
    ["exercise", ["Weekly"], "Star sign", { exercise: "weekly" }],
    ["zodiac", ["Corgi"], "Pets", { zodiac: "corgi" }],
    ["pets", ["Dog"], "Anything we missed?", { pets: ["dog"] }],
  ])("save %s at its own Continue, beside what was there", async (step, words, next, fields) => {
    const { sent, profile } = serve();
    await open(step);
    at(TITLES[step]);
    // The hobbies stand in groups, closed at first.
    if (step === "hobbies") await press("Outdoors");
    for (const word of words) await answer(word);
    expect(sent).toEqual([]);
    await press("Continue");
    at(next);
    expect(sent.map(({ line }) => line)).toEqual(["PUT /profile"]);
    expect(profile()).toMatchObject({
      displayName: "Noa",
      prompts: PROMPTS,
      fields: { ...MANDATORY, ...fields },
    });
    expect(await afterAt()).toBe(AFTER_STEPS[AFTER_STEPS.indexOf(step) + 1]);
  });

  it("take a hobby the list lacks in the person's own words, and no way to reach them in it", async () => {
    const { sent, profile } = serve();
    await open("hobbies");
    await answer("Something else");
    const typed = () => screen.getByLabelText("Your own hobby");
    await fireEvent.changeText(typed(), "call 040 123 4567");
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    await fireEvent.changeText(typed(), "Curling");
    await press("Continue");
    at("Religion");
    expect(sent).toHaveLength(1);
    expect(profile().fields).toMatchObject({ hobbies: ["other"], hobbyOther: "Curling" });
  });

  it("hide a person from their own field at their word", async () => {
    const { profile } = serve();
    await open("work");
    await answer("Tech");
    expect(
      screen.getByText("Turn this on to stay hidden from people in the fields you picked."),
    ).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Hide me from people in my field"));
    await press("Continue");
    expect(profile().fields).toMatchObject({ field: ["tech"], hideFromField: true });
  });

  it("save the last one's words, and end", async () => {
    const { sent, profile } = serve();
    await open("bio");
    at("Anything we missed?", "12 of 12");
    await fireEvent.changeText(screen.getByLabelText("About you"), "I own a canoe.");
    await press("Continue");
    expect(profile().bio).toBe("I own a canoe.");
    expect(sent).toHaveLength(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(await afterAt()).toBeNull();
  });

  it("go on from Continue with nothing answered, and save nothing", async () => {
    const { sent } = serve();
    await open("monogamy");
    for (const step of AFTER_STEPS.slice(1)) {
      at(TITLES[step]);
      await press("Continue");
    }
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([]);
  });

  it("drop on Skip what was picked and not saved, here and on the next screen's Continue", async () => {
    const { sent, profile } = serve();
    await open("exercise");
    await answer("Weekly");
    await press("Skip");
    await answer("Corgi");
    await press("Continue");
    expect(sent).toHaveLength(1);
    expect(profile().fields).toEqual({ ...MANDATORY, zodiac: "corgi" });
  });

  it("show on the way back what was saved, and drop what was not", async () => {
    const { sent } = serve();
    await open("exercise");
    await answer("Weekly");
    await press("Continue");
    await answer("Corgi");
    await press("Back");
    at("Exercise");
    expect(screen.getByRole("radio", { name: "✓ Weekly" })).toBeTruthy();
    await press("Continue");
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it("count the answers of a screen with several questions, the switch among them aside", async () => {
    serve();
    await open("work");
    expect(screen.getByText("0 of 3 answered")).toBeTruthy();
    await answer("At work");
    expect(screen.getByText("1 of 3 answered")).toBeTruthy();
    await answer("Tech");
    expect(screen.getByText("2 of 3 answered")).toBeTruthy();
    await press("Skip");
    expect(screen.getByText("0 of 2 answered")).toBeTruthy();
    await press("Skip");
    expect(screen.queryByText(/answered$/)).toBeNull();
  });

  it.each([
    ["en-US", "Extra questions 2 of 12", "Skip", "Relationship structure"],
    ["fi-FI", "Lisäkysymykset 2 / 12", "Ohita", "Suhteen muoto"],
    ["sv-FI", "Extra frågor 2 av 12", "Hoppa över", "Relationsform"],
  ])("speak %s", async (tag, counted, skip, title) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    try {
      serve();
      await open("monogamy");
      expect(screen.getByText(counted)).toBeTruthy();
      expect(screen.getByRole("button", { name: skip })).toBeTruthy();
      expect(screen.getByRole("heading", { name: title })).toBeTruthy();
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });
});

describe("the ages", () => {
  it.each([
    [36, "31 – 41", { min: 31, max: 41 }],
    [18, "18 – 23", { min: 18, max: 23 }],
    [97, "92 – 99", { min: 92, max: 99 }],
  ])(
    "start five years either side of %d, and Continue saves them as they stand",
    async (age, words, ageWindow) => {
      const { sent } = serve();
      await open("start", statusOf({ age }));
      expect(screen.getByText(words)).toBeTruthy();
      expect(screen.getByText("Never shown to anyone. Only used for matching.")).toBeTruthy();
      await press("Continue");
      expect(sent).toEqual([{ line: "PUT /preferences", body: { ageWindow } }]);
      at("Relationship structure");
    },
  );

  it("are saved as they were moved, the youngest at most the oldest, and not again unchanged", async () => {
    const { sent } = serve();
    await open("start", statusOf({ age: 18 }));
    await moveKnob("Youngest", "decrement");
    for (let i = 0; i < 6; i += 1) await moveKnob("Oldest", "decrement");
    expect(screen.getByText("18 – 18")).toBeTruthy();
    await press("Continue");
    expect(sent.map(({ body }) => body)).toEqual([{ ageWindow: { min: 18, max: 18 } }]);
    await press("Back");
    expect(screen.getByText("18 – 18")).toBeTruthy();
    await press("Continue");
    expect(sent).toHaveLength(1);
  });

  it("Skipping the ages keeps the whole range", async () => {
    const { sent } = serve();
    await open();
    at("What age range?", "1 of 12");
    expect(screen.getByText("31 – 41")).toBeTruthy();
    await moveKnob("Oldest", "increment");
    expect(screen.getByText("31 – 42")).toBeTruthy();
    await press("Skip");
    // Nothing was sent, however they were moved: the account keeps the 18 to 99 it was made with.
    expect(sent).toEqual([]);
    await press("Back");
    expect(screen.getByText("31 – 41")).toBeTruthy();
    await press("Continue");
    expect(sent.map(({ body }) => body)).toEqual([{ ageWindow: { min: 31, max: 41 } }]);
  });

  it("start from those an older walk saved", async () => {
    const { sent } = serve();
    await open(
      "start",
      statusOf({ preferences: { seeks: ["man"], ageWindow: { min: 40, max: 52 } } }),
    );
    expect(screen.getByText("40 – 52")).toBeTruthy();
    await press("Continue");
    expect(sent).toEqual([]);
  });
});

describe("the sensitive answers", () => {
  it("are passed over without the consent, and the count says so", async () => {
    serve();
    await open("start", withoutConsent());
    const seen: string[] = [];
    for (let place = 1; place <= 10; place += 1) {
      expect(screen.getByText(`Extra questions ${place} of 10`)).toBeTruthy();
      seen.push(String(screen.getByRole("heading").props.children));
      await press("Skip");
    }
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(seen).not.toContain("Religion");
    expect(seen).not.toContain("Parties you could vote for");
  });

  it("open on the next screen where the consent went while the app was closed", async () => {
    serve();
    await open("politics", withoutConsent());
    at("Exercise");
  });
});

describe("the voice answer", () => {
  it("goes up at Continue with its question, and is there on the way back", async () => {
    serve();
    FakeXhr.answers = [{ status: 200, body: JSON.stringify(SAVED_VOICE) }];
    await open("voice");
    at("Let them hear you", "3 of 12");
    // What was answered in writing is not asked aloud.
    expect(screen.queryByRole("radio", { name: "My ideal Sunday" })).toBeNull();
    await fireEvent.press(screen.getByRole("radio", { name: "My worst joke" }));
    await record(2);
    await press("Continue");
    at("Hobbies");
    expect(FakeXhr.sent.map(({ method, url }) => `${method} ${new URL(url).pathname}`)).toEqual([
      "PUT /voice",
    ]);
    expect(partsOf(FakeXhr.sent[0])[0]).toMatchObject({ string: "worst_joke" });
    await press("Back");
    at("Let them hear you");
    expect(screen.getByRole("radio", { name: "✓ My worst joke" })).toBeTruthy();
    await press("Continue");
    expect(FakeXhr.sent).toHaveLength(1);
  });

  it("holds every way on while the microphone is open", async () => {
    serve();
    await open("voice");
    await fireEvent.press(screen.getByRole("radio", { name: "My worst joke" }));
    await press("Record");
    await screen.findByRole("button", { name: "Stop recording" });
    for (const name of ["Back", "Skip", "Continue"]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
  });

  it("is not sent on Skip, and the recordings leave the phone with the screens", async () => {
    serve();
    const { unmount } = await open("voice");
    await fireEvent.press(screen.getByRole("radio", { name: "My worst joke" }));
    await record(2);
    await press("Skip");
    at("Hobbies");
    // Gone from its screen too: Continue there would send what was passed by.
    await press("Back");
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
    await press("Continue");
    expect(FakeXhr.sent).toEqual([]);
    await act(async () => unmount());
    expect(files.size).toBe(0);
  });

  it.each([
    ["voice_too_short", "The recording is too short."],
    ["voice_too_long", "The recording is too long."],
    ["voice_unsupported", "This recording can’t be used. Record it again."],
    ["internal", "That didn’t work. Try again."],
  ])("says why one was not taken: %s", async (code, words) => {
    serve();
    FakeXhr.answers = [
      { status: 400, body: JSON.stringify({ error: { code, message: "x", requestId: "r" } }) },
    ];
    await open("voice");
    await fireEvent.press(screen.getByRole("radio", { name: "My worst joke" }));
    await record(2);
    await press("Continue");
    at("Let them hear you");
    expect(screen.getByText(words)).toBeTruthy();
    await press("Continue without this");
    at("Hobbies");
    expect(screen.queryByText(words)).toBeNull();
  });

  it("is passed over where the account has one from an older app", async () => {
    serve({ voice: SAVED_VOICE });
    await open();
    expect(screen.getByText("Extra questions 1 of 11")).toBeTruthy();
    await press("Skip");
    await press("Skip");
    at("Hobbies", "3 of 11");
  });

  it("is asked for where the account's own could not be read", async () => {
    serve({ refuse: (line) => (line === "GET /voice" ? refusal("internal", 500) : undefined) });
    await open("voice");
    at("Let them hear you", "3 of 12");
  });
});

describe("a save that does not get through", () => {
  it.each([
    ["ages", "PUT /preferences", "That didn’t work. Try again.", "Relationship structure"],
    [
      "exercise",
      "PUT /profile",
      "We couldn’t save your changes. Check your answers and try again.",
      "Star sign",
    ],
  ] as const)(
    "of %s says so, keeps the answer, and is passed by",
    async (step, line, words, next) => {
      let down = true;
      const { sent } = serve({
        refuse: (asked) => (down && asked === line ? refusal("internal", 500) : undefined),
      });
      await open(step);
      if (step === "exercise") await answer("Weekly");
      expect(screen.queryByRole("button", { name: "Continue without this" })).toBeNull();
      await press("Continue");
      at(TITLES[step]);
      expect(screen.getByText(words)).toBeTruthy();
      noProblems();
      await press("Continue without this");
      at(next);
      expect(screen.queryByText(words)).toBeNull();
      expect(sent).toHaveLength(1);
      // The one left behind is not saved with the next.
      down = false;
      await press("Back");
      if (step === "exercise") expect(screen.queryByRole("radio", { checked: true })).toBeNull();
    },
  );

  it("gets through at the next Continue", async () => {
    let down = true;
    const { profile } = serve({
      refuse: (line) => (down && line === "PUT /profile" ? refusal("internal", 500) : undefined),
    });
    await open("zodiac");
    await answer("Corgi");
    await press("Continue");
    at("Star sign");
    down = false;
    await press("Continue");
    at("Pets");
    expect(profile().fields).toMatchObject({ zodiac: "corgi" });
  });

  it("holds the buttons while it is under way", async () => {
    const answered = deferred<Response | undefined>();
    serve({
      refuse: (line) =>
        line === "PUT /profile" ? (answered.promise as Promise<Response>) : undefined,
    });
    await open("zodiac");
    await answer("Corgi");
    await press("Continue");
    for (const name of ["Back", "Skip", "Continue"]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
    await act(async () => answered.resolve(undefined));
    await settle();
    at("Pets");
  });

  it("waits no longer than fifteen seconds, and lands behind the next screen", async () => {
    const answered = deferred<Response | undefined>();
    const { profile } = serve({
      refuse: (line) =>
        line === "PUT /profile" ? (answered.promise as Promise<Response>) : undefined,
    });
    await open("zodiac");
    await answer("Corgi");
    jest.useFakeTimers();
    try {
      await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
      await act(() => jest.advanceTimersByTimeAsync(14_000));
      at("Star sign");
      await act(() => jest.advanceTimersByTimeAsync(1_000));
      at("Pets");
    } finally {
      jest.useRealTimers();
    }
    await act(async () => answered.resolve(undefined));
    await settle();
    at("Pets");
    expect(profile().fields).toMatchObject({ zodiac: "corgi" });
  });

  /** Continue, and so many milliseconds of waiting. */
  const waitAfterContinue = async (ms: number) => {
    jest.useFakeTimers();
    try {
      await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
      await act(() => jest.advanceTimersByTimeAsync(ms));
    } finally {
      jest.useRealTimers();
    }
  };
  /** The API with its first answer to `held` kept back until `land`. */
  const serveLate = (held: string) => {
    const late = deferred<Response | undefined>();
    let first = true;
    const served = serve({
      refuse: (line) => {
        if (line !== held || !first) return undefined;
        first = false;
        return late.promise as Promise<Response>;
      },
    });
    const land = async (answer?: Response) => {
      await act(async () => late.resolve(answer));
      await settle();
    };
    return { ...served, land };
  };

  it.each(["Skip", "Back"])(
    "keeps an answer that lands after %s was pressed on the next screen",
    async (way) => {
      const { profile, land } = serveLate("PUT /profile");
      await open("zodiac");
      await answer("Corgi");
      await waitAfterContinue(15_000);
      at("Pets");
      await answer("Cat");
      await press(way);
      await land();
      if (way === "Back") {
        at("Star sign");
        expect(screen.getByRole("radio", { name: "✓ Corgi" })).toBeTruthy();
      } else {
        at("Anything we missed?");
        await fireEvent.changeText(screen.getByLabelText("About you"), "I whistle.");
      }
      await press("Continue");
      expect(profile().fields).toMatchObject({ zodiac: "corgi" });
      // What was picked on the screen passed by is still nobody's answer.
      expect(profile().fields).not.toHaveProperty("pets");
    },
  );

  it.each([
    ["land after all", undefined, 1],
    ["fail after all", () => refusal("internal", 500), 2],
  ] as const)(
    "says of the ages that they are late, since nothing later would send them: they %s",
    async (_what, answerOfIt, times) => {
      const { sent, land } = serveLate("PUT /preferences");
      await open();
      await moveKnob("Oldest", "increment");
      await waitAfterContinue(15_000);
      at("What age range?");
      expect(screen.getByText("That didn’t work. Try again.")).toBeTruthy();
      await land(answerOfIt?.());
      await press("Continue");
      at("Relationship structure");
      const ages = sent.filter(({ line }) => line === "PUT /preferences").map(({ body }) => body);
      expect(ages).toHaveLength(times);
      expect(new Set(ages.map((body) => JSON.stringify(body))).size).toBe(1);
    },
  );

  it("leaves alone on Skip what the account was given meanwhile", async () => {
    // The phone goes on saving by itself what did not save before (#922), and the
    // next answer of the API has it.
    const { profile, sent, land } = serveLate("PUT /profile");
    await open("zodiac");
    profile().fields = { ...profile().fields, intent: "casual" };
    await answer("Corgi");
    await waitAfterContinue(15_000);
    at("Pets");
    await land();
    await press("Skip");
    await fireEvent.changeText(screen.getByLabelText("About you"), "I whistle.");
    await press("Continue");
    expect(sent.at(-1)?.body.fields).toMatchObject({ zodiac: "corgi", intent: "casual" });
  });

  it("sends with the next Continue an answer that failed behind the next screen", async () => {
    const { profile, land } = serveLate("PUT /profile");
    await open("zodiac");
    await answer("Corgi");
    await waitAfterContinue(15_000);
    at("Pets");
    await land(refusal("internal", 500));
    await press("Continue");
    expect(profile().fields).toMatchObject({ zodiac: "corgi" });
  });

  it("is waited for to its end with a recording, which is not lost when it fails", async () => {
    serve();
    FakeXhr.answers = [
      { status: 500, body: JSON.stringify({ error: { code: "internal" } }), after: 20_000 },
      { status: 200, body: JSON.stringify(SAVED_VOICE) },
    ];
    await open("voice");
    await fireEvent.press(screen.getByRole("radio", { name: "My worst joke" }));
    await record(2);
    await settle();
    await waitAfterContinue(21_000);
    at("Let them hear you");
    expect(screen.getByText("That didn’t work. Try again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Continue without this" })).toBeEnabled();
    await press("Continue");
    at("Hobbies");
    expect(FakeXhr.sent).toHaveLength(2);
  });

  it("says on the last screen that it is late, and stays there with the words", async () => {
    const { profile, land } = serveLate("PUT /profile");
    await open("bio");
    await fireEvent.changeText(screen.getByLabelText("About you"), "I whistle.");
    await waitAfterContinue(15_000);
    expect(onEnd).not.toHaveBeenCalled();
    expect(screen.getByText("That didn’t work. Try again.")).toBeTruthy();
    await land(refusal("internal", 500));
    await press("Continue");
    expect(profile().bio).toBe("I whistle.");
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("is not made at all with contact details in one's own words", async () => {
    const { sent } = serve();
    await open("bio");
    await fireEvent.changeText(screen.getByLabelText("About you"), "Write me: noa@example.com");
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Skip" })).toBeEnabled();
    await press("Skip");
    expect(sent).toEqual([]);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});

describe("a profile that cannot be read", () => {
  it("leaves the ages as they are, and offers another read or the way home where it is needed", async () => {
    let down = true;
    serve({
      refuse: (line) => (down && line === "GET /profile" ? refusal("internal", 500) : undefined),
    });
    await open();
    at("What age range?");
    await press("Skip");
    expect(screen.getByText(FAILED_TO_LOAD)).toBeTruthy();
    down = false;
    await press("Try again");
    at("Relationship structure");
  });

  it("ends them for whoever goes on without", async () => {
    serve({
      refuse: (line) => (line === "GET /profile" ? refusal("internal", 500) : undefined),
    });
    await open("pets");
    await press("Continue without this");
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(await afterAt()).toBeNull();
  });
});

describe("closed and opened again", () => {
  it("stands on the same screen, with what was saved there", async () => {
    serve();
    const first = await open();
    await press("Skip");
    await answer("Monogamous");
    await press("Continue");
    await press("Back");
    expect(store.get(MARK)).toBe(`${SESSION} monogamy`);
    await act(async () => first.unmount());
    const again = await afterAt();
    await open(again ?? "start");
    at("Relationship structure", "2 of 12");
    expect(screen.getByRole("radio", { name: "✓ Monogamous" })).toBeTruthy();
  });
});

describe("Android's back key", () => {
  const os = Platform.OS;
  afterEach(() => {
    Platform.OS = os;
  });
  /** Presses it as the system does: the last listener first, until one takes it. */
  const listened = () => {
    const listeners: (() => unknown)[] = [];
    jest.spyOn(BackHandler, "addEventListener").mockImplementation((_name, listener) => {
      const one = listener as () => unknown;
      listeners.push(one);
      return { remove: () => void listeners.splice(listeners.indexOf(one), 1) };
    });
    return async () => {
      let taken = false;
      await act(async () => {
        taken = [...listeners].reverse().some((listener) => listener() === true);
      });
      return taken;
    };
  };

  it("steps back as the arrow does, and leaves the app from the first", async () => {
    Platform.OS = "android";
    const key = listened();
    serve();
    await open("monogamy");
    expect(await key()).toBe(true);
    at("What age range?");
    expect(await key()).toBe(false);
    at("What age range?");
  });

  it("waits while the microphone is open", async () => {
    Platform.OS = "android";
    const key = listened();
    serve();
    await open("voice");
    await fireEvent.press(screen.getByRole("radio", { name: "My worst joke" }));
    await press("Record");
    await screen.findByRole("button", { name: "Stop recording" });
    expect(await key()).toBe(true);
    at("Let them hear you");
  });

  it("is listened to on no other platform", async () => {
    Platform.OS = "ios";
    const listen = jest.spyOn(BackHandler, "addEventListener");
    serve();
    await open("monogamy");
    expect(listen).not.toHaveBeenCalled();
  });
});
