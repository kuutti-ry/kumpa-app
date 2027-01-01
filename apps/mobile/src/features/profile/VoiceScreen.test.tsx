import type { VoiceAnswer } from "@kuutti/schema";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { AccessibilityInfo, Platform } from "react-native";
import { writePreference } from "@/lib/preferences";
import { saveSession } from "@/lib/session";
import { noProblems } from "@/test/a11y";
import { fakeAudio } from "@/test/audio";
import { deferred } from "@/test/deferred";
import { FAILED_TO_LOAD } from "@/test/failed";
import { expectPinnedHeader } from "@/test/layout";
import { renderWithTheme } from "@/test/render";
import { FakeXhr, partsOf } from "@/test/xhr";
import { VoiceScreen } from "./VoiceScreen";

// The profile's voice answer after onboarding (ADR-086): heard, recorded
// again, taken away, and said why it was refused. The one others hear stays
// until another is saved.

/** What the page brought into sight (#511); its way of scrolling is reveal.scroll.test.tsx's. */
const mockReveal = jest.fn();
jest.mock("@/lib/reveal", () => {
  const actual = jest.requireActual<typeof import("@/lib/reveal")>("@/lib/reveal");
  return { ...actual, useReveal: () => ({ ...actual.useReveal(), reveal: mockReveal }) };
});

const { __audio: audio } = fakeAudio();
const { __files: files } = jest.requireMock("expo-file-system") as {
  __files: Map<string, Uint8Array>;
};
const { __navigation: navigation } = jest.requireMock("expo-router") as {
  __navigation: { dispatch: jest.Mock; emit: (name: string, event: unknown) => void };
};
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const envelope = (code: string) => ({ error: { code, message: "x", requestId: "r" } });

const ANSWER: VoiceAnswer = {
  id: "0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a01" as VoiceAnswer["id"],
  question: "worst_joke",
  durationMs: 4200,
  state: "approved",
  rejectionReason: null,
  createdAt: "2026-12-29T12:00:00.000Z",
};
/** What was written on the profile already. */
const PROFILE = {
  displayName: "Aino",
  bio: null,
  fields: {},
  prompts: [{ key: "sunday", answer: "Rye bread" }],
  hiddenFields: [],
  specialCategoryConsent: null,
  updatedAt: "2026-12-29T12:00:00.000Z",
};

type Api = {
  voice?: VoiceAnswer | null;
  profile?: object | null;
  /** The answer to a line, in place of the usual. */
  refuse?: (line: string) => Response | Promise<Response> | undefined;
};
function serve({ voice = null, profile = PROFILE, refuse = () => undefined }: Api = {}) {
  const lines: string[] = [];
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const line = `${request.method} ${new URL(request.url).pathname}`;
    lines.push(line);
    const refused = refuse(line);
    if (refused) return refused;
    if (line === "GET /voice") return json({ voice });
    if (line === "GET /profile")
      return json({ profile, completeness: { complete: false, missing: [] }, home: null });
    if (line === "DELETE /voice") return new Response(null, { status: 204 });
    return json(envelope("not_found"), 404);
  }) as unknown as typeof fetch;
  return lines;
}

const OTHERS = "Show other questions";
const button = (name: string) => screen.findByRole("button", { name });
const press = async (name: string) => fireEvent.press(await button(name));
const disabled = (name: string) =>
  screen.getByRole("button", { name }).props.accessibilityState?.disabled === true;
const questions = () =>
  screen
    .getAllByRole("radio")
    .map((node) => String(node.props.accessibilityLabel ?? "").replace(/^✓ /, ""));
const pick = (name: string) => fireEvent.press(screen.getByRole("radio", { name }));
/** Records so many seconds for the question that is picked. */
async function record(seconds: number) {
  await press("Record");
  await button("Stop recording");
  await act(async () => {
    for (let tenth = 0; tenth < seconds * 10; tenth += 1) {
      audio.hear(new Array(1600).fill(900));
    }
  });
  await press("Stop recording");
  await waitFor(() => expect(files.size).toBe(1));
}

const RealXhr = globalThis.XMLHttpRequest;
const RealFormData = globalThis.FormData;
beforeEach(async () => {
  audio.reset();
  files.clear();
  // A phone that opens the questions for the first time: those the designers draw come first.
  await writePreference("voiceDeck", null);
  navigation.dispatch.mockClear();
  FakeXhr.install();
  await saveSession({
    sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
    accessToken: token("access"),
    accessExpiresAt: "2030-01-01T00:15:00.000Z",
    refreshToken: `${token("family")}.${token("refresh")}`,
    refreshExpiresAt: "2030-04-01T00:00:00.000Z",
  });
});
afterAll(() => {
  globalThis.XMLHttpRequest = RealXhr;
  globalThis.FormData = RealFormData;
});

