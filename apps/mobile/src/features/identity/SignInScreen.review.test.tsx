import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { BackHandler, Platform, Text, View } from "react-native";
import { inReview } from "@/lib/api-url";
import { turnToReview } from "@/lib/review";
import {
  clearSession,
  currentSession,
  markLoginStarted,
  saveSession,
  takeLoginStarted,
} from "@/lib/session";
import { noProblems } from "@/test/a11y";
import { deferred } from "@/test/deferred";
import { renderWithTheme, underProviders } from "@/test/render";
import { bindAgreements, dropAgreements, holdAgreements } from "./agreements";
import { dropHeldAnswers } from "./held-answers";
import { SignInScreen } from "./SignInScreen";
import { useSession } from "./session";
import { challengeOf } from "./verifier";

// The reviewers' way in on the signed-out screens (#560, ADR-081): the lock in
// the top corner of the first screen and of the bank's, the screen it opens
// and the way back to where it was opened, and a phone turned to the test
// environment, which says so on both screens and draws no lock. The screen
// itself, the lock and the card have tests of their own in `review/`.

jest.mock("@/lib/api-url", () => ({
  ...jest.requireActual("@/lib/api-url"),
  inReview: jest.fn(),
}));
jest.mock("@/lib/review", () => ({ leaveReview: jest.fn(), turnToReview: jest.fn() }));
const turned = inReview as jest.Mock;
const turn = turnToReview as jest.Mock;

const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};
const { __router: router } = jest.requireMock("expo-router") as {
  __router: { dismissTo: jest.Mock };
};
const { openBrowserAsync: sheet } = jest.requireMock("expo-web-browser") as {
  openBrowserAsync: jest.Mock;
};
const AGREED = "kuutti.preference.agreedVersions";
/** This phone recorded an agreement before: somebody with an account goes straight to the bank. */
const remember = () => store.set(AGREED, "true");

const LOCK = "For app reviewers";
const FIRST = "A more confident start to dating";
const BANK = "Identification";
const WHY = "Use your Finnish bank ID to confirm your identity and age.";
const TERMS = "Accept terms of use";
const NOTICE = "Test environment";
const LEAVE = "Leave the test environment";
const HAVE_ACCOUNT = "I already have an account";
const PASSWORD = "a-review-password-of-forty-characters-0001";
const CODE = "c".repeat(43);
const VERIFIER = "5a1e".repeat(16);
let logins = 0;
/** A login this phone started, whose answer is still out: without one a refusal is a link somebody wrote (#899). */
const aLogin = () => markLoginStarted(String(++logins).padStart(64, "0"));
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
/** The sign-in screen as a link opens it (`/auth`), on a phone where somebody is signed in. */
async function openedSignedIn(link: { error?: string }) {
  await saveSession(SESSION);
  const view = await renderWithTheme(
    <View>
      <Status />
      <SignInScreen {...link} />
    </View>,
  );
  expect(await screen.findByText("signed-in")).toBeTruthy();
  return view;
}

const heading = (name: string) => screen.findByRole("heading", { name });
const press = async (name: string) => fireEvent.press(await screen.findByRole("button", { name }));
const fetchMock = jest.fn<Promise<Response>, [Request | string]>();
const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(async () => {
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  fetchMock.mockReset();
  router.dismissTo.mockReset();
  turned.mockReset().mockReturnValue(false);
  turn.mockReset().mockResolvedValue(true);
  sheet.mockReset().mockResolvedValue({ type: "cancel" });
  await clearSession();
  await takeLoginStarted();
  store.delete(AGREED);
  dropAgreements();
  await dropHeldAnswers();
});
afterEach(() => jest.restoreAllMocks());

/** Android's back key, asked of the newest listener first, and the next only while each declines. */
function backKeyOf() {
  const listeners: (() => boolean | null | undefined)[] = [];
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, listener) => {
    listeners.push(listener as () => boolean);
    return {
      remove: () => void listeners.splice(listeners.indexOf(listener as () => boolean), 1),
    };
  });
  return async () => {
    let handled = false;
    await act(async () => {
      handled = [...listeners].reverse().some((listener) => listener() === true);
    });
    return handled;
  };
}

