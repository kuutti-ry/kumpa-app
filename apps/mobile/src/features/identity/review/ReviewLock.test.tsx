import { act, fireEvent, screen } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { Text, View } from "react-native";
import { inReview, reviewApiUrl } from "@/lib/api-url";
import { clearSession, saveSession } from "@/lib/session";
import { type HostNode, noProblems, pressables } from "@/test/a11y";
import { deferred } from "@/test/deferred";
import { renderWithTheme } from "@/test/render";
import { useSession } from "../session";
import { ReviewLock, reviewLockOffered } from "./ReviewLock";

// The lock in the top corner of the signed-out screens (#560, ADR-081): a
// button anybody can see and a screen reader can name, drawn only where the
// build names a test environment, the phone is not turned to it yet, and
// nobody is signed in.

jest.mock("@/lib/api-url", () => ({
  ...jest.requireActual("@/lib/api-url"),
  inReview: jest.fn(),
  reviewApiUrl: jest.fn(),
}));
const turned = inReview as jest.Mock;
const named = reviewApiUrl as jest.Mock;
const { getItemAsync } = jest.requireMock("expo-secure-store") as { getItemAsync: jest.Mock };

const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
/** A session as the phone keeps one. */
const SESSION = {
  sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
  accessToken: token("access"),
  accessExpiresAt: "2030-01-01T00:15:00.000Z",
  refreshToken: `${token("family")}.${token("refresh")}`,
  refreshExpiresAt: "2030-04-01T00:00:00.000Z",
};
/** What the phone says of its session, drawn so that a test can wait for it. */
function Status() {
  return <Text>{useSession().status}</Text>;
}
/** A sign-in begun by the bank's return on another screen of the stack: a press sends its code (#870). */
function Exchange() {
  const { signIn } = useSession();
  return (
    <Text onPress={() => void signIn("c".repeat(43), "5a1e".repeat(16)).catch(() => undefined)}>
      exchange
    </Text>
  );
}
const refused = () =>
  new Response(
    JSON.stringify({ error: { code: "auth_code_used", message: "x", requestId: "r" } }),
    { status: 401, headers: { "content-type": "application/json" } },
  );

beforeEach(async () => {
  turned.mockReset().mockReturnValue(false);
  named.mockReset().mockReturnValue("https://api.staging.example.test");
  await clearSession();
});
afterEach(() => {
  (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
});

describe("ReviewLock", () => {
  it("is one button, named for whom it is, a finger wide, and opens the reviewers' screen", async () => {
    const onOpen = jest.fn();
    await renderWithTheme(<ReviewLock onOpen={onOpen} />);
    const lock = screen.getByRole("button", { name: "For app reviewers" });
    expect(screen.getAllByRole("button")).toHaveLength(1);
    // An icon alone: the label is all a screen reader has.
    expect(screen.queryByText(/./)).toBeNull();
    noProblems();
    await fireEvent.press(lock);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["fi-FI", "Sovelluksen tarkastajille"],
    ["sv-FI", "För appgranskare"],
  ])("is named in the language of a %s phone", async (languageTag, name) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
    await renderWithTheme(<ReviewLock onOpen={jest.fn()} />);
    expect(screen.getByRole("button", { name })).toBeTruthy();
  });

  it("is not drawn in a build that names no test environment", async () => {
    named.mockReturnValue(null);
    await renderWithTheme(<ReviewLock onOpen={jest.fn()} />);
    expect(pressables(screen.toJSON() as HostNode)).toEqual([]);
  });

  it("is not drawn on a phone already turned to the test environment", async () => {
    turned.mockReturnValue(true);
    await renderWithTheme(<ReviewLock onOpen={jest.fn()} />);
    expect(pressables(screen.toJSON() as HostNode)).toEqual([]);
  });

  it("is not drawn where somebody is signed in, whatever screen draws it: no session is turned over", async () => {
    await saveSession(SESSION);
    await renderWithTheme(
      <View>
        <Status />
        <ReviewLock onOpen={jest.fn()} />
      </View>,
    );
    expect(await screen.findByText("signed-in")).toBeTruthy();
    expect(pressables(screen.toJSON() as HostNode)).toEqual([]);
  });

  it("is not drawn while a code is exchanged, whatever screen draws it, and is once the code was refused (#870)", async () => {
    const answer = deferred<Response>();
    globalThis.fetch = jest.fn(() => answer.promise) as unknown as typeof fetch;
    await renderWithTheme(
      <View>
        <Exchange />
        <ReviewLock onOpen={jest.fn()} />
      </View>,
    );
    expect(screen.getByRole("button", { name: "For app reviewers" })).toBeTruthy();
    await fireEvent.press(screen.getByText("exchange"));
    expect(screen.queryByRole("button", { name: "For app reviewers" })).toBeNull();
    await act(async () => answer.resolve(refused()));
    expect(await screen.findByRole("button", { name: "For app reviewers" })).toBeTruthy();
  });

  it("is not drawn before the phone has said whether anybody is signed in, and is once it says nobody is", async () => {
    const read = deferred<string | null>();
    const stored = getItemAsync.getMockImplementation() as (key: string) => Promise<string | null>;
    getItemAsync.mockImplementation((key: string) =>
      key === "kuutti.session" ? read.promise : stored(key),
    );
    try {
      await renderWithTheme(
        <View>
          <Status />
          <ReviewLock onOpen={jest.fn()} />
        </View>,
      );
      expect(screen.getByText("loading")).toBeTruthy();
      expect(pressables(screen.toJSON() as HostNode)).toEqual([]);
      await act(async () => read.resolve(null));
      expect(await screen.findByText("signed-out")).toBeTruthy();
      expect(screen.getByRole("button", { name: "For app reviewers" })).toBeTruthy();
    } finally {
      getItemAsync.mockImplementation(stored);
    }
  });
});

describe("reviewLockOffered", () => {
  it.each([
    ["a build that names a test environment, on a phone not turned", "https://x.test", false, true],
    ["a phone already turned", "https://x.test", true, false],
    ["a build that names none", null, false, false],
    ["a build that names none, whatever the phone holds", null, true, false],
  ])("is as the screens draw it: %s", (_what, url, isTurned, offered) => {
    named.mockReturnValue(url);
    turned.mockReturnValue(isTurned);
    expect(reviewLockOffered()).toBe(offered);
  });
});
