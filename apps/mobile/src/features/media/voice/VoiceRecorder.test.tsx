import type { VoiceQuestionKey } from "@kuutti/schema";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { File } from "expo-file-system";
import { useState } from "react";
import { AppState, Linking, Platform } from "react-native";
import { RevealProvider } from "@/lib/reveal";
import { noProblems } from "@/test/a11y";
import { fakeAudio } from "@/test/audio";
import { deferred } from "@/test/deferred";
import { renderWithTheme } from "@/test/render";
import type { Recording } from "./files";
import { VoiceRecorder } from "./VoiceRecorder";

// "Let them hear you" (ADR-086 §1, §2): a question first, then the microphone,
// which is asked for on the press alone and let go of whatever happens. Which
// questions are offered is useVoiceQuestions.test.tsx's.

const audioModule = fakeAudio();
const { __audio: audio, requestRecordingPermissionsAsync: ask } = audioModule;
const { __files: files } = jest.requireMock("expo-file-system") as {
  __files: Map<string, Uint8Array>;
};
const { captureException } = jest.requireMock("@sentry/react-native") as {
  captureException: jest.Mock;
};

const button = (name: string) => screen.findByRole("button", { name });
const press = async (name: string) => fireEvent.press(await button(name));
const disabled = (name: string) =>
  screen.getByRole("button", { name }).props.accessibilityState?.disabled === true;
const pick = (name: string) => fireEvent.press(screen.getByRole("radio", { name }));
/** Seconds of a voice, a tenth at a time, as the microphone gives it. */
const speak = (seconds: number, rate = 16_000) =>
  act(async () => {
    for (let tenth = 0; tenth < Math.round(seconds * 10); tenth += 1) {
      audio.hear(new Array(rate / 10).fill(900), rate);
    }
  });

const onRecording = jest.fn();
const onBusy = jest.fn();
const OFFERED = ["sunday", "my_dialect", "worst_joke"] as const satisfies VoiceQuestionKey[];
/** The page's part: it offers the questions, and holds the one picked and the recording. */
function Page({ start = null }: { start?: VoiceQuestionKey | null }) {
  const [question, setQuestion] = useState<VoiceQuestionKey | null>(start);
  const [recording, setRecording] = useState<Recording | null>(null);
  return (
    <VoiceRecorder
      questions={OFFERED}
      question={question}
      recording={recording}
      onQuestion={setQuestion}
      onRecording={(next) => {
        onRecording(next);
        setRecording(next);
      }}
      onBusy={onBusy}
    />
  );
}
const made = (): Recording | null => onRecording.mock.lastCall?.[0] ?? null;
/** The page with a question picked and the microphone open. */
async function recording() {
  const view = await renderWithTheme(<Page start="worst_joke" />);
  await press("Record");
  await button("Stop recording");
  return view;
}

