import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { AccessibilityInfo, Platform, Text, View } from "react-native";
import { inReview } from "@/lib/api-url";
import { LocaleProvider } from "@/lib/locale";
import { leaveReview } from "@/lib/review";
import { clearSession, saveSession } from "@/lib/session";
import { type HostNode, noProblems, pressables } from "@/test/a11y";
import { deferred } from "@/test/deferred";
import { renderWithTheme } from "@/test/render";
import { useTheme } from "@/theme/ThemeProvider";
import { dropHeldAnswers, holdAnswers, readHeldAnswers } from "../held-answers";
import { SessionProvider, useSession } from "../session";
import { ReviewNotice } from "./ReviewNotice";

// The card of the signed-out screens on a phone the reviewers' password
// turned to the test environment (#560, ADR-081): that it is so, what that
// means, how to go on, and the way back to Kumpa itself.

jest.mock("@/lib/api-url", () => ({
  ...jest.requireActual("@/lib/api-url"),
  inReview: jest.fn(),
}));
jest.mock("@/lib/review", () => ({ leaveReview: jest.fn(), turnToReview: jest.fn() }));
jest.mock("@/theme/ThemeProvider", () => {
  const actual = jest.requireActual("@/theme/ThemeProvider");
  return { ...actual, useTheme: jest.fn(actual.useTheme) };
});
const turned = inReview as jest.Mock;
const leave = leaveReview as jest.Mock;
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

const TITLE = "Test environment";
const BODY =
  "This phone uses Kumpa's test environment. Every person here is invented, and nothing reaches Kumpa itself. Sign in with a test bank user from the review notes.";
const LEAVE = "Leave the test environment";
const RESTART = "Close the app and open it again.";
const FAILED = "That didn’t work. Try again.";

/** Every text on the screen, in order. */
const drawn = () => screen.queryAllByText(/./).map((node) => node.props.children as unknown);
/** The button's words as they are drawn: one text each, with its space (#467). */
const wordsOf = (label: string) => label.split(/(?<= )/);
const button = (name = LEAVE) => screen.getByRole("button", { name });
const dimmed = (name = LEAVE) => button(name).props.accessibilityState?.disabled === true;

