import { act, fireEvent, screen } from "@testing-library/react-native";
import { a11yProblems, type HostNode, pressables } from "@/test/a11y";
import { fakeAudio } from "@/test/audio";
import { deferred } from "@/test/deferred";
import { renderWithTheme } from "@/test/render";
import { fetchVoiceUrl } from "./client";
import { VoicePlayer } from "./VoicePlayer";

jest.mock("./client", () => ({ fetchVoiceUrl: jest.fn() }));
const link = fetchVoiceUrl as jest.Mock;
const { __audio: audio, setAudioModeAsync } = fakeAudio();
const { __blur: blur } = jest.requireMock("expo-router") as { __blur: () => void };

// A voice answer that is up (ADR-086 §2): nothing is asked for or played before
// a press, since every link is counted against whoever asked.

const ID = "0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a01";
const PLAY = "Play: My worst joke";
const button = (name: string) => screen.findByRole("button", { name });
const press = async (name: string) => fireEvent.press(await button(name));
const show = () =>
  renderWithTheme(<VoicePlayer id={ID} durationMs={12_400} question="My worst joke" />);
const in15 = () => new Date(Date.now() + 15 * 60_000).toISOString();

beforeEach(() => {
  audio.reset();
  link
    .mockReset()
    .mockImplementation(async () => ({ url: "https://media.test/1", expiresAt: in15() }));
  setAudioModeAsync.mockClear();
});
afterEach(() => jest.restoreAllMocks());

it("asks for no link and plays nothing until it is pressed", async () => {
  await show();
  expect(await button(PLAY)).toBeTruthy();
  expect(screen.getByText("0:00 / 0:12")).toBeTruthy();
  expect(link).not.toHaveBeenCalled();
  expect(audio.last()?.play).not.toHaveBeenCalled();
  expect(pressables(screen.toJSON() as HostNode).flatMap((node) => a11yProblems(node))).toEqual([]);
});

it("plays on a press, with the ringer off too, says how far it is, pauses and goes on with one link", async () => {
  await show();
  await press(PLAY);
  await button("Pause");
  expect(link).toHaveBeenCalledWith(ID);
  expect(audio.last()?.replace).toHaveBeenCalledWith({ uri: "https://media.test/1" });
  expect(setAudioModeAsync).toHaveBeenCalledWith(
    expect.objectContaining({
      playsInSilentMode: true,
      allowsRecording: false,
      shouldPlayInBackground: false,
    }),
  );
  await act(async () => audio.last()?.tell({ currentTime: 5.6 }));
  expect(screen.getByText("0:05 / 0:12")).toBeTruthy();
  expect(screen.getByLabelText("5 of 12 seconds")).toBeTruthy();

  await press("Pause");
  expect(audio.last()?.pause).toHaveBeenCalled();
  await press(PLAY);
  await button("Pause");
  expect(audio.last()?.play).toHaveBeenCalledTimes(2);
  expect(link).toHaveBeenCalledTimes(1);
});

it("goes back to the start at its end, and plays again from there", async () => {
  await show();
  await press(PLAY);
  await button("Pause");
  // A hair past what it is said to last.
  await act(async () => audio.last()?.tell({ currentTime: 13.1 }));
  expect(screen.getByText("0:12 / 0:12")).toBeTruthy();
  await act(async () => audio.last()?.tell({ playing: false, didJustFinish: true }));
  await button(PLAY);
  expect(audio.last()?.seekTo).toHaveBeenCalledWith(0);
  expect(screen.getByText("0:00 / 0:12")).toBeTruthy();
  await press(PLAY);
  await button("Pause");
  expect(link).toHaveBeenCalledTimes(1);
});

it("asks for a new link once the first has run out", async () => {
  await show();
  await press(PLAY);
  await press("Pause");
  const now = Date.now();
  jest.spyOn(Date, "now").mockReturnValue(now + 16 * 60_000);
  link.mockResolvedValueOnce({
    url: "https://media.test/2",
    expiresAt: "2099-01-01T00:00:00.000Z",
  });
  await press(PLAY);
  await button("Pause");
  expect(link).toHaveBeenCalledTimes(2);
  expect(audio.last()?.replace).toHaveBeenLastCalledWith({ uri: "https://media.test/2" });
});

it("starts nothing when it was paused while its link was on its way", async () => {
  const slow = deferred<{ url: string; expiresAt: string }>();
  link.mockReturnValueOnce(slow.promise);
  await show();
  await press(PLAY);
  await press("Pause");
  await act(async () => slow.resolve({ url: "https://media.test/1", expiresAt: in15() }));
  expect(audio.last()?.play).not.toHaveBeenCalled();
  expect(await button(PLAY)).toBeTruthy();
});

it("says nothing of a link that failed after it was paused", async () => {
  const refused = deferred<never>();
  link.mockReturnValueOnce(refused.promise);
  await show();
  await press(PLAY);
  await press("Pause");
  await act(async () => refused.reject(new Error("offline")));
  expect(screen.queryByText("This didn’t play. Try again.")).toBeNull();
});

it("says that it did not play, and tries again on the next press", async () => {
  link.mockRejectedValueOnce(new Error("offline"));
  await show();
  await press(PLAY);
  expect(await screen.findByText("This didn’t play. Try again.")).toBeTruthy();
  await press(PLAY);
  await button("Pause");
  expect(screen.queryByText("This didn’t play. Try again.")).toBeNull();
  // A file the player could not read: the next press asks for a new link.
  await act(async () => audio.last()?.tell({ playing: false, error: "decoding" }));
  expect(screen.getByText("This didn’t play. Try again.")).toBeTruthy();
  await press(PLAY);
  await button("Pause");
  expect(link).toHaveBeenCalledTimes(3);
});

it("offers to go on when the phone stopped it, not while it waits for sound", async () => {
  await show();
  await press(PLAY);
  await button("Pause");
  await act(async () => audio.last()?.tell({ playing: false, isBuffering: true }));
  expect(await button("Pause")).toBeTruthy();
  await act(async () => audio.last()?.tell({ playing: true, isBuffering: false }));
  await act(async () => audio.last()?.tell({ playing: false }));
  expect(await button(PLAY)).toBeTruthy();
});

it("stops as its screen is left, for another one over it or for good", async () => {
  const view = await show();
  await press(PLAY);
  await button("Pause");
  await act(async () => blur());
  expect(audio.last()?.pause).toHaveBeenCalled();
  expect(await button(PLAY)).toBeTruthy();

  // Gone while its link was on its way: the released player is left alone.
  const slow = deferred<{ url: string; expiresAt: string }>();
  link.mockReturnValueOnce(slow.promise);
  jest.spyOn(Date, "now").mockReturnValue(Date.now() + 16 * 60_000);
  await press(PLAY);
  await view.unmount();
  await act(async () => slow.resolve({ url: "https://media.test/3", expiresAt: in15() }));
  expect(audio.last()?.replace).not.toHaveBeenCalledWith({ uri: "https://media.test/3" });
});
