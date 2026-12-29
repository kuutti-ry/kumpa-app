import { Directory, File, Paths } from "expo-file-system";
import { Platform } from "react-native";
import { forgetRecording, forgetRecordings, keepRecording, recordingToday } from "./files";

// The recordings' files on the phone (ADR-086 §2): in a folder of their own in
// the app's cache, found by their names, and gone when they are needed no more.

const { __files: files } = jest.requireMock("expo-file-system") as {
  __files: Map<string, unknown>;
};
const WAV = Uint8Array.of(1, 2, 3);
const FOLDER = "file:///cache/kumpa-voice/";

beforeEach(() => files.clear());
afterEach(() => jest.restoreAllMocks());

it("keeps a recording under a name that says nothing, and each under its own", () => {
  const first = keepRecording(WAV, 2000, 1_798_000_000_000);
  const second = keepRecording(WAV, 3000, 1_798_000_000_000);
  expect(first).toEqual({
    uri: expect.stringMatching(/^file:\/\/\/cache\/kumpa-voice\/1798000000000-\d+\.wav$/),
    durationMs: 2000,
  });
  expect(second.uri).not.toBe(first.uri);
  expect(files.get(first.uri)).toBe(WAV);
});

it("says that it could not be kept, on a phone with no room", () => {
  jest.spyOn(File.prototype, "write").mockImplementation(() => {
    throw new Error("no space left");
  });
  expect(() => keepRecording(WAV, 2000)).toThrow("no space left");
});

describe("where a recording lies today", () => {
  it("is found by its name, though an update of the app moved the folder", () => {
    const { uri } = keepRecording(WAV, 2000);
    const name = uri.split("/").at(-1);
    expect(recordingToday(`file:///old/place/${name}`)).toBe(uri);
  });

  it.each([
    ["one the phone has cleared", `${FOLDER}1798000000000-9.wav`],
    ["a file of another name", `${FOLDER}notes.txt`],
    ["a way out of the folder", `${FOLDER}..`],
    ["nothing", ""],
  ])("is nowhere for %s", (_what, uri) => {
    files.set(`${FOLDER}notes.txt`, "x");
    expect(recordingToday(uri)).toBeNull();
  });

  it("is nowhere where the folder cannot be read, and on the web target, which records nothing", () => {
    const { uri } = keepRecording(WAV, 2000);
    const exists = jest.spyOn(File.prototype, "exists", "get").mockImplementation(() => {
      throw new Error("not readable");
    });
    expect(recordingToday(uri)).toBeNull();
    exists.mockRestore();
    jest.replaceProperty(Platform, "OS", "web");
    expect(recordingToday(uri)).toBeNull();
  });
});

describe("a recording that is needed no more", () => {
  it("goes alone", () => {
    const [first, second] = [keepRecording(WAV, 2000), keepRecording(WAV, 3000)];
    forgetRecording(first);
    expect([...files.keys()]).toEqual([second.uri]);
    // Gone already: nothing to remove, and nothing thrown.
    forgetRecording(first);
    expect([...files.keys()]).toEqual([second.uri]);
  });

  it("goes with every other, or with every other but one", () => {
    const [, kept] = [keepRecording(WAV, 1), keepRecording(WAV, 2), keepRecording(WAV, 3)];
    files.set("file:///cache/kumpa-held-photos/1-1.jpg", "a photo");
    forgetRecordings(kept?.uri);
    expect([...files.keys()].sort()).toEqual([
      "file:///cache/kumpa-held-photos/1-1.jpg",
      kept?.uri,
    ]);
    forgetRecordings();
    expect([...files.keys()]).toEqual(["file:///cache/kumpa-held-photos/1-1.jpg"]);
  });

  it("is no trouble where there is no folder, on the web target, or where the phone refuses", () => {
    new Directory(Paths.cache, "kumpa-voice").exists &&
      new Directory(Paths.cache, "kumpa-voice").delete();
    expect(() => forgetRecordings()).not.toThrow();
    const made = keepRecording(WAV, 1);
    jest.spyOn(File.prototype, "delete").mockImplementation(() => {
      throw new Error("busy");
    });
    expect(() => forgetRecording(made)).not.toThrow();
    expect(() => forgetRecordings()).not.toThrow();
    expect(files.size).toBe(1);
    jest.replaceProperty(Platform, "OS", "web");
    const list = jest.spyOn(Directory.prototype, "list");
    forgetRecording(made);
    forgetRecordings();
    expect(list).not.toHaveBeenCalled();
  });
});
