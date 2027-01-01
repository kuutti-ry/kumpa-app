import { CONSENT_VERSIONS } from "@kuutti/i18n";
import { type OnboardingStatus, VOICE_QUESTION_KEYS } from "@kuutti/schema";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { BackHandler, Platform } from "react-native";
import { clearSession, saveSession } from "@/lib/session";
import { type HostNode, nameOf, noProblems, optionName } from "@/test/a11y";
import { fakeAudio } from "@/test/audio";
import { deferred } from "@/test/deferred";
import { FAILED_TO_LOAD } from "@/test/failed";
import { renderWithTheme } from "@/test/render";
import { FakeXhr, partsOf } from "@/test/xhr";
import { After } from "./After";
import { afterAt } from "./mark";
import { AFTER_STEPS, type AfterAt, type AfterStep } from "./steps";

// The screens after the bank (#958): each question of the maintainer's sheet, the
// one button under it, Skip while nothing is answered and Continue once something
// is, what it saves, and where the screens open again.

const { __audio: audio } = fakeAudio();
const { __files: files } = jest.requireMock("expo-file-system") as {
  __files: Map<string, Uint8Array>;
};
const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};
const MARK = "kuutti.preference.afterBank";
/** The voice's questions as the list has them, and not in an order of this phone's own. */
const DECK = JSON.stringify({ order: VOICE_QUESTION_KEYS.map((_, place) => place), at: 0 });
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
/** Every way on a screen has, wherever it stands on it. */
const waysOn = () =>
  screen
    .queryAllByRole("button", { name: /^(Skip|Continue|Continue without this)$/ })
    .map((button) => nameOf(button as unknown as HostNode));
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
  hobbies: "Interests",
  religion: "Religion",
  work: "Work",
  drinking: "Drinking and drugs",
  politics: "Parties you could vote for",
  exercise: "Exercise",
  zodiac: "Star sign",
  pets: "Pets",
  voice: "Let them hear you",
  bio: "Anything we missed?",
};

/** What each screen says under its question, or under each of its questions, word for word as the sheet has it. */
const CAPTIONS: Record<AfterStep, string[]> = {
  ages: ["Set the youngest and the oldest you want to meet."],
  monogamy: ["Pick the kind of relationship you want."],
  hobbies: ["Pick up to 10. If yours is missing, pick Something else and type it."],
  religion: ["Pick the one closest to your beliefs."],
  work: [
    "Pick all that fit you now.",
    "Pick fields you study or work in.",
    "Write what you do, but not who you work for.",
  ],
  drinking: ["Pick how often you drink.", "Pick what you think about it."],
  politics: ["Pick parties you could vote for, or None of them."],
  exercise: ["Pick how often you exercise."],
  zodiac: ["Pick your sign. Corgi counts."],
  pets: ["Pick the pets you have, or No pets."],
  voice: ["Pick a question and answer it out loud, up to 30 seconds."],
  bio: ["Write anything the questions missed, up to 500 characters."],
};

