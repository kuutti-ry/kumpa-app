import * as SecureStore from "expo-secure-store";
import { clearSession, saveSession } from "@/lib/session";
import { fingerprintOf } from "@/test/fingerprints";
import { asSource, rememberSource, sourcesOf } from "./sources";

// Which picture of the library each photo came from (the maintainer,
// 01/01/2027): kept on this phone for the photos there are, and gone with the
// session.

const KEY = "kuutti.preference.photoSources";
const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;
const kept = () => JSON.parse(store.get(KEY) ?? "null") as unknown;
const [A, B, C] = ["a", "b", "c"].map(fingerprintOf) as [string, string, string];
const session = (seed: string) => ({
  sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
  accessToken: (seed + "x".repeat(43)).slice(0, 43),
  accessExpiresAt: "2030-01-01T00:15:00.000Z",
  refreshToken: `${"f".repeat(43)}.${"r".repeat(43)}`,
  refreshExpiresAt: "2030-04-01T00:00:00.000Z",
});

beforeEach(async () => {
  await saveSession(session("access"));
  store.delete(KEY);
});

it("knows the pictures of the photos asked about, and has none for another", async () => {
  await rememberSource("one", A);
  await rememberSource("two", B);
  expect(await sourcesOf(["two", "unknown", "one"])).toEqual([B, A]);
});

it("keeps each of several remembered in a row, which a read after them waits for", async () => {
  // Nobody waits for these: the photos go up one behind another.
  void rememberSource("one", A);
  void rememberSource("two", B);
  void rememberSource("three", C);
  expect(await sourcesOf(["one", "two", "three"])).toEqual([A, B, C]);
});

it("has the newest of a photo remembered twice", async () => {
  await rememberSource("one", A);
  await rememberSource("one", B);
  expect(await sourcesOf(["one"])).toEqual([B]);
});

it("lets go of what it held of a photo that is gone", async () => {
  await rememberSource("one", A);
  await rememberSource("two", B);
  expect(await sourcesOf(["two"])).toEqual([B]);
  expect(await sourcesOf(["one", "two"])).toEqual([B]);
  expect(kept()).toEqual({ two: B });
});

it("writes nothing where there is nothing to let go of", async () => {
  await rememberSource("one", A);
  const write = SecureStore.setItemAsync as jest.Mock;
  write.mockClear();
  await sourcesOf(["one", "two"]);
  await sourcesOf(["one"]);
  expect(write).not.toHaveBeenCalled();
});

it.each([
  ["no JSON", "{"],
  ["a list", JSON.stringify([A])],
  ["something else of the photo", JSON.stringify({ one: 7 })],
  ["what is no fingerprint", JSON.stringify({ one: "file:///a.jpg" })],
])(
  "knows of none where the phone holds %s, and remembers the next all the same",
  async (_, raw) => {
    store.set(KEY, raw);
    expect(await sourcesOf(["one"])).toEqual([]);
    await rememberSource("one", A);
    expect(await sourcesOf(["one"])).toEqual([A]);
  },
);

it("goes when the phone signs out, and stays while only the token is renewed", async () => {
  await rememberSource("one", A);
  await saveSession(session("renewed"));
  expect(await sourcesOf(["one"])).toEqual([A]);
  await clearSession();
  expect(await sourcesOf(["one"])).toEqual([]);
  expect(store.has(KEY)).toBe(false);
});

describe("asSource", () => {
  it.each([
    ["a fingerprint", A, A],
    ["one a character short", A.slice(1), undefined],
    ["one a character long", `${A}0`, undefined],
    ["one in capitals", "A".repeat(32), undefined],
    ["other letters", "g".repeat(32), undefined],
    ["nothing", undefined, undefined],
    ["null", null, undefined],
    ["a number", 7, undefined],
  ])("reads %s", (_what, value, read) => {
    expect(asSource(value)).toBe(read);
  });
});