describe("with a recording", () => {
  it.each<[string, Partial<VoiceAnswer>, string]>([
    ["others hear", { state: "approved" }, "On your card"],
    ["the machine has yet to read", { state: "pending" }, "In review. Others can’t hear it yet."],
    ["waits for a person", { state: "queued" }, "In review. Others can’t hear it yet."],
    [
      "gives a phone number",
      { state: "rejected", rejectionReason: "contact_details" },
      "Not accepted. Leave out phone numbers, addresses and usernames.",
    ],
    [
      "is hateful",
      { state: "rejected", rejectionReason: "hateful" },
      "Not accepted. Hateful speech cannot be used on Kumpa.",
    ],
    [
      "is sexual",
      { state: "rejected", rejectionReason: "sexual" },
      "Not accepted. Sexual content cannot be used on Kumpa.",
    ],
    [
      "threatens",
      { state: "rejected", rejectionReason: "threatening" },
      "Not accepted. Threats cannot be used on Kumpa.",
    ],
    [
      "is somebody else's voice",
      { state: "rejected", rejectionReason: "someone_else" },
      "Not accepted. Only your own voice should be heard.",
    ],
    [
      "has nothing to hear",
      { state: "rejected", rejectionReason: "nothing_heard" },
      "Not accepted. We couldn’t hear an answer. Try recording again.",
    ],
    [
      "was refused for another reason",
      { state: "rejected", rejectionReason: "other" },
      "Not accepted. Try recording another answer.",
    ],
    [
      "was refused without one",
      { state: "rejected", rejectionReason: null },
      "Not accepted. Try recording another answer.",
    ],
    [
      "nobody had time for",
      { state: "rejected", rejectionReason: "not_reviewed" },
      "Nobody had time to listen to this. You can record it again.",
    ],
  ])(
    "says of one that %s how it stands, with its question and its player",
    async (_what, patch, words) => {
      serve({ voice: { ...ANSWER, ...patch } });
      await renderWithTheme(<VoiceScreen />);
      expect(await screen.findByText(words)).toBeTruthy();
      expect(screen.getByText("My worst joke")).toBeTruthy();
      expect(await button("Play: My worst joke")).toBeTruthy();
      expect(screen.queryAllByRole("radio")).toEqual([]);
      // No questions, so nothing that brings others.
      expect(screen.queryByRole("button", { name: OTHERS })).toBeNull();
      expectPinnedHeader("Voice answer", "Back to your profile");
      noProblems();
    },
  );

  it("is recorded again with its question picked, and stays the one others hear until another is saved", async () => {
    const lines = serve({ voice: ANSWER });
    await renderWithTheme(<VoiceScreen />);
    await press("Record again");
    expect(
      await screen.findByText("Pick a question and answer it out loud, up to 30 seconds."),
    ).toBeTruthy();
    expect(screen.getByRole("radio", { name: "✓ My worst joke" })).toBeTruthy();
    // What was answered in writing is not asked aloud.
    expect(questions()).not.toContain("My ideal Sunday");
    // Others may be looked at with the one being answered again still there.
    await press(OTHERS);
    expect(screen.getByRole("radio", { name: "✓ My worst joke" })).toBeTruthy();
    expect(questions()).toHaveLength(6);
    expect(disabled("Save")).toBe(true);
    await record(2);
    expect(disabled("Save")).toBe(false);
    noProblems();
    expect(FakeXhr.sent).toEqual([]);

    const saved = {
      ...ANSWER,
      id: ANSWER.id.replace(/1$/, "2"),
      durationMs: 2000,
      state: "pending",
    };
    FakeXhr.answers = [{ status: 200, body: JSON.stringify(saved) }];
    await press("Save");
    expect(await screen.findByText("In review. Others can’t hear it yet.")).toBeTruthy();
    expect(screen.getByText("0:00 / 0:02")).toBeTruthy();
    expect(partsOf(FakeXhr.sent[0])[0]).toMatchObject({ string: "worst_joke" });
    // The phone keeps no copy, and the recorder is closed.
    expect(files.size).toBe(0);
    expect(screen.queryAllByRole("radio")).toEqual([]);
    expect(lines.filter((line) => line !== "GET /voice" && line !== "GET /profile")).toEqual([]);
  });

  it("is offered its question again though that was answered in writing since", async () => {
    serve({ voice: { ...ANSWER, question: "sunday" } });
    await renderWithTheme(<VoiceScreen />);
    await press("Record again");
    expect(await screen.findByRole("radio", { name: "✓ My ideal Sunday" })).toBeTruthy();
    // Only as long as it is the one: another picked, and it is answered in writing alone.
    await pick("A good first date is");
    expect(questions()).not.toContain("My ideal Sunday");
    expect(questions()).toHaveLength(6);
  });

  it("goes for good on the dialog's word alone, and the questions stand in its place", async () => {
    const lines = serve({ voice: ANSWER });
    await renderWithTheme(<VoiceScreen />);
    await press("Remove");
    expect(await screen.findByText("Remove your voice answer?")).toBeTruthy();
    await press("Keep it");
    await waitFor(() => expect(screen.queryByText("Remove your voice answer?")).toBeNull());
    expect(lines).not.toContain("DELETE /voice");
    await press("Remove");
    await press("Remove voice answer");
    await waitFor(() => expect(questions()).toHaveLength(6));
    expect(lines).toContain("DELETE /voice");
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
  });

  it("stays, and says so, when it could not be removed", async () => {
    serve({
      voice: ANSWER,
      refuse: (line) =>
        line === "DELETE /voice" ? json(envelope("media_unavailable"), 503) : undefined,
    });
    await renderWithTheme(<VoiceScreen />);
    await press("Remove");
    await press("Remove voice answer");
    expect(await screen.findByText("That didn’t work. Try again.")).toBeTruthy();
    expect(await button("Play: My worst joke")).toBeTruthy();
    // The words go with the next press.
    await press("Record again");
    await waitFor(() => expect(questions()).toHaveLength(6));
    expect(screen.queryByText("That didn’t work. Try again.")).toBeNull();
  });
});