const RealXhr = globalThis.XMLHttpRequest;
const RealFormData = globalThis.FormData;
beforeEach(async () => {
  store.delete(MARK);
  store.set("kuutti.preference.voiceDeck", DECK);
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
  it("come one after another, counted as extra questions, and Skip through the rest saves nothing but the ages", async () => {
    const { sent } = serve();
    await open();
    for (const [place, step] of AFTER_STEPS.entries()) {
      at(TITLES[step], `${place + 1} of 12`);
      for (const caption of CAPTIONS[step]) expect(screen.getAllByText(caption)).toHaveLength(1);
      noProblems();
      expect(onEnd).not.toHaveBeenCalled();
      // The ages suggested are an answer already.
      const way = step === "ages" ? "Continue" : "Skip";
      expect(waysOn()).toEqual([way]);
      await press(way);
    }
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(sent.map(({ line }) => line)).toEqual(["PUT /preferences"]);
    expect(FakeXhr.sent).toEqual([]);
    expect(await afterAt()).toBeNull();
    expect(store.has(MARK)).toBe(false);
  });

  it("have a way back on every one but the first", async () => {
    serve();
    await open();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    await press("Continue");
    await press("Back");
    at("What age range?", "1 of 12");
  });

  it.each<[AfterStep, string[], string, Record<string, unknown>]>([
    ["monogamy", ["Monogamous"], "Interests", { monogamy: "monogamous" }],
    ["hobbies", ["Hiking", "Cycling"], "Religion", { hobbies: ["hiking", "cycling"] }],
    ["religion", ["Lutheran"], "Work", { religion: "lutheran" }],
    [
      "work",
      ["On parental leave", "Tech"],
      "Drinking and drugs",
      { status: ["parental_leave"], field: ["tech"] },
    ],
    [
      "drinking",
      ["A few times a month", "Not for me, but I don't mind"],
      "Parties you could vote for",
      { drinking: "few_times_a_month", drugsAttitude: "not_for_me" },
    ],
    ["politics", ["Social Democrats"], "Exercise", { politics: ["sdp"] }],
    [
      "exercise",
      ["Two or three times a week"],
      "Star sign",
      { exercise: "two_or_three_times_a_week" },
    ],
    ["zodiac", ["Corgi"], "Pets", { zodiac: "corgi" }],
    ["pets", ["Dog"], "Let them hear you", { pets: ["dog"] }],
  ])("save %s at its own Continue, beside what was there", async (step, words, next, fields) => {
    const { sent, profile } = serve();
    await open(step);
    at(TITLES[step]);
    // The hobbies stand in groups, closed at first.
    if (step === "hobbies") await press("Outdoors");
    expect(waysOn()).toEqual(["Skip"]);
    for (const word of words) {
      await answer(word);
      expect(waysOn()).toEqual(["Continue"]);
    }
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
    const typed = () => screen.getByLabelText("Your own interest");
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

  it("take the switch alone for an answer: it is saved, so the way on is Continue", async () => {
    const { profile } = serve();
    await open("work");
    expect(waysOn()).toEqual(["Skip"]);
    const hide = () => fireEvent.press(screen.getByLabelText("Hide me from people in my field"));
    await hide();
    expect(waysOn()).toEqual(["Continue"]);
    await hide();
    expect(waysOn()).toEqual(["Skip"]);
    await hide();
    await press("Continue");
    expect(profile().fields).toMatchObject({ hideFromField: true });
  });

  it("save the last one's words on one line, and end", async () => {
    const { sent, profile } = serve();
    await open("bio");
    at("Anything we missed?", "12 of 12");
    await fireEvent.changeText(screen.getByLabelText("About you"), "I own\na canoe.");
    await press("Continue");
    expect(profile().bio).toBe("I own a canoe.");
    expect(sent).toHaveLength(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(await afterAt()).toBeNull();
  });

  it("show on the way back what was saved, and drop what was not", async () => {
    const { sent } = serve();
    await open("exercise");
    await answer("Once a week");
    await press("Continue");
    await answer("Corgi");
    await press("Back");
    at("Exercise");
    expect(screen.getByRole("radio", { name: "✓ Once a week" })).toBeTruthy();
    await press("Continue");
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
    expect(waysOn()).toEqual(["Skip"]);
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
    await press("Continue");
    expect(screen.getByText("0 of 2 answered")).toBeTruthy();
    await press("Skip");
    expect(screen.queryByText(/answered$/)).toBeNull();
  });

  it.each([
    ["en-US", "Extra questions 2 of 12", "Skip", "Continue", "Relationship structure"],
    ["fi-FI", "Lisäkysymykset 2 / 12", "Ohita", "Jatka", "Suhteen muoto"],
    ["sv-FI", "Extra frågor 2 av 12", "Hoppa över", "Fortsätt", "Relationsform"],
  ])("speak %s", async (tag, counted, skip, onward, title) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    try {
      serve();
      await open("monogamy");
      expect(screen.getByText(counted)).toBeTruthy();
      expect(screen.getByRole("heading", { name: title })).toBeTruthy();
      expect(screen.getByRole("button", { name: skip })).toBeTruthy();
      await fireEvent.press(screen.getAllByRole("radio")[0] as never);
      expect(screen.getByRole("button", { name: onward })).toBeTruthy();
      expect(screen.queryByRole("button", { name: skip })).toBeNull();
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });
});

describe("the one button under a question (the maintainer, 01/01/2027)", () => {
  const type = (label: string, words: string) =>
    fireEvent.changeText(screen.getByLabelText(label), words);
  const look = (name: string) =>
    String(screen.getByRole("button", { name }).props.className).split(" ");

  it.each<[string, AfterStep, () => Promise<unknown>, () => Promise<unknown>]>([
    ["one answer", "exercise", () => answer("Never"), () => answer("Never")],
    ["an answer of several", "pets", () => answer("Dog"), () => answer("Dog")],
    ["one question of a few", "work", () => answer("Tech"), () => answer("Tech")],
    ["a job title", "work", () => type("Job title", "Nurse"), () => type("Job title", "")],
    ["the last words", "bio", () => type("About you", "Canoes."), () => type("About you", "")],
    [
      "a recording",
      "voice",
      async () => {
        await answer("My worst joke");
        await record(2);
      },
      () => press("Record again"),
    ],
  ])(
    "turns from Skip into Continue with %s, and back without it",
    async (_what, step, give, take) => {
      const { sent, profile } = serve();
      await open(step);
      expect(waysOn()).toEqual(["Skip"]);
      // White, and the colour of a way on only once there is something to go on with.
      expect(look("Skip")).toContain("bg-card");
      await give();
      expect(waysOn()).toEqual(["Continue"]);
      expect(look("Continue")).toContain("bg-primary");
      await take();
      expect(waysOn()).toEqual(["Skip"]);
      expect(look("Skip")).toContain("bg-card");
      await press("Skip");
      expect(sent).toEqual([]);
      expect(FakeXhr.sent).toEqual([]);
      expect(profile().fields).toEqual(MANDATORY);
    },
  );

  it("stays Skip for a question picked and not answered aloud, and forgets which it was", async () => {
    serve();
    await open("voice");
    await answer("My worst joke");
    expect(waysOn()).toEqual(["Skip"]);
    await press("Skip");
    at("Anything we missed?");
    await press("Back");
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
    expect(FakeXhr.sent).toEqual([]);
  });

  it("stays Skip over blank words, which are not kept", async () => {
    const { profile } = serve();
    await open("bio");
    await type("About you", "  \n ");
    expect(waysOn()).toEqual(["Skip"]);
    await press("Skip");
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(profile().bio).toBeNull();
  });

  it("is Continue over an answer saved before, and takes it from the account once it is taken back", async () => {
    const { profile } = serve();
    await open("exercise");
    await answer("Once a week");
    await press("Continue");
    await press("Back");
    expect(waysOn()).toEqual(["Continue"]);
    await answer("Once a week");
    expect(waysOn()).toEqual(["Skip"]);
    expect(profile().fields).toHaveProperty("exercise");
    await press("Skip");
    at("Star sign");
    expect(profile().fields).toEqual(MANDATORY);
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

  it("The ages have Continue alone, and until it is pressed the whole range stands", async () => {
    const { sent } = serve();
    await open();
    at("What age range?", "1 of 12");
    expect(waysOn()).toEqual(["Continue"]);
    await moveKnob("Oldest", "increment");
    expect(screen.getByText("31 – 42")).toBeTruthy();
    expect(waysOn()).toEqual(["Continue"]);
    // Nothing was sent, however they were moved: the account has the 18 to 99 it was made with.
    expect(sent).toEqual([]);
    await press("Continue");
    expect(sent.map(({ body }) => body)).toEqual([{ ageWindow: { min: 31, max: 42 } }]);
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
      await press(place === 1 ? "Continue" : "Skip");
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
    at("Let them hear you", "11 of 12");
    // What was answered in writing is not asked aloud.
    expect(screen.queryByRole("radio", { name: "My ideal Sunday" })).toBeNull();
    await fireEvent.press(screen.getByRole("radio", { name: "My worst joke" }));
    await record(2);
    await press("Continue");
    at("Anything we missed?");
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

  it("stays the account's where another was begun and passed by", async () => {
    serve();
    FakeXhr.answers = [{ status: 200, body: JSON.stringify(SAVED_VOICE) }];
    await open("voice");
    await answer("My worst joke");
    await record(2);
    await press("Continue");
    await press("Back");
    await press("Record again");
    await press("Skip");
    await press("Back");
    expect(screen.getByRole("radio", { name: "✓ My worst joke" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Record again" })).toBeTruthy();
    expect(FakeXhr.sent).toHaveLength(1);
  });

  it("has six questions, and six others at the button in its corner, which no other screen has", async () => {
    serve();
    await open("pets");
    expect(screen.queryByRole("button", { name: "Show other questions" })).toBeNull();
    await press("Skip");
    const questions = () =>
      screen.getAllByRole("radio").map((radio) => nameOf(radio as unknown as HostNode));
    const first = questions();
    expect(first).toHaveLength(6);
    await press("Show other questions");
    expect(questions()).toHaveLength(6);
    expect(questions().filter((question) => first.includes(question))).toEqual([]);
    await press("Skip");
    expect(screen.queryByRole("button", { name: "Show other questions" })).toBeNull();
  });

  it("holds every way on while the microphone is open", async () => {
    serve();
    await open("voice");
    await fireEvent.press(screen.getByRole("radio", { name: "My worst joke" }));
    await press("Record");
    await screen.findByRole("button", { name: "Stop recording" });
    for (const name of ["Back", ...waysOn()]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
  });

  it("is not sent on the way back, and the recordings leave the phone with the screens", async () => {
    serve();
    const { unmount } = await open("voice");
    await fireEvent.press(screen.getByRole("radio", { name: "My worst joke" }));
    await record(2);
    await press("Back");
    at("Pets");
    // Gone from its screen too: Continue there would send what was left.
    await press("Skip");
    at("Let them hear you");
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
    expect(waysOn()).toEqual(["Skip"]);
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
    at("Anything we missed?");
    expect(screen.queryByText(words)).toBeNull();
  });

  it("is passed over where the account has one from an older app", async () => {
    serve({ voice: SAVED_VOICE });
    await open();
    at("What age range?", "1 of 11");
    await open("pets");
    at("Pets", "10 of 11");
    await press("Skip");
    at("Anything we missed?", "11 of 11");
  });

  it("is asked for where the account's own could not be read", async () => {
    serve({ refuse: (line) => (line === "GET /voice" ? refusal("internal", 500) : undefined) });
    await open("voice");
    at("Let them hear you", "11 of 12");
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
      if (step === "exercise") await answer("Once a week");
      expect(waysOn()).toEqual(["Continue"]);
      await press("Continue");
      at(TITLES[step]);
      expect(screen.getByText(words)).toBeTruthy();
      expect(waysOn()).toEqual(["Continue", "Continue without this"]);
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
    for (const name of ["Back", ...waysOn()]) {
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
      await open("exercise");
      await answer("Once a week");
      await waitAfterContinue(15_000);
      at("Star sign");
      // What is picked and left by the way back is still nobody's answer.
      if (way === "Back") await answer("Corgi");
      await press(way);
      await land();
      if (way === "Back") {
        at("Exercise");
        expect(screen.getByRole("radio", { name: "✓ Once a week" })).toBeTruthy();
      } else {
        at("Pets");
        await answer("Cat");
      }
      await press("Continue");
      expect(profile().fields).toMatchObject({ exercise: "once_a_week" });
      expect(profile().fields).not.toHaveProperty("zodiac");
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
    await open("exercise");
    profile().fields = { ...profile().fields, intent: "casual" };
    await answer("Once a week");
    await waitAfterContinue(15_000);
    at("Star sign");
    await land();
    await press("Skip");
    await answer("Cat");
    await press("Continue");
    expect(sent.at(-1)?.body.fields).toMatchObject({ exercise: "once_a_week", intent: "casual" });
  });

  it.each(["Skip", "Continue"])(
    "sends with the next screen's %s an answer that failed behind it",
    async (way) => {
      const { profile, land } = serveLate("PUT /profile");
      await open("zodiac");
      await answer("Corgi");
      await waitAfterContinue(15_000);
      at("Pets");
      await land(refusal("internal", 500));
      if (way === "Continue") await answer("Cat");
      await press(way);
      at("Let them hear you");
      expect(profile().fields).toMatchObject({ zodiac: "corgi" });
    },
  );

  it("is made at the last screen for an answer that failed behind the recording's, which saves none", async () => {
    const { profile, land } = serveLate("PUT /profile");
    await open("pets");
    await answer("Cat");
    await waitAfterContinue(15_000);
    at("Let them hear you");
    await land(refusal("internal", 500));
    await press("Skip");
    at("Anything we missed?");
    await press("Skip");
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(profile().fields).toMatchObject({ pets: ["cat"] });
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
    at("Anything we missed?");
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
    expect(waysOn()).toEqual(["Continue"]);
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    // The words themselves are the only thing in the way.
    await fireEvent.changeText(screen.getByLabelText("About you"), "");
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
    await press("Continue");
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
    await press("Continue");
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