describe("SignInScreen: the reviewers' lock (#560, ADR-081)", () => {
  it("opens the reviewers' screen from the first screen, and comes back to it by the arrow", async () => {
    await renderWithTheme(<SignInScreen />);
    await heading(FIRST);
    await press(LOCK);
    expect(await heading(LOCK)).toBeTruthy();
    // Its own screen, whole: nothing of the first screen is left under it.
    expect(screen.queryByText(FIRST)).toBeNull();
    expect(screen.queryByRole("button", { name: HAVE_ACCOUNT })).toBeNull();
    noProblems();
    await press("Back");
    expect(await heading(FIRST)).toBeTruthy();
    expect(screen.getByRole("button", { name: LOCK })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("opens it from the bank's screen, and comes back to the bank's screen, not past it", async () => {
    remember();
    await renderWithTheme(<SignInScreen />);
    await press(HAVE_ACCOUNT);
    await heading(BANK);
    await press(LOCK);
    expect(await heading(LOCK)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign in with your bank" })).toBeNull();
    await press("Back");
    expect(await heading(BANK)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in with your bank" })).toBeTruthy();
    // And from there the arrow goes on back as it always did.
    await press("Back");
    expect(await heading(FIRST)).toBeTruthy();
  });

  it("comes back to a bank's screen reached through the terms, which are not asked again", async () => {
    // A phone that has not recorded the wordings: the terms come before the bank.
    await renderWithTheme(<SignInScreen />);
    await press(HAVE_ACCOUNT);
    await heading(TERMS);
    await press("Agree and continue");
    await heading(BANK);
    await press(LOCK);
    await heading(LOCK);
    await press("Back");
    // The bank's screen, not the terms again: nothing was given up by looking.
    expect(await heading(BANK)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in with your bank" })).toBeTruthy();
  });

  it("leaves a refusal standing on the bank's screen after a look at the reviewers' screen", async () => {
    await aLogin();
    await renderWithTheme(<SignInScreen error="auth_under_18" />);
    const refusal = "Kumpa is for adults. You are welcome once you are 18.";
    expect(await screen.findByText(refusal)).toBeTruthy();
    await press(LOCK);
    await heading(LOCK);
    expect(screen.queryByText(refusal)).toBeNull();
    await press("Back");
    expect(await screen.findByText(refusal)).toBeTruthy();
  });

  it("steps back from it by Android's back key, to the first screen and to the bank's", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    remember();
    const backKey = backKeyOf();
    await renderWithTheme(<SignInScreen />);
    await heading(FIRST);
    await press(LOCK);
    await heading(LOCK);
    expect(await backKey()).toBe(true);
    expect(await heading(FIRST)).toBeTruthy();
    // On the first screen nothing holds the key: Android leaves the app.
    expect(await backKey()).toBe(false);

    await press(HAVE_ACCOUNT);
    await heading(BANK);
    await press(LOCK);
    await heading(LOCK);
    expect(await backKey()).toBe(true);
    expect(await heading(BANK)).toBeTruthy();
    expect(await backKey()).toBe(true);
    expect(await heading(FIRST)).toBeTruthy();
  });

  it("draws no lock while a code is exchanged: nothing leads away from a sign-in under way", async () => {
    await markLoginStarted(VERIFIER);
    const answer = deferred<Response>();
    fetchMock.mockReturnValue(answer.promise);
    await renderWithTheme(<SignInScreen code={CODE} />);
    expect(await screen.findByText("Signing you in…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: LOCK })).toBeNull();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    await act(async () =>
      answer.resolve(
        new Response(
          JSON.stringify({ error: { code: "auth_code_used", message: "x", requestId: "r" } }),
          { status: 401, headers: { "content-type": "application/json" } },
        ),
      ),
    );
    // The refusal's screen has both again.
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByRole("button", { name: LOCK })).toBeTruthy();
  });

  it("draws no lock where somebody is signed in, on the bank's screen or the first, which a link opens there too", async () => {
    const bank = await openedSignedIn({ error: "auth_cancelled" });
    await heading(BANK);
    expect(screen.queryByRole("button", { name: LOCK })).toBeNull();
    await bank.unmount();
    await openedSignedIn({});
    await heading(FIRST);
    expect(screen.queryByRole("button", { name: LOCK })).toBeNull();
  });

  it("gives way to the bank's screen when a return arrives while it is open", async () => {
    const view = await renderWithTheme(<SignInScreen />);
    await press(LOCK);
    await heading(LOCK);
    await aLogin();
    await view.rerender(underProviders(<SignInScreen error="auth_cancelled" />));
    expect(await heading(BANK)).toBeTruthy();
    expect(screen.getByText("Nothing was saved.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: LOCK })).toBeNull();
  });

  it("asks the build's own API at the press, and turns the phone on its yes", async () => {
    const seen: { path: string; body: unknown }[] = [];
    fetchMock.mockImplementation(async (input) => {
      const request = input instanceof Request ? input : new Request(input);
      seen.push({ path: new URL(request.url).pathname, body: JSON.parse(await request.text()) });
      return new Response(null, { status: 204 });
    });
    await renderWithTheme(<SignInScreen />);
    await press(LOCK);
    await heading(LOCK);
    await act(async () => fireEvent.changeText(screen.getByLabelText("Review password"), PASSWORD));
    await press("Open the test environment");
    await waitFor(() => expect(turn).toHaveBeenCalledTimes(1));
    expect(seen).toEqual([{ path: "/review/unlock", body: { password: PASSWORD } }]);
  });
});

describe("SignInScreen: Android's back key while a code is exchanged (ADR-081 §5)", () => {
  it.each([
    { phone: "a phone of the build's own", review: false, offered: LOCK },
    { phone: "a phone turned to the test environment", review: true, offered: LEAVE },
  ])("leads nowhere on $phone, and the sign-in goes through", async ({ review, offered }) => {
    jest.replaceProperty(Platform, "OS", "android");
    turned.mockReturnValue(review);
    await markLoginStarted(VERIFIER);
    const answer = deferred<Response>();
    fetchMock.mockReturnValue(answer.promise);
    const backKey = backKeyOf();
    await renderWithTheme(<SignInScreen code={CODE} />);
    await screen.findByText("Signing you in…");

    // Held by the screen, twice too: not handed to the system, which would leave it.
    expect(await backKey()).toBe(true);
    expect(await backKey()).toBe(true);
    expect(screen.getByText("Signing you in…")).toBeTruthy();
    expect(screen.queryByText(FIRST)).toBeNull();
    expect(screen.queryByRole("button", { name: offered })).toBeNull();

    await act(async () => answer.resolve(json({ ...SESSION, outcome: "resumed" }, 200)));
    await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
    expect(currentSession()).toEqual(SESSION);
  });

  it.each([
    { phone: "a phone of the build's own", review: false, offered: LOCK },
    { phone: "a phone turned to the test environment", review: true, offered: LEAVE },
  ])(
    "steps back again on $phone once somebody is signed in, though the answers are still being recorded",
    async ({ review, offered }) => {
      jest.replaceProperty(Platform, "OS", "android");
      turned.mockReturnValue(review);
      await markLoginStarted(VERIFIER);
      holdAgreements({ locale: "en" });
      bindAgreements(challengeOf(VERIFIER));
      const recorded = deferred<Response>();
      fetchMock.mockImplementation(async (input) =>
        new URL((input as Request).url).pathname === "/auth/exchange"
          ? json({ ...SESSION, outcome: "created" }, 200)
          : recorded.promise,
      );
      const backKey = backKeyOf();
      await renderWithTheme(<SignInScreen code={CODE} />);
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      expect(currentSession()).toEqual(SESSION);
      expect(screen.getByText("Signing you in…")).toBeTruthy();

      // Nothing of the reviewers' is drawn for somebody signed in, so the key has nothing to hold back.
      expect(await backKey()).toBe(true);
      expect(await heading(FIRST)).toBeTruthy();
      expect(screen.queryByRole("button", { name: offered })).toBeNull();

      await act(async () => recorded.resolve(json({}, 500)));
      await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
    },
  );

  it("steps back again once the sign-in was refused", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    await markLoginStarted(VERIFIER);
    fetchMock.mockResolvedValue(
      json({ error: { code: "auth_code_used", message: "x", requestId: "r" } }, 401),
    );
    const backKey = backKeyOf();
    await renderWithTheme(<SignInScreen code={CODE} />);
    await screen.findByRole("button", { name: "Try again" });
    expect(await backKey()).toBe(true);
    expect(await heading(FIRST)).toBeTruthy();
  });

  // The start the bank was left from is still under the return's screen and listens too: its
  // steps would answer the key unseen.
  it.each([
    ["a code that was refused", { code: CODE }],
    ["a refusal", { error: "auth_cancelled" }],
  ])(
    "leaves the app at once from the first screen the return opened with %s",
    async (_what, link) => {
      jest.replaceProperty(Platform, "OS", "android");
      const exit = jest.spyOn(BackHandler, "exitApp").mockImplementation(() => undefined);
      await markLoginStarted(VERIFIER);
      fetchMock.mockResolvedValue(
        json({ error: { code: "auth_code_used", message: "x", requestId: "r" } }, 401),
      );
      const backKey = backKeyOf();
      const under = jest.fn(() => true);
      BackHandler.addEventListener("hardwareBackPress", under);
      await renderWithTheme(<SignInScreen {...link} />);
      await screen.findByRole("button", { name: "Try again" });
      expect(await backKey()).toBe(true);
      expect(await heading(FIRST)).toBeTruthy();
      expect(exit).not.toHaveBeenCalled();
      expect(await backKey()).toBe(true);
      expect(exit).toHaveBeenCalledTimes(1);
      expect(under).not.toHaveBeenCalled();
    },
  );

  it("leaves the key to the home under it where somebody is signed in", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    const exit = jest.spyOn(BackHandler, "exitApp").mockImplementation(() => undefined);
    const backKey = backKeyOf();
    await openedSignedIn({ error: "auth_cancelled" });
    await heading(BANK);
    expect(await backKey()).toBe(true);
    expect(await heading(FIRST)).toBeTruthy();
    expect(await backKey()).toBe(false);
    expect(exit).not.toHaveBeenCalled();
  });

  it("steps back again once the API has not answered for the code's minute", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    await markLoginStarted(VERIFIER);
    const sent = deferred<void>();
    fetchMock.mockImplementation(() => {
      sent.resolve();
      return new Promise<Response>(() => undefined);
    });
    const backKey = backKeyOf();
    jest.useFakeTimers();
    try {
      await renderWithTheme(<SignInScreen code={CODE} />);
      await act(async () => sent.promise);
      await act(async () => jest.advanceTimersByTime(59_999));
      expect(await backKey()).toBe(true);
      expect(screen.getByText("Signing you in…")).toBeTruthy();
      await act(async () => jest.advanceTimersByTime(1));
      expect(screen.getByText("Couldn’t sign in")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
      expect(await backKey()).toBe(true);
      expect(screen.getByRole("heading", { name: FIRST })).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });
});

// What else can show another of the signed-out screens meanwhile: a gesture of
// the phone's that removes the return's screen, and a link from anywhere.
describe("SignInScreen: the screens shown while a code is exchanged elsewhere (#870, ADR-081 §5)", () => {
  const phones = [
    { phone: "a phone of the build's own", review: false, offered: LOCK },
    { phone: "a phone turned to the test environment", review: true, offered: LEAVE },
  ];
  /** The stack as the bank's return finds it: the start, and the return's screen over it once it came. */
  const stack = (returned?: { code: string; error?: string }) =>
    underProviders(
      <View>
        <SignInScreen />
        {returned && <SignInScreen {...returned} />}
      </View>,
    );

  it.each(phones)(
    "offers nothing of the reviewers' on the first screen or the bank's under it on $phone, until the code is refused",
    async ({ review, offered }) => {
      turned.mockReturnValue(review);
      remember();
      await markLoginStarted(VERIFIER);
      const answer = deferred<Response>();
      fetchMock.mockReturnValue(answer.promise);
      const view = await render(stack());
      expect(await screen.findByRole("button", { name: offered })).toBeTruthy();
      await view.rerender(stack({ code: CODE }));
      await screen.findByText("Signing you in…");
      expect(screen.getByRole("heading", { name: FIRST })).toBeTruthy();
      expect(screen.queryByRole("button", { name: offered })).toBeNull();

      // On to the bank's screen of the one underneath, which has a lock and a card of its own.
      await press(HAVE_ACCOUNT);
      expect(await screen.findByRole("button", { name: "Sign in with your bank" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: offered })).toBeNull();

      await act(async () =>
        answer.resolve(
          json({ error: { code: "auth_code_used", message: "x", requestId: "r" } }, 401),
        ),
      );
      expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
      // Both screens carry it again: nobody is left without the way.
      expect(screen.getAllByRole("button", { name: offered })).toHaveLength(2);
    },
  );

  it.each(phones)(
    "offers nothing of them beside a refusal another link brings meanwhile on $phone, and the sign-in goes through",
    async ({ review, offered }) => {
      turned.mockReturnValue(review);
      await markLoginStarted(VERIFIER);
      const answer = deferred<Response>();
      fetchMock.mockReturnValue(answer.promise);
      const view = await renderWithTheme(<SignInScreen code={CODE} />);
      await screen.findByText("Signing you in…");
      await view.rerender(underProviders(<SignInScreen error="auth_cancelled" />));
      expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: offered })).toBeNull();

      await act(async () => answer.resolve(json({ ...SESSION, outcome: "resumed" }, 200)));
      await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
      expect(currentSession()).toEqual(SESSION);
      expect(screen.queryByRole("button", { name: offered })).toBeNull();
    },
  );
});

describe("SignInScreen on a phone turned to the test environment (#560, ADR-081)", () => {
  beforeEach(() => turned.mockReturnValue(true));

  it("says so on the first screen, above what Kumpa is, and draws no lock", async () => {
    await renderWithTheme(<SignInScreen />);
    await heading(FIRST);
    expect(screen.getByRole("heading", { name: NOTICE })).toBeTruthy();
    expect(screen.getByRole("button", { name: LEAVE })).toBeTruthy();
    expect(screen.queryByRole("button", { name: LOCK })).toBeNull();
    // The card first: a screen reader meets it before the screen's own words.
    const words = screen.queryAllByText(/./).map((node) => node.props.children as unknown);
    expect(words.indexOf(NOTICE)).toBeLessThan(words.indexOf(FIRST));
    expect(words.indexOf(NOTICE)).toBe(0);
    noProblems();
  });

  it("says so on the bank's screen, above why the bank is asked, and draws no lock", async () => {
    remember();
    await renderWithTheme(<SignInScreen />);
    await press(HAVE_ACCOUNT);
    await heading(BANK);
    expect(screen.getByRole("heading", { name: NOTICE })).toBeTruthy();
    expect(screen.getByRole("button", { name: LEAVE })).toBeTruthy();
    expect(screen.queryByRole("button", { name: LOCK })).toBeNull();
    const words = screen.queryAllByText(/./).map((node) => node.props.children as unknown);
    expect(words.slice(0, 2)).toEqual([BANK, NOTICE]);
    expect(words.indexOf(NOTICE)).toBeLessThan(words.indexOf(WHY));
    // The way back and the bank's button are where they were.
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in with your bank" })).toBeTruthy();
    noProblems();
  });

  it("says so beside a refusal too", async () => {
    await aLogin();
    await renderWithTheme(<SignInScreen error="auth_cancelled" />);
    expect(await screen.findByText("Nothing was saved.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: NOTICE })).toBeTruthy();
    expect(screen.queryByRole("button", { name: LOCK })).toBeNull();
  });

  it("says nothing of it on the terms' screen or the questions, which have no lock either", async () => {
    await renderWithTheme(<SignInScreen />);
    await press(HAVE_ACCOUNT);
    await heading(TERMS);
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(screen.queryByRole("button", { name: LOCK })).toBeNull();
  });
});

describe("SignInScreen on a turned phone, where the way back is not offered (#560, ADR-081)", () => {
  beforeEach(() => turned.mockReturnValue(true));

  it("draws no card where somebody is signed in, on the bank's screen or the first: no session is left behind", async () => {
    const bank = await openedSignedIn({ error: "auth_cancelled" });
    await heading(BANK);
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(screen.queryByRole("button", { name: LEAVE })).toBeNull();
    await bank.unmount();
    await openedSignedIn({});
    await heading(FIRST);
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(screen.queryByRole("button", { name: LEAVE })).toBeNull();
  });

  it("draws no card while a code is exchanged, and draws it again beside the refusal", async () => {
    await markLoginStarted(VERIFIER);
    const answer = deferred<Response>();
    fetchMock.mockReturnValue(answer.promise);
    await renderWithTheme(<SignInScreen code={CODE} />);
    expect(await screen.findByText("Signing you in…")).toBeTruthy();
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(screen.queryByRole("button", { name: LEAVE })).toBeNull();
    await act(async () =>
      answer.resolve(
        new Response(
          JSON.stringify({ error: { code: "auth_code_used", message: "x", requestId: "r" } }),
          { status: 401, headers: { "content-type": "application/json" } },
        ),
      ),
    );
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByText(NOTICE)).toBeTruthy();
    expect(screen.getByRole("button", { name: LEAVE })).toBeTruthy();
  });
});

describe("SignInScreen on a phone never turned", () => {
  it("says nothing of a test environment, on the first screen or the bank's", async () => {
    remember();
    await renderWithTheme(<SignInScreen />);
    await heading(FIRST);
    expect(screen.queryByText(NOTICE)).toBeNull();
    await press(HAVE_ACCOUNT);
    await heading(BANK);
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(screen.queryByRole("button", { name: LEAVE })).toBeNull();
  });

  it("draws no lock on the terms' screen or the questions: the first screen and the bank's carry it", async () => {
    await renderWithTheme(<SignInScreen />);
    await press("Get started");
    expect(await screen.findByText("About you 1 of 8")).toBeTruthy();
    expect(screen.queryByRole("button", { name: LOCK })).toBeNull();
  });
});