beforeEach(async () => {
  turned.mockReset().mockReturnValue(true);
  leave.mockReset().mockResolvedValue(true);
  await clearSession();
  await dropHeldAnswers();
});
afterEach(() => {
  jest.restoreAllMocks();
  // A jest.fn keeps what a test gave it: the theme is the theme's own again.
  jest.mocked(useTheme).mockImplementation(jest.requireActual("@/theme/ThemeProvider").useTheme);
  (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
});

describe("ReviewNotice", () => {
  it("is nothing on a phone that was never turned", async () => {
    turned.mockReturnValue(false);
    await renderWithTheme(<ReviewNotice />);
    expect(drawn()).toEqual([]);
    expect(pressables(screen.toJSON() as HostNode)).toEqual([]);
  });

  it("is nothing where somebody is signed in, whatever screen draws it: the way back is taken with no session", async () => {
    await saveSession(SESSION);
    await renderWithTheme(
      <View>
        <Status />
        <ReviewNotice />
      </View>,
    );
    expect(await screen.findByText("signed-in")).toBeTruthy();
    expect(drawn()).toEqual(["signed-in"]);
    expect(pressables(screen.toJSON() as HostNode)).toEqual([]);
  });

  it("is nothing before the phone has said whether anybody is signed in, and stands once it says nobody is", async () => {
    const read = deferred<string | null>();
    const stored = getItemAsync.getMockImplementation() as (key: string) => Promise<string | null>;
    getItemAsync.mockImplementation((key: string) =>
      key === "kuutti.session" ? read.promise : stored(key),
    );
    try {
      await renderWithTheme(
        <View>
          <Status />
          <ReviewNotice />
        </View>,
      );
      expect(drawn()).toEqual(["loading"]);
      await act(async () => read.resolve(null));
      expect(await screen.findByText("signed-out")).toBeTruthy();
      expect(drawn()).toEqual(["signed-out", TITLE, BODY, ...wordsOf(LEAVE)]);
    } finally {
      getItemAsync.mockImplementation(stored);
    }
  });

  it("is not drawn while a code is exchanged, whatever screen draws it, and is once the code was refused (#870)", async () => {
    const answer = deferred<Response>();
    globalThis.fetch = jest.fn(() => answer.promise) as unknown as typeof fetch;
    await renderWithTheme(
      <View>
        <Exchange />
        <ReviewNotice />
      </View>,
    );
    expect(drawn()).toEqual(["exchange", TITLE, BODY, ...wordsOf(LEAVE)]);
    await fireEvent.press(screen.getByText("exchange"));
    expect(drawn()).toEqual(["exchange"]);
    await act(async () => answer.resolve(refused()));
    expect(await screen.findByText(TITLE)).toBeTruthy();
    expect(drawn()).toEqual(["exchange", TITLE, BODY, ...wordsOf(LEAVE)]);
  });

  it("says that this is the test environment, what that means and how to go on, with the way back", async () => {
    await renderWithTheme(<ReviewNotice />);
    expect(drawn()).toEqual([TITLE, BODY, ...wordsOf(LEAVE)]);
    expect(screen.getByRole("heading", { name: TITLE })).toBeTruthy();
    // The card's label, for a screen reader to land on.
    expect(screen.getByLabelText(TITLE)).toBeTruthy();
    expect(dimmed()).toBe(false);
    noProblems();
  });

  it("draws the button word by word, so that a word wider than the button at the largest text shrinks alone and never breaks (#467)", async () => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: "fi-FI" }]);
    await renderWithTheme(<ReviewNotice />);
    for (const word of ["Poistu ", "testiympäristöstä"].map((text) => screen.getByText(text))) {
      expect(word.props.numberOfLines).toBe(1);
      expect(word.props.adjustsFontSizeToFit).toBe(true);
    }
    // Spoken whole, by the button.
    expect(screen.getByRole("button", { name: "Poistu testiympäristöstä" })).toBeTruthy();
  });

  it("draws the button as one text on the web target, where text keeps one size and a word's own space would be lost", async () => {
    // Without ThemeProvider: its web path sets the colour scheme on a DOM
    // that jest-expo's iOS preset does not have.
    jest
      .mocked(useTheme)
      .mockReturnValue({ highContrast: false } as unknown as ReturnType<typeof useTheme>);
    jest.replaceProperty(Platform, "OS", "web");
    await render(
      <LocaleProvider>
        <SessionProvider>
          <ReviewNotice />
        </SessionProvider>
      </LocaleProvider>,
    );
    expect(await screen.findByRole("button", { name: LEAVE })).toBeTruthy();
    expect(drawn()).toEqual([TITLE, BODY, LEAVE]);
  });

  it.each([
    [
      "fi-FI",
      "Testiympäristö",
      "Tämä puhelin käyttää Kumpa-sovelluksen testiympäristöä. Jokainen henkilö täällä on keksitty, eikä mikään päädy varsinaiseen palveluun. Kirjaudu tarkastusohjeissa mainitulla testipankin käyttäjällä.",
      "Poistu testiympäristöstä",
    ],
    [
      "sv-FI",
      "Testmiljö",
      "Du använder Kumpas testmiljö på den här telefonen. Alla personer här är påhittade och inget skickas till den riktiga tjänsten. Logga in med ett av testbankens konton i granskningsanteckningarna.",
      "Lämna testmiljön",
    ],
  ])("says it in the language of a %s phone", async (languageTag, title, body, leaveLabel) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
    await renderWithTheme(<ReviewNotice />);
    expect(drawn()).toEqual([title, body, ...wordsOf(leaveLabel)]);
    expect(screen.getByRole("button", { name: leaveLabel })).toBeTruthy();
  });

  it("turns the phone back at the press, dimmed while it does and until the app has started again", async () => {
    const leaving = deferred<boolean>();
    leave.mockReturnValue(leaving.promise);
    await renderWithTheme(<ReviewNotice />);
    await fireEvent.press(button());
    expect(leave).toHaveBeenCalledTimes(1);
    expect(dimmed()).toBe(true);
    // A second press while it leaves does nothing more.
    await fireEvent.press(button());
    expect(leave).toHaveBeenCalledTimes(1);
    await act(async () => leaving.resolve(true));
    // Restarting: nothing is said, and nothing can be pressed in the moment before.
    expect(dimmed()).toBe(true);
    expect(drawn()).toEqual([TITLE, BODY, ...wordsOf(LEAVE)]);
  });

  it("forgets the answers given here before a sign-in, before the phone turns back: no bank login saves them in Kumpa itself", async () => {
    await holdAnswers({ name: "Tarkastaja", postalCode: "00100" });
    let heldAtTheTurn: unknown = "never asked";
    leave.mockImplementation(async () => {
      heldAtTheTurn = await readHeldAnswers();
      return true;
    });
    await renderWithTheme(<ReviewNotice />);
    await fireEvent.press(button());
    await act(async () => undefined);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(heldAtTheTurn).toBeNull();
    expect(await readHeldAnswers()).toBeNull();
  });

  it("asks the person to start the app again when the phone would not, aloud on an iPhone", async () => {
    jest.replaceProperty(Platform, "OS", "ios");
    const said = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions");
    said.mockClear();
    leave.mockResolvedValue(false);
    await renderWithTheme(<ReviewNotice />);
    await fireEvent.press(button());
    const words = await screen.findByText(RESTART);
    expect(words.props.accessibilityLiveRegion).toBe("assertive");
    expect(said).toHaveBeenLastCalledWith(RESTART, { queue: true });
    expect(drawn()).toEqual([TITLE, BODY, ...wordsOf(LEAVE), RESTART]);
    expect(dimmed()).toBe(false);
  });

  it("says the press did not go through when the mark could not be removed, and leaves at the next press", async () => {
    leave.mockRejectedValueOnce(new Error("the keychain is locked"));
    await renderWithTheme(<ReviewNotice />);
    await fireEvent.press(button());
    const words = await screen.findByText(FAILED);
    expect(words.props.accessibilityLiveRegion).toBe("assertive");
    expect(dimmed()).toBe(false);
    await fireEvent.press(button());
    expect(leave).toHaveBeenCalledTimes(2);
    // The words of the try before are gone while this one runs, and stay gone once it restarts.
    expect(screen.queryByText(FAILED)).toBeNull();
    expect(dimmed()).toBe(true);
  });

  it.each([
    ["fi-FI", "Poistu testiympäristöstä", "Sulje sovellus ja avaa se uudelleen."],
    ["sv-FI", "Lämna testmiljön", "Stäng appen och öppna den igen."],
  ])("asks for the restart in the language of a %s phone", async (languageTag, name, words) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
    leave.mockResolvedValue(false);
    await renderWithTheme(<ReviewNotice />);
    await fireEvent.press(button(name));
    expect(await screen.findByText(words)).toBeTruthy();
  });
});