// The check takes as long as the recording and a little more, so the screen asks
// again meanwhile (the maintainer, 01/01/2027).
describe("while the machine listens", () => {
  const IN_REVIEW = "In review. Others can’t hear it yet.";
  const ON_CARD = "On your card";
  const PENDING: VoiceAnswer = { ...ANSWER, state: "pending" };
  const OTHER = ANSWER.id.replace(/1$/, "2") as VoiceAnswer["id"];

  /** What the API says of the recording now; a test changes it between two reads. */
  let now: () => VoiceAnswer | null | Response | Promise<Response>;
  let lines: string[];
  /** What is said aloud once the screen stands. */
  let spoken: jest.SpyInstance;
  /** How many times the screen has asked since it opened. */
  const asked = () => lines.filter((line) => line === "GET /voice").length - 1;
  const pass = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));

  const open = async (first: VoiceAnswer) => {
    now = () => first;
    lines = serve({
      refuse: (line) => {
        if (line !== "GET /voice") return undefined;
        const said = now();
        return said instanceof Response || said instanceof Promise ? said : json({ voice: said });
      },
    });
    const view = await renderWithTheme(<VoiceScreen />);
    await pass(0);
    expect(screen.getByRole("button", { name: "Play: My worst joke" })).toBeTruthy();
    spoken = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockClear();
    return view;
  };

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it.each([
    ["ios", [[ON_CARD]]],
    // Its live region says the line that changed.
    ["android", []],
  ] as const)(
    "asks every two seconds until others hear it, says so on %s, and asks no more",
    async (os, said) => {
      jest.replaceProperty(Platform, "OS", os);
      await open(PENDING);
      await pass(1_999);
      expect(asked()).toBe(0);
      await pass(1);
      expect(asked()).toBe(1);
      await pass(2_000);
      expect(asked()).toBe(2);
      expect(screen.getByText(IN_REVIEW)).toBeTruthy();
      expect(spoken).not.toHaveBeenCalled();
      now = () => ANSWER;
      await pass(2_000);
      expect(screen.getByText(ON_CARD).props.accessibilityLiveRegion).toBe("polite");
      expect(screen.queryByText(IN_REVIEW)).toBeNull();
      expect(spoken.mock.calls).toEqual(said);
      await pass(120_000);
      expect(asked()).toBe(3);
    },
  );

  it.each<[string, Partial<VoiceAnswer>, string, boolean]>([
    ["goes on to a person", { state: "queued" }, IN_REVIEW, false],
    [
      "is refused",
      { state: "rejected", rejectionReason: "nothing_heard" },
      "Not accepted. We couldn’t hear an answer. Try recording again.",
      true,
    ],
  ])(
    "asks no more once it %s, and says on an iPhone what is new",
    async (_what, patch, words, isNew) => {
      await open(PENDING);
      now = () => ({ ...PENDING, ...patch });
      await pass(2_000);
      expect(screen.getByText(words)).toBeTruthy();
      await pass(120_000);
      expect(asked()).toBe(1);
      expect(spoken.mock.calls).toEqual(isNew ? [[words]] : []);
    },
  );

  it("says nothing over the recorder, which would hear it", async () => {
    await open(PENDING);
    await act(async () => {
      fireEvent.press(screen.getByRole("button", { name: "Record again" }));
    });
    now = () => ANSWER;
    await pass(2_000);
    expect(asked()).toBe(1);
    expect(spoken).not.toHaveBeenCalled();
  });

  it.each(["approved", "queued", "rejected"] as const)(
    "does not ask of one that is %s as the screen opens",
    async (state) => {
      await open({ ...ANSWER, state });
      await pass(120_000);
      expect(asked()).toBe(0);
    },
  );

  it.each<[string, () => Response | Promise<Response>]>([
    ["the API refuses", () => json(envelope("internal_error"), 500)],
    ["the network loses", () => Promise.reject(new TypeError("Network request failed"))],
  ])("passes over a read %s, and hears of it from the next", async (_what, failing) => {
    await open(PENDING);
    now = failing;
    await pass(2_000);
    expect(asked()).toBe(1);
    expect(screen.getByText(IN_REVIEW)).toBeTruthy();
    expect(screen.queryByText(FAILED_TO_LOAD)).toBeNull();
    now = () => ANSWER;
    await pass(2_000);
    expect(asked()).toBe(2);
    expect(screen.getByText(ON_CARD)).toBeTruthy();
  });

  it("gives up after thirty times, the words as they stood", async () => {
    await open(PENDING);
    await pass(58_000);
    expect(asked()).toBe(29);
    await pass(2_000);
    expect(asked()).toBe(30);
    await pass(600_000);
    expect(asked()).toBe(30);
    expect(screen.getByText(IN_REVIEW)).toBeTruthy();
  });

  it.each<[string, VoiceAnswer | null]>([
    ["another recording", { ...ANSWER, id: OTHER }],
    ["none at all", null],
  ])("takes no word of %s for this one's", async (_what, answer) => {
    await open(PENDING);
    now = () => answer;
    await pass(2_000);
    expect(screen.getByText(IN_REVIEW)).toBeTruthy();
    expect(spoken).not.toHaveBeenCalled();
    now = () => ANSWER;
    await pass(2_000);
    expect(screen.getByText(ON_CARD)).toBeTruthy();
  });

  it("asks anew of another recording, by its own id, though it had given up on the one before", async () => {
    await open(PENDING);
    await pass(120_000);
    expect(asked()).toBe(30);
    await press("Record again");
    await record(2);
    const saved: VoiceAnswer = { ...PENDING, id: OTHER };
    FakeXhr.answers = [{ status: 200, body: JSON.stringify(saved) }];
    await press("Save");
    await pass(0);
    expect(screen.getByText(IN_REVIEW)).toBeTruthy();
    // What the API still says of the one before is not about this one.
    now = () => ANSWER;
    await pass(2_000);
    expect(asked()).toBe(31);
    expect(screen.getByText(IN_REVIEW)).toBeTruthy();
    now = () => ({ ...saved, state: "approved" });
    await pass(2_000);
    expect(screen.getByText(ON_CARD)).toBeTruthy();
    expect(asked()).toBe(32);
  });

  it("asks no more once the person has left", async () => {
    const view = await open(PENDING);
    await pass(2_000);
    await view.unmount();
    await pass(120_000);
    expect(asked()).toBe(1);
  });

  it("says nothing of an answer that comes after they have left, and asks no more", async () => {
    const late = deferred<Response>();
    const view = await open(PENDING);
    now = () => late.promise;
    await pass(2_000);
    await view.unmount();
    await act(async () => late.resolve(json({ voice: ANSWER })));
    await pass(120_000);
    expect(asked()).toBe(1);
    expect(spoken).not.toHaveBeenCalled();
  });
});