beforeEach(() => {
  audio.reset();
  files.clear();
  for (const mock of [onRecording, onBusy, captureException]) mock.mockReset();
  ask.mockReset().mockResolvedValue({ granted: true });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("the questions", () => {
  it("are those the page offers, one of them picked at a time", async () => {
    await renderWithTheme(<Page />);
    expect(screen.getByLabelText("Let them hear you").props.accessibilityRole).toBe("radiogroup");
    const names = () => screen.getAllByRole("radio").map((node) => node.props.accessibilityLabel);
    expect(names()).toEqual(["My ideal Sunday", "A word in my dialect", "My worst joke"]);
    await pick("A word in my dialect");
    await pick("My worst joke");
    expect(names()).toEqual(["My ideal Sunday", "A word in my dialect", "✓ My worst joke"]);
    expect(screen.getAllByRole("radio", { checked: true })).toHaveLength(1);
    noProblems();
  });
});

describe("recording", () => {
  it("waits for a question, and asks for the microphone on the press alone", async () => {
    await renderWithTheme(<Page />);
    expect(screen.getByText("Pick a question first")).toBeTruthy();
    expect(screen.getByText("0:00 / 0:30")).toBeTruthy();
    expect(disabled("Record")).toBe(true);
    await pick("My worst joke");
    expect(screen.getByText("Tap to record")).toBeTruthy();
    expect(disabled("Record")).toBe(false);
    expect(ask).not.toHaveBeenCalled();
    expect(audio.mic.stream).toBeUndefined();
  });

  it("counts the seconds, ends on the second press and gives the file with its length", async () => {
    await recording();
    expect(onBusy).toHaveBeenLastCalledWith(true);
    expect(screen.getByText("Recording. Tap to stop.")).toBeTruthy();
    await speak(3.4);
    expect(screen.getByText("0:03 / 0:30")).toBeTruthy();
    await press("Stop recording");
    await button("Play: My worst joke");
    expect(audio.mic.on).toBe(false);
    expect(onBusy).toHaveBeenLastCalledWith(false);
    expect(made()?.durationMs).toBe(3400);
    expect(files.get(made()?.uri ?? "")).toHaveLength(44 + 3.4 * 32_000);
    expect(screen.getByText("0:00 / 0:03")).toBeTruthy();
    // Gone up nowhere: the page sends it, or not.
    expect(onRecording).toHaveBeenCalledTimes(1);
  });

  it("ends by itself at thirty seconds", async () => {
    await recording();
    await speak(31);
    await button("Play: My worst joke");
    expect(made()?.durationMs).toBe(30_000);
    expect(audio.mic.on).toBe(false);
    expect(screen.getByText("0:00 / 0:30")).toBeTruthy();
  });

  it("ends with what was said when the app leaves the screen, not for a glance at the notifications", async () => {
    const listeners: ((state: string) => void)[] = [];
    jest.spyOn(AppState, "addEventListener").mockImplementation((_event, listener) => {
      listeners.push(listener as (state: string) => void);
      return { remove: () => undefined } as never;
    });
    const goes = (state: string) =>
      act(async () => {
        for (const listener of listeners) listener(state);
      });
    await recording();
    await speak(2);
    await goes("inactive");
    expect(audio.mic.on).toBe(true);
    await goes("background");
    await button("Play: My worst joke");
    expect(made()?.durationMs).toBe(2000);
    expect(audio.mic.on).toBe(false);
    // With no microphone open there is nothing to end.
    await goes("background");
    expect(onRecording).toHaveBeenCalledTimes(1);
  });

  it("ends with what was said when a call takes the microphone, which then says nothing more", async () => {
    await recording();
    await speak(2);
    // Two seconds of nothing at all, not of silence.
    await waitFor(() => expect(made()?.durationMs).toBe(2000), { timeout: 4000 });
    expect(audio.mic.on).toBe(false);
  });

  it.each([
    ["under a second", 0.9, "That was too short. Try again."],
    ["nothing at all", 0, "The microphone didn’t start. Another app may be using it. Try again."],
  ])("keeps no recording of %s, and says so", async (_what, seconds, words) => {
    await recording();
    await speak(seconds);
    await press("Stop recording");
    expect(await screen.findByText(words)).toBeTruthy();
    expect(onRecording).not.toHaveBeenCalled();
    expect(files.size).toBe(0);
    // Another try begins from nothing.
    await press("Record");
    await button("Stop recording");
    expect(screen.queryByText(words)).toBeNull();
    expect(screen.getByText("0:00 / 0:30")).toBeTruthy();
  });

  it("says that the phone does not let it, with the way to its settings", async () => {
    ask.mockResolvedValue({ granted: false });
    const settings = jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
    await renderWithTheme(<Page start="worst_joke" />);
    await press("Record");
    expect(
      await screen.findByText(
        "Kumpa can’t use the microphone. Allow it in the phone’s settings and try again.",
      ),
    ).toBeTruthy();
    expect(audio.mic.stream).toBeUndefined();
    await press("Open the phone's settings");
    expect(settings).toHaveBeenCalledTimes(1);
    // A phone that cannot open them is reported, and nothing falls over.
    const error = new Error("no settings");
    settings.mockRejectedValueOnce(error);
    await press("Open the phone's settings");
    await waitFor(() => expect(captureException).toHaveBeenCalledWith(error));
    // Allowed there meanwhile.
    ask.mockResolvedValue({ granted: true });
    await press("Record");
    await button("Stop recording");
    expect(screen.queryByRole("button", { name: "Open the phone's settings" })).toBeNull();
  });

  it("says that the microphone did not start", async () => {
    await renderWithTheme(<Page start="worst_joke" />);
    audio.mic.refused = new Error("in use");
    await press("Record");
    expect(await screen.findByText(/^The microphone didn’t start\./)).toBeTruthy();
    expect(disabled("Record")).toBe(false);
    expect(onBusy).toHaveBeenLastCalledWith(false);
    expect(audio.mic.stream?.release).toHaveBeenCalledTimes(1);
    // And the next press opens it.
    await press("Record");
    await button("Stop recording");
  });

  it("says that this cannot record, on the web target", async () => {
    audio.mic.stream = null;
    await renderWithTheme(<Page start="worst_joke" />);
    await press("Record");
    expect(await screen.findByText("You can’t record here.")).toBeTruthy();
    expect(ask).not.toHaveBeenCalled();
  });

  it("takes another rate of an Android phone's as ours, and refuses what an iPhone should not give", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    const view = await recording();
    await speak(2, 48_000);
    await press("Stop recording");
    await button("Play: My worst joke");
    expect(made()?.durationMs).toBe(2000);
    await view.unmount();

    jest.replaceProperty(Platform, "OS", "ios");
    onRecording.mockReset();
    await recording();
    await speak(0.1, 48_000);
    expect(await screen.findByText(/^The microphone didn’t start\./)).toBeTruthy();
    expect(audio.mic.on).toBe(false);
    // What still comes after it was let go is nobody's.
    await speak(2);
    expect(onRecording).not.toHaveBeenCalled();
  });

  it("says that the phone could not keep it", async () => {
    const write = jest.spyOn(File.prototype, "write").mockImplementation(() => {
      throw new Error("no space left");
    });
    await recording();
    await speak(2);
    await press("Stop recording");
    expect(await screen.findByText("That didn’t work. Try again.")).toBeTruthy();
    expect(onRecording).not.toHaveBeenCalled();
    write.mockRestore();
    await press("Record");
    await button("Stop recording");
    expect(screen.queryByText("That didn’t work. Try again.")).toBeNull();
  });

  it("lets go of the microphone as its page is left, and keeps nothing", async () => {
    const view = await recording();
    await speak(2);
    const { stream } = audio.mic;
    await view.unmount();
    await waitFor(() => expect(stream?.release).toHaveBeenCalledTimes(1));
    expect(audio.mic.on).toBe(false);
    expect(onRecording).not.toHaveBeenCalled();
    expect(files.size).toBe(0);
  });

  it.each(["its page is left", "the app leaves the screen"])(
    "lets go of the microphone when %s while it is still opening",
    async (what) => {
      const listeners: ((state: string) => void)[] = [];
      jest.spyOn(AppState, "addEventListener").mockImplementation((_event, listener) => {
        listeners.push(listener as (state: string) => void);
        return { remove: () => undefined } as never;
      });
      const opening = deferred<void>();
      audio.mic.opening = opening.promise;
      const view = await renderWithTheme(<Page start="worst_joke" />);
      await press("Record");
      await waitFor(() => expect(audio.mic.stream?.start).toHaveBeenCalledTimes(1));
      if (what === "its page is left") await view.unmount();
      else {
        await act(async () => {
          for (const listener of listeners) listener("background");
        });
      }
      // A stop now would do nothing: it waits for the start.
      expect(audio.mic.stream?.release).not.toHaveBeenCalled();
      await act(async () => opening.resolve());
      expect(audio.mic.stream?.release).toHaveBeenCalledTimes(1);
      expect(audio.mic.on).toBe(false);
      expect(onRecording).not.toHaveBeenCalled();
    },
  );

  it("opens no microphone for a page that was left while the phone asked", async () => {
    const answer = deferred<{ granted: boolean }>();
    ask.mockReturnValueOnce(answer.promise);
    const view = await renderWithTheme(<Page start="worst_joke" />);
    await press("Record");
    expect(disabled("Record")).toBe(true);
    await view.unmount();
    await act(async () => answer.resolve({ granted: true }));
    expect(audio.mic.stream).toBeUndefined();
  });
});

describe("the recording just made", () => {
  it("plays from the phone's own file, on a press", async () => {
    await recording();
    await speak(3);
    await press("Stop recording");
    await press("Play: My worst joke");
    await button("Pause");
    expect(audio.last()?.replace).toHaveBeenCalledWith({ uri: made()?.uri });
    await act(async () => audio.last()?.tell({ currentTime: 1.2 }));
    expect(screen.getByText("0:01 / 0:03")).toBeTruthy();
    await act(async () => audio.last()?.tell({ playing: false, error: "gone" }));
    expect(screen.getByText("This didn’t play. Try again.")).toBeTruthy();
  });

  it("goes with another question picked, and is made anew on Record again", async () => {
    await recording();
    await speak(3);
    await press("Stop recording");
    await button("Play: My worst joke");
    await pick("A word in my dialect");
    expect(await button("Play: A word in my dialect")).toBeTruthy();
    expect(onRecording).toHaveBeenCalledTimes(1);
    await press("Record again");
    expect(made()).toBeNull();
    expect(await button("Record")).toBeTruthy();
    expect(screen.getByText("0:00 / 0:30")).toBeTruthy();
  });
});

describe("a recorder below the fold", () => {
  /** What the page was asked to bring into sight, by the words in it. */
  const reveal = jest.fn();
  const open = (start: VoiceQuestionKey | null = null) =>
    renderWithTheme(
      <RevealProvider value={reveal}>
        <Page start={start} />
      </RevealProvider>,
    );
  /** A frame, in which a reveal is asked for. */
  const frame = () =>
    act(async () => {
      await new Promise((done) => requestAnimationFrame(() => done(undefined)));
    });
  beforeEach(() => reveal.mockReset());

  it("comes into sight as a question is picked, and not on a page opened with one", async () => {
    await open("worst_joke");
    await button("Record");
    await frame();
    expect(reveal).not.toHaveBeenCalled();
    await pick("My ideal Sunday");
    await frame();
    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it("comes into sight again with what it says when the microphone is refused", async () => {
    ask.mockResolvedValue({ granted: false });
    await open("worst_joke");
    await press("Record");
    await button("Open the phone's settings");
    await frame();
    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it("comes into sight with the recording made, for its way to make another stands lower", async () => {
    await open("worst_joke");
    await press("Record");
    await button("Stop recording");
    await speak(3);
    await press("Stop recording");
    await button("Record again");
    await frame();
    expect(reveal).toHaveBeenCalledTimes(1);
  });
});