describe("with none", () => {
  it.each([
    ["with no profile yet", null, true],
    ["with a question answered in writing", PROFILE, false],
  ])("offers the questions, %s", async (_what, profile, sunday) => {
    serve({ profile });
    await renderWithTheme(<VoiceScreen />);
    await waitFor(() => expect(questions()).toHaveLength(6));
    expect(questions().includes("My ideal Sunday")).toBe(sunday);
    expect(disabled("Save")).toBe(true);
    noProblems();
  });

  it("has the button that brings six others beside its title, pinned with it (the maintainer, 01/01/2027)", async () => {
    serve();
    await renderWithTheme(<VoiceScreen />);
    await waitFor(() => expect(questions()).toHaveLength(6));
    expectPinnedHeader("Voice answer", OTHERS);
    const before = questions();
    await press(OTHERS);
    expect(questions()).toHaveLength(6);
    expect(questions().filter((question) => before.includes(question))).toEqual([]);
  });

  it.each([
    [422, "voice_too_short", "The recording is too short."],
    [422, "voice_too_long", "The recording is too long."],
    [415, "voice_unsupported", "This recording can’t be used. Record it again."],
    [503, "media_unavailable", "That didn’t work. Try again."],
  ])("keeps the recording when %i %s refused it, and says why", async (status, code, words) => {
    serve();
    await renderWithTheme(<VoiceScreen />);
    await waitFor(() => expect(questions()).toHaveLength(6));
    await pick("My worst joke");
    await record(2);
    FakeXhr.answers = [{ status, body: JSON.stringify(envelope(code)) }];
    await press("Save");
    expect(await screen.findByText(words)).toBeTruthy();
    expect(files.size).toBe(1);
    expect(disabled("Save")).toBe(false);
    // And goes up on another try.
    FakeXhr.answers = [{ status: 200, body: JSON.stringify({ ...ANSWER, state: "pending" }) }];
    await press("Save");
    expect(await screen.findByText("In review. Others can’t hear it yet.")).toBeTruthy();
    expect(files.size).toBe(0);
  });

  it("is not left with an unsaved recording without the person's word", async () => {
    serve();
    await renderWithTheme(<VoiceScreen />);
    await waitFor(() => expect(questions()).toHaveLength(6));
    const leave = async () => {
      const event = { preventDefault: jest.fn(), data: { action: { type: "GO_BACK" } } };
      await act(async () => navigation.emit("beforeRemove", event));
      return event.preventDefault.mock.calls.length > 0;
    };
    expect(await leave()).toBe(false);
    await pick("My worst joke");
    await record(2);
    expect(await leave()).toBe(true);
    await press("Keep editing");
    expect(files.size).toBe(1);
    expect(await leave()).toBe(true);
    await press("Leave without saving");
    expect(navigation.dispatch).toHaveBeenCalledWith({ type: "GO_BACK" });
    expect(files.size).toBe(0);
  });

  it("brings into sight the recorder, then the way to save, then why it was refused", async () => {
    serve();
    mockReveal.mockReset();
    /** How many parts have been asked for once the frame has gone by. */
    const shown = async () => {
      await act(async () => {
        await new Promise((done) => requestAnimationFrame(done));
      });
      return mockReveal.mock.calls.length;
    };
    await renderWithTheme(<VoiceScreen />);
    await waitFor(() => expect(questions()).toHaveLength(6));
    expect(await shown()).toBe(0);
    await pick("My worst joke");
    expect(await shown()).toBe(1);
    await record(2);
    // The recording itself, and Save under it.
    expect(await shown()).toBe(3);
    FakeXhr.answers = [{ status: 422, body: JSON.stringify(envelope("voice_too_short")) }];
    await press("Save");
    await screen.findByText("The recording is too short.");
    expect(await shown()).toBe(4);
  });

  it("leaves no file behind when it goes with one unsaved", async () => {
    serve();
    const view = await renderWithTheme(<VoiceScreen />);
    await waitFor(() => expect(questions()).toHaveLength(6));
    await pick("My worst joke");
    await record(2);
    await view.unmount();
    expect(files.size).toBe(0);
  });
});

it.each(["GET /voice", "GET /profile"])("says that %s failed, and tries again", async (failing) => {
  let down = true;
  serve({
    voice: ANSWER,
    refuse: (line) =>
      down && line === failing ? json(envelope("internal_error"), 500) : undefined,
  });
  await renderWithTheme(<VoiceScreen />);
  expect(await screen.findByText(FAILED_TO_LOAD)).toBeTruthy();
  down = false;
  await press("Try again");
  expect(await button("Play: My worst joke")).toBeTruthy();
});
