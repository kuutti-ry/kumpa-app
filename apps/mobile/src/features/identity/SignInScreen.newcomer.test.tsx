import { CONSENT_VERSIONS } from "@kuutti/i18n";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import * as SecureStore from "expo-secure-store";
import { useEffect } from "react";
import { AppState, BackHandler, Platform, View } from "react-native";
import { clearSession, currentSession, markLoginStarted, saveSession } from "@/lib/session";
import { a11yProblems, type HostNode, pressables } from "@/test/a11y";
import { deferred } from "@/test/deferred";
import { renderWithTheme, underProviders } from "@/test/render";
import { dropAgreements } from "./agreements";
import { dropHeldAnswers, HELD_ANSWERS_FOR_MS, holdAnswers, readHeldAnswers } from "./held-answers";
import { SignInScreen } from "./SignInScreen";
import { useSession } from "./session";

/**
 * The newcomer's way in (#681, ADR-010 §22): what Kumpa is, the four
 * questions held on the phone, the terms, then the bank, whose login saves
 * the answers. The bank's half itself and the terms are SignInScreen.test.tsx's.
 */

const { __router: router, __focus: focus } = jest.requireMock("expo-router") as {
  __router: { push: jest.Mock; replace: jest.Mock; setParams: jest.Mock };
  __focus: () => void;
};
const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};
// Safari's sheet inside the app, where an iPhone opens the bank (browser.ts, ADR-080).
const { openBrowserAsync: sheet } = jest.requireMock("expo-web-browser") as {
  openBrowserAsync: jest.Mock;
};
const HELD = "kuutti.heldAnswers";
const AGREED = "kuutti.preference.agreedVersions";
const TERMS = String(CONSENT_VERSIONS.terms);
const PRIVACY = String(CONSENT_VERSIONS.privacy);
const SPECIAL = String(CONSENT_VERSIONS.special_category);

const CODE = "c".repeat(43);
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const tokens = {
  sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
  accessToken: token("access"),
  accessExpiresAt: "2030-01-01T00:15:00.000Z",
  refreshToken: `${token("family")}.${token("refresh")}`,
  refreshExpiresAt: "2030-04-01T00:00:00.000Z",
  outcome: "created",
};
const KALLIO = {
  town: { fi: "Helsinki", sv: "Helsingfors" },
  area: { fi: "Kallio", sv: "Berghäll" },
  showArea: false,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const fetchMock = jest.fn<Promise<Response>, [Request | string]>();

/** Every text on the screen, in order. */
const drawn = () => screen.queryAllByText(/./).map((node) => node.props.children as unknown);
const held = (): Record<string, unknown> | null => {
  const raw = store.get(HELD);
  return raw === undefined ? null : (JSON.parse(raw) as Record<string, unknown>);
};
const noProblems = () =>
  expect(pressables(screen.toJSON() as HostNode).flatMap((node) => a11yProblems(node))).toEqual([]);
const press = async (name: string | RegExp) =>
  fireEvent.press(await screen.findByRole("button", { name }));
/** An answer that is a whole-width row (#581) by its word, chosen or not. */
const row = (name: string) =>
  screen.getByRole(/^(radio|checkbox)$/, { name: new RegExp(`^(✓ )?${name}$`) });
const checked = (name: string) => row(name).props.accessibilityState?.checked;
const onwardDisabled = () =>
  screen.getByRole("button", { name: "Continue" }).props.accessibilityState?.disabled;

type Call = { line: string; body?: unknown; auth?: string };

/**
 * The API of a whole first sign-in: the exchange as `exchange` answers, then
 * an account that has nothing yet, which the saves fill. Each call is kept in
 * order, beside the moment the screen goes home.
 */
function serve(options: { exchange?: () => Response | Promise<Response>; name?: string } = {}) {
  const calls: Call[] = [];
  const order: string[] = [];
  const account = {
    name: options.name ?? null,
    gender: null as string | null,
    seeks: null as string[] | null,
    consents: [] as string[],
    home: null as typeof KALLIO | null,
  };
  const status = () => {
    const missing = [
      ...(account.name ? [] : ["name"]),
      ...(account.gender ? [] : ["gender"]),
      ...(account.seeks ? [] : ["seeks"]),
      ...(account.home ? [] : ["home"]),
      ...(account.consents.includes("terms") ? [] : ["terms"]),
      ...(account.consents.includes("privacy") ? [] : ["privacy"]),
      "age_window",
      "intent",
      "photos",
    ];
    return {
      state: "registered",
      age: 30,
      gender: account.gender,
      home: account.home,
      preferences: { seeks: account.seeks, ageWindow: null },
      consents: {
        terms: account.consents.includes("terms") ? TERMS : null,
        privacy: account.consents.includes("privacy") ? PRIVACY : null,
        specialCategory: account.consents.includes("special_category") ? SPECIAL : null,
      },
      currentVersions: { terms: TERMS, privacy: PRIVACY, special_category: SPECIAL },
      nextChange: { gender: null },
      missing,
      complete: false,
    };
  };
  const profile = (displayName: string | null, fields: unknown = {}) => ({
    profile:
      displayName === null
        ? null
        : {
            displayName,
            bio: null,
            bioPreset: null,
            fields,
            prompts: [],
            specialCategoryConsent: null,
            updatedAt: "2026-11-19T10:00:00.000Z",
          },
    completeness: { complete: false, missing: [] },
    home: account.home,
  });
  fetchMock.mockImplementation(async (input) => {
    const request = input as Request;
    const path = new URL(request.url).pathname;
    const text = request.method === "GET" ? "" : await request.text();
    const body = text ? (JSON.parse(text) as Record<string, unknown>) : undefined;
    const line =
      path === "/consents" ? `POST /consents ${String(body?.kind)}` : `${request.method} ${path}`;
    calls.push({ line, body, auth: request.headers.get("authorization") ?? undefined });
    order.push(line);
    if (path === "/auth/exchange") return (options.exchange ?? (() => json(tokens)))();
    if (path === "/onboarding") return json(status());
    if (path === "/profile" && request.method === "GET") return json(profile(account.name));
    if (path === "/profile") {
      account.name = String(body?.displayName);
      return json(profile(account.name, body?.fields));
    }
    if (path === "/account/gender") {
      account.gender = String(body?.gender);
      return new Response(null, { status: 204 });
    }
    if (path === "/consents") {
      account.consents.push(String(body?.kind));
      return json({ consents: [], currentVersions: status().currentVersions });
    }
    if (path === "/preferences") {
      account.seeks = body?.seeks as string[];
      return json({ seeks: account.seeks, ageWindow: null });
    }
    if (path === "/account/home") {
      account.home = KALLIO;
      return json(KALLIO);
    }
    return json({ error: { code: "not_found", message: "no", requestId: "r" } }, 404);
  });
  router.replace.mockImplementation((to: string) => order.push(`replace ${to}`));
  return { calls, order, account };
}

/** The four questions answered as a woman who seeks men and lives in Kallio. */
async function walkTheQuestions() {
  await press(/^(Get started|Continue where you left off)$/);
  fireEvent.changeText(await screen.findByLabelText("Name on your card"), "Aino");
  await press("Continue");
  await waitFor(() => expect(screen.getByText("How do you describe yourself?")).toBeTruthy());
  await fireEvent.press(row("Woman"));
  await press("Continue");
  await waitFor(() => expect(screen.getByText("Who are you looking for?")).toBeTruthy());
  await fireEvent.press(row("Men"));
  await fireEvent.press(
    screen.getByLabelText("I agree to Kuutti ry processing these sensitive answers"),
  );
  await press("Continue");
  fireEvent.changeText(await screen.findByLabelText("Postal code"), "00530");
  await press("0 0 5 3 0, Kallio");
  await screen.findByRole("heading", { name: "Accept terms of use" });
}

/** From the terms to the bank's browser, on an iPhone Safari's sheet inside the app: the attempt this phone started; its challenge. */
async function toTheBrowser(): Promise<string> {
  const before = sheet.mock.calls.length;
  await press("Agree and continue");
  await press("Sign in with your bank");
  await waitFor(() => expect(sheet).toHaveBeenCalledTimes(before + 1));
  return String(sheet.mock.calls.at(-1)?.[0]).split("&code_challenge=")[1] ?? "";
}

/** The answers the walk holds, as the store keeps them: the consent is never there. */
const WALKED = {
  name: "Aino",
  gender: "woman" as const,
  seeks: ["man"] as const,
  postalCode: "00530",
};
/** The consent the walk gives, held in memory for this run. */
const CONSENTED = { version: SPECIAL, locale: "en" } as const;
/** All four answered in this run, the consent with them, as the walk leaves them. */
const answeredInThisRun = (more: Partial<Parameters<typeof holdAnswers>[0]> = {}) =>
  holdAnswers({ ...WALKED, seeks: ["man"], specialCategory: CONSENTED, ...more });

/** The app's own changes of state, as the screens listen to them. */
function appStates() {
  const listeners: ((state: string) => void)[] = [];
  jest.spyOn(AppState, "addEventListener").mockImplementation((event, listener) => {
    const one = listener as (state: string) => void;
    if (event === "change") listeners.push(one);
    return { remove: () => void listeners.splice(listeners.indexOf(one), 1) } as never;
  });
  return async (state: string) => {
    await act(async () => {
      for (const listener of [...listeners]) listener(state);
    });
  };
}

/**
 * An iPhone's one queue for native calls, held as another module holds it
 * while it waits for iOS: every call to the keychain waits its turn, in order,
 * until the test lets the queue go. The keychain itself answers all the while.
 */
function holdTheQueue() {
  const turn = deferred<void>();
  const calls = [SecureStore.getItemAsync, SecureStore.setItemAsync, SecureStore.deleteItemAsync];
  for (const call of calls as unknown as jest.Mock[]) {
    const plain = call.getMockImplementation() as (...args: unknown[]) => Promise<unknown>;
    call.mockImplementation(async (...args: unknown[]) => {
      await turn.promise;
      return plain(...args);
    });
    putBack.push(() => call.mockImplementation(plain));
  }
  return async () => {
    await act(async () => turn.resolve());
  };
}
const putBack: (() => void)[] = [];

/** The saves after the exchange, in order, each with what it carried, bound to the new account. */
const SAVED = [
  "GET /onboarding",
  "GET /profile",
  "PUT /profile",
  "PUT /account/gender",
  "POST /consents special_category",
  "PUT /preferences",
  "PUT /account/home",
];

beforeEach(async () => {
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  fetchMock.mockReset();
  router.replace.mockReset();
  router.setParams.mockReset();
  await clearSession();
  store.delete(AGREED);
  await dropHeldAnswers();
  dropAgreements();
  sheet.mockReset().mockResolvedValue({ type: "cancel" });
});
afterEach(() => {
  for (const undo of putBack.splice(0)) undo();
  jest.restoreAllMocks();
});

// After Log out the first screen drew nothing until the keychain had been asked
// for held answers, and on an iPhone that call waits behind every other native
// one: seconds, while iOS starts its notification service (#867).
describe("SignInScreen: the first screen while the phone's native calls wait", () => {
  it("is there at once, with its languages and its buttons, and stays as it is", async () => {
    const release = holdTheQueue();
    await renderWithTheme(<SignInScreen />);
    expect(screen.getByRole("heading", { name: "A more confident start to dating" })).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    for (const language of ["English", "Suomi", "Svenska"]) expect(row(language)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Get started" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "I already have an account" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start over" })).toBeNull();
    noProblems();
    const before = drawn();
    await release();
    expect(drawn()).toEqual(before);
  });

  it("offers to go on from held answers at once, never a new start first", async () => {
    store.set(HELD, JSON.stringify({ name: "Aino", gender: "woman", at: Date.now() }));
    holdTheQueue();
    await renderWithTheme(<SignInScreen />);
    expect(screen.getByRole("button", { name: "Start over" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Get started" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Continue where you left off" }));
    expect(screen.getByText("Step 3 of 4")).toBeTruthy();
  });

  it("shows nothing of answers started over from, though their removal still waits", async () => {
    store.set(HELD, JSON.stringify({ ...WALKED, at: Date.now() }));
    const view = await renderWithTheme(<SignInScreen />);
    const release = holdTheQueue();
    await fireEvent.press(screen.getByRole("button", { name: "Start over" }));
    await view.unmount();
    // The keychain still has them; the next screen, for the next person, does not.
    expect(held()).toMatchObject(WALKED);
    await renderWithTheme(<SignInScreen />);
    expect(screen.getByRole("button", { name: "Get started" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start over" })).toBeNull();
    await release();
    expect(held()).toBeNull();
  });

  it("stays at the first question when the last answer comes after the answers were started over", async () => {
    await answeredInThisRun({ postalCode: undefined });
    const release = holdTheQueue();
    await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    fireEvent.changeText(await screen.findByLabelText("Postal code"), "00530");
    await press("0 0 5 3 0, Kallio");
    for (let step = 4; step > 0; step--) await press("Back");
    await press("Start over");
    await release();
    expect(held()).toBeNull();
    expect(screen.getByText("Step 1 of 4")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Accept terms of use" })).toBeNull();
  });

  it("keeps nothing of an answer that still waited when the answers were started over", async () => {
    store.set(HELD, JSON.stringify({ name: "Aino", gender: "woman", at: Date.now() }));
    const release = holdTheQueue();
    await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await fireEvent.press(row("Men"));
    await fireEvent.press(
      screen.getByLabelText("I agree to Kuutti ry processing these sensitive answers"),
    );
    await press("Continue");
    // Its turn has not come, and the way back is open all the while.
    for (const step of ["Step 3 of 4", "Step 2 of 4", "Step 1 of 4"]) {
      expect(screen.getByText(step)).toBeTruthy();
      await press("Back");
    }
    await press("Start over");
    await release();
    expect(held()).toBeNull();
    expect(screen.getByText("Step 1 of 4")).toBeTruthy();
    expect(screen.getByLabelText("Name on your card").props.value).toBe("");
    await press("Back");
    expect(screen.getByRole("button", { name: "Get started" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start over" })).toBeNull();
  });
});

describe("SignInScreen: the questions before the bank (#681, ADR-010 §22)", () => {
  it("The first screen says what Kumpa is before anything is asked", async () => {
    await renderWithTheme(<SignInScreen />);
    expect(
      await screen.findByRole("heading", { name: "A more confident start to dating" }),
    ).toBeTruthy();
    expect(drawn()).toEqual([
      "✓ English",
      "Suomi",
      "Svenska",
      "A more confident start to dating",
      "Everyone on Kumpa has verified their identity.",
      "Verify your identity with a Finnish bank ID.",
      "Free dating for adults in Finland. Run by a registered association.",
      "Your answers stay on this phone until you create an account.",
      "Get started",
      "I already have an account",
    ]);
    // No legal text, no link, nothing asked and nothing sent.
    expect(screen.queryByRole("link")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(checked("English")).toBe(true);
    expect(checked("Suomi")).toBe(false);
    expect(checked("Svenska")).toBe(false);
    expect(screen.getByRole("button", { name: "For app reviewers" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Get started" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "I already have an account" })).toBeTruthy();
    noProblems();
  });

  it.each([
    ["fi-FI", "Varmempi alku deittailuun", "Aloita", "Minulla on jo tili"],
    ["sv-FI", "Dejting som börjar med tillit", "Kom igång", "Jag har redan ett konto"],
  ])("says what Kumpa is on a %s phone in its language", async (languageTag, ...words) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
    try {
      await renderWithTheme(<SignInScreen />);
      expect(await screen.findByRole("heading", { name: words[0] })).toBeTruthy();
      expect(checked(languageTag === "fi-FI" ? "Suomi" : "Svenska")).toBe(true);
      expect(drawn().slice(-2)).toEqual(words.slice(1));
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });

  it("The questions before the bank are held on the phone and sent nowhere", async () => {
    const before = Date.now();
    await renderWithTheme(<SignInScreen />);
    await press("Get started");
    expect(await screen.findByText("Step 1 of 4")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "What should we call you?" })).toBeTruthy();
    // Nothing moves on without an answer.
    expect(onwardDisabled()).toBe(true);
    noProblems();
    fireEvent.changeText(screen.getByLabelText("Name on your card"), "  Aino ");
    await press("Continue");
    await screen.findByText("Step 2 of 4");
    expect(held()).toMatchObject({ name: "Aino" });
    expect(onwardDisabled()).toBe(true);
    await fireEvent.press(row("Woman"));
    await press("Continue");
    await screen.findByText("Step 3 of 4");
    expect(held()).toMatchObject({ name: "Aino", gender: "woman" });
    // The consent for sensitive answers is on the screen that asks for them (ADR-019 §4).
    expect(screen.getByText("Sensitive answers")).toBeTruthy();
    await fireEvent.press(row("Men"));
    expect(onwardDisabled()).toBe(true);
    await fireEvent.press(
      screen.getByLabelText("I agree to Kuutti ry processing these sensitive answers"),
    );
    expect(onwardDisabled()).toBe(false);
    noProblems();
    await press("Continue");
    await screen.findByText("Step 4 of 4");
    expect(screen.getByRole("heading", { name: "Where do you live?" })).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText("Postal code"), "00530");
    noProblems();
    await press("0 0 5 3 0, Kallio");
    // The terms next, saying why the bank is asked.
    expect(await screen.findByRole("heading", { name: "Accept terms of use" })).toBeTruthy();
    expect(
      screen.getByText(
        "To save your answers, accept the terms and verify your identity with your bank. This creates your account.",
      ),
    ).toBeTruthy();
    // Held in this phone's keychain only, with the time of the last answer, and sent nowhere;
    // the consent in memory for this run alone.
    expect(held()).toEqual({ ...WALKED, at: expect.any(Number) });
    expect(Number(held()?.at)).toBeGreaterThanOrEqual(before);
    expect((await readHeldAnswers())?.specialCategory).toEqual(CONSENTED);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(currentSession()).toBeNull();
  });

  it("asks for a word after a non-binary gender, and holds it with the gender", async () => {
    await renderWithTheme(<SignInScreen />);
    await press("Get started");
    fireEvent.changeText(await screen.findByLabelText("Name on your card"), "Sam");
    await press("Continue");
    await waitFor(() => expect(row("Non-binary")).toBeTruthy());
    await fireEvent.press(row("Non-binary"));
    await press("Continue");
    expect(
      await screen.findByText("Would you like to describe your gender in more detail?"),
    ).toBeTruthy();
    // It shares the gender's number: four questions, however many screens.
    expect(screen.getByText("Step 2 of 4")).toBeTruthy();
    await fireEvent.press(row("Genderqueer"));
    await press("Continue");
    await screen.findByText("Step 3 of 4");
    expect(held()).toMatchObject({ gender: "non_binary", identityLabel: "genderqueer" });
    // Back from whom one seeks is the word's screen, with the word chosen.
    await press("Back");
    expect(
      await screen.findByText("Would you like to describe your gender in more detail?"),
    ).toBeTruthy();
    expect(checked("Genderqueer")).toBe(true);
    // Skipped, the word goes; and a gender that is not non-binary takes it away too.
    await press("Skip");
    await screen.findByText("Step 3 of 4");
    expect(held()).not.toHaveProperty("identityLabel");
  });

  it("takes the word away when the gender changes from non-binary", async () => {
    await renderWithTheme(<SignInScreen />);
    await press("Get started");
    fireEvent.changeText(await screen.findByLabelText("Name on your card"), "Sam");
    await press("Continue");
    await waitFor(() => expect(row("Non-binary")).toBeTruthy());
    await fireEvent.press(row("Non-binary"));
    await press("Continue");
    await fireEvent.press(await waitFor(() => row("Agender")));
    await press("Continue");
    await screen.findByText("Step 3 of 4");
    await press("Back");
    await press("Back");
    await waitFor(() => expect(checked("Non-binary")).toBe(true));
    await fireEvent.press(row("Man"));
    await press("Continue");
    await screen.findByText("Step 3 of 4");
    expect(held()).toMatchObject({ gender: "man" });
    expect(held()).not.toHaveProperty("identityLabel");
    // Back from whom one seeks is the gender now: no word is offered a man.
    await press("Back");
    expect(await screen.findByText("How do you describe yourself?")).toBeTruthy();
  });

  it("steps back through the questions to the first screen, and from the terms and the bank to the last question", async () => {
    await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await press("Agree and continue");
    expect(await screen.findByRole("heading", { name: "Identification" })).toBeTruthy();
    await press("Back");
    expect(await screen.findByRole("heading", { name: "Accept terms of use" })).toBeTruthy();
    await press("Back");
    expect(await screen.findByText("Where do you live?")).toBeTruthy();
    expect(screen.getByText("Step 4 of 4")).toBeTruthy();
    await press("Back");
    await screen.findByText("Step 3 of 4");
    expect(checked("Men")).toBe(true);
    await press("Back");
    await screen.findByText("Step 2 of 4");
    expect(checked("Woman")).toBe(true);
    await press("Back");
    await screen.findByText("Step 1 of 4");
    expect(screen.getByLabelText("Name on your card").props.value).toBe("Aino");
    await press("Back");
    // The first screen, now offering to go on where they were.
    expect(await screen.findByRole("button", { name: "Continue where you left off" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start over" })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("steps back by Android's back key as by the arrow, and leaves the app from the first screen", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    // Android asks the newest listener first, and the next only while each declines.
    const listeners: (() => boolean | null | undefined)[] = [];
    jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, listener) => {
      listeners.push(listener as () => boolean);
      return {
        remove: () => void listeners.splice(listeners.indexOf(listener as () => boolean), 1),
      };
    });
    const backKey = async () => {
      let handled = false;
      await act(async () => {
        handled = [...listeners].reverse().some((listener) => listener() === true);
      });
      return handled;
    };
    await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await press("Agree and continue");
    await screen.findByRole("heading", { name: "Identification" });
    expect(await backKey()).toBe(true);
    expect(await screen.findByRole("heading", { name: "Accept terms of use" })).toBeTruthy();
    expect(await backKey()).toBe(true);
    expect(await screen.findByText("Step 4 of 4")).toBeTruthy();
    for (const step of [3, 2, 1]) {
      expect(await backKey()).toBe(true);
      expect(await screen.findByText(`Step ${step} of 4`)).toBeTruthy();
    }
    expect(await backKey()).toBe(true);
    expect(await screen.findByRole("button", { name: "Continue where you left off" })).toBeTruthy();
    // Nothing of the screen holds the key on the first screen: Android leaves the app.
    expect(await backKey()).toBe(false);
  });

  it("listens for no back key on a phone without one", async () => {
    const listen = jest.spyOn(BackHandler, "addEventListener");
    await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await press("Agree and continue");
    await screen.findByRole("heading", { name: "Identification" });
    await press("Back");
    await press("Back");
    await screen.findByText("Step 4 of 4");
    expect(listen).not.toHaveBeenCalled();
  });

  it("goes on where the answers stop, and to the terms when all four are held", async () => {
    store.set(HELD, JSON.stringify({ name: "Aino", gender: "woman", at: Date.now() }));
    const view = await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    expect(await screen.findByText("Step 3 of 4")).toBeTruthy();
    expect(screen.getByText("Who are you looking for?")).toBeTruthy();
    await view.unmount();

    await answeredInThisRun();
    await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    expect(await screen.findByRole("heading", { name: "Accept terms of use" })).toBeTruthy();
  });

  it("asks the consent again once the app was closed, with whom one seeks still chosen", async () => {
    store.set(HELD, JSON.stringify({ ...WALKED, at: Date.now() }));
    await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    expect(await screen.findByText("Step 3 of 4")).toBeTruthy();
    expect(checked("Men")).toBe(true);
    expect(
      screen.getByLabelText("I agree to Kuutti ry processing these sensitive answers").props
        .accessibilityState?.checked,
    ).toBe(false);
    expect(onwardDisabled()).toBe(true);
  });

  it("The consent for sensitive answers is asked of whoever is at the phone", async () => {
    // Given to the screen: the app leaves it before Continue, and the switch is off on the way back.
    const appState = appStates();
    await renderWithTheme(<SignInScreen />);
    await press("Get started");
    fireEvent.changeText(await screen.findByLabelText("Name on your card"), "Aino");
    await press("Continue");
    await waitFor(() => expect(row("Woman")).toBeTruthy());
    await fireEvent.press(row("Woman"));
    await press("Continue");
    await waitFor(() => expect(row("Men")).toBeTruthy());
    await fireEvent.press(row("Men"));
    const consent = () =>
      screen.getByLabelText("I agree to Kuutti ry processing these sensitive answers");
    await fireEvent.press(consent());
    expect(onwardDisabled()).toBe(false);
    await appState("inactive");
    expect(consent().props.accessibilityState?.checked).toBe(true);
    await appState("background");
    await appState("active");
    expect(consent().props.accessibilityState?.checked).toBe(false);
    expect(onwardDisabled()).toBe(true);
  });

  it("drops the consent held when the app leaves the terms, and saves whom one seeks once it is given again", async () => {
    const { order } = serve();
    const appState = appStates();
    const view = await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await appState("background");
    await appState("active");
    expect(await readHeldAnswers()).toEqual({ ...WALKED, at: expect.any(Number) });
    // Back on the question it was asked with, off, and nothing goes on without it.
    await press("Back");
    await press("Back");
    await screen.findByText("Step 3 of 4");
    const consent = () =>
      screen.getByLabelText("I agree to Kuutti ry processing these sensitive answers");
    expect(consent().props.accessibilityState?.checked).toBe(false);
    expect(onwardDisabled()).toBe(true);
    // Given again by whoever is at the phone now, it goes with the bank attempt.
    await fireEvent.press(consent());
    await press("Continue");
    fireEvent.changeText(await screen.findByLabelText("Postal code"), "00530");
    await press("0 0 5 3 0, Kallio");
    await toTheBrowser();
    await view.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(order.slice(-SAVED.length - 1, -1)).toEqual(SAVED);
  });

  it("withdraws the consent held when the switch is turned off", async () => {
    await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await press("Back");
    await press("Back");
    await screen.findByText("Step 3 of 4");
    const consent = () =>
      screen.getByLabelText("I agree to Kuutti ry processing these sensitive answers");
    expect(consent().props.accessibilityState?.checked).toBe(true);
    const early = { ...held(), at: Date.now() - 60_000 };
    store.set(HELD, JSON.stringify(early));
    await fireEvent.press(consent());
    await waitFor(async () =>
      expect(await readHeldAnswers()).toEqual({ ...WALKED, at: expect.any(Number) }),
    );
    expect(onwardDisabled()).toBe(true);
    // Whom one seeks stays held, no longer than it was; the next walk asks the consent with it.
    expect(held()).toEqual(early);
    // Off for good: the step opened anew from the first screen shows it off too.
    for (let back = 0; back < 3; back++) await press("Back");
    await press("Continue where you left off");
    await screen.findByText("Step 3 of 4");
    expect(consent().props.accessibilityState?.checked).toBe(false);
  });

  // The bank's return opens a screen of its own (`/auth`) over the first one,
  // which stays mounted; the consent is one for both.
  describe("the consent on the bank's return screen and the one under it", () => {
    type Refusal = { error?: string; code?: string };
    const SEEKS = "Who are you looking for?";
    const both = (refusal: Refusal | null) => (
      <>
        <View testID="under">
          <SignInScreen />
        </View>
        {refusal && (
          <View testID="return">
            <SignInScreen {...refusal} />
          </View>
        )}
      </>
    );
    const on = (id: "under" | "return") => {
      const of = within(screen.getByTestId(id));
      const consent = () =>
        of.getByLabelText("I agree to Kuutti ry processing these sensitive answers");
      return {
        /** From the bank's screen back to whom one seeks, past the terms and the postal code. */
        toSeeks: async () => {
          await of.findByRole("heading", { name: "Identification" });
          for (const shown of ["Accept terms of use", "Where do you live?", SEEKS]) {
            fireEvent.press(of.getByRole("button", { name: "Back" }));
            await of.findByText(shown);
          }
        },
        consent,
        agreed: () => consent().props.accessibilityState?.checked,
        onwardDisabled: () =>
          of.getByRole("button", { name: "Continue" }).props.accessibilityState?.disabled,
      };
    };

    /** All four answered, then the bank, which came back with `refusal` and no session. */
    async function backFromTheBank(refusal: Refusal) {
      const view = await renderWithTheme(both(null));
      await walkTheQuestions();
      await toTheBrowser();
      await view.rerender(underProviders(both(refusal)));
      await within(screen.getByTestId("return")).findByText("Couldn’t sign in");
      return view;
    }

    it.each<[string, Refusal]>([
      ["a refusal", { error: "auth_cancelled" }],
      ["a code whose exchange failed", { code: CODE }],
    ])("is off on both once the app was left, after %s", async (_what, refusal) => {
      serve({ exchange: () => json({ error: { code: "x", message: "x", requestId: "r" } }, 500) });
      const appState = appStates();
      await backFromTheBank(refusal);
      // The keychain can keep the screens waiting for seconds (#867): off before it answers.
      holdTheQueue();
      await appState("background");
      await appState("active");
      for (const id of ["return", "under"] as const) {
        await on(id).toSeeks();
        expect(on(id).agreed()).toBe(false);
        expect(on(id).onwardDisabled()).toBe(true);
      }
    });

    it("stays on for the person who comes back from the bank and never left the app", async () => {
      serve();
      const appState = appStates();
      await backFromTheBank({ error: "auth_cancelled" });
      // The notifications pulled down over it, and away again.
      await appState("inactive");
      await appState("active");
      await on("return").toSeeks();
      expect(on("return").agreed()).toBe(true);
      expect(on("return").onwardDisabled()).toBe(false);
    });

    describe("started over from on the return screen, with one new answer", () => {
      /** The next person: starts over on the return screen, gives a name, and goes back to the screen under it. */
      async function startOver(view: Awaited<ReturnType<typeof renderWithTheme>>) {
        const of = within(screen.getByTestId("return"));
        await on("return").toSeeks();
        for (const shown of ["How do you describe yourself?", "What should we call you?"]) {
          await fireEvent.press(of.getByRole("button", { name: "Back" }));
          await of.findByText(shown);
        }
        await fireEvent.press(of.getByRole("button", { name: "Back" }));
        await fireEvent.press(await of.findByRole("button", { name: "Start over" }));
        await fireEvent.changeText(await of.findByLabelText("Name on your card"), "Eino");
        await fireEvent.press(of.getByRole("button", { name: "Continue" }));
        await of.findByText("How do you describe yourself?");
        await view.rerender(underProviders(both(null)));
        await act(async () => focus());
      }

      it("shows nothing of the last person's on the bank's screen under it", async () => {
        serve();
        const view = await backFromTheBank({ error: "auth_cancelled" });
        await startOver(view);
        await on("under").toSeeks();
        expect(checked("Men")).toBe(false);
        expect(on("under").agreed()).toBe(false);
        await press("Back");
        await screen.findByText("How do you describe yourself?");
        expect(checked("Woman")).toBe(false);
        await press("Back");
        expect((await screen.findByLabelText("Name on your card")).props.value).toBe("Eino");
      });

      it("leaves the last person's question under it for the first screen, which goes on from the new answer", async () => {
        serve();
        const view = await renderWithTheme(both(null));
        await walkTheQuestions();
        await toTheBrowser();
        await on("under").toSeeks();
        await view.rerender(underProviders(both({ error: "auth_cancelled" })));
        await within(screen.getByTestId("return")).findByText("Couldn’t sign in");
        await startOver(view);
        await press("Continue where you left off");
        expect(await screen.findByText("Step 2 of 4")).toBeTruthy();
        expect(checked("Woman")).toBe(false);
      });
    });

    it("is off on the screen under it once turned off on the return screen", async () => {
      serve();
      const view = await backFromTheBank({ error: "auth_cancelled" });
      await on("return").toSeeks();
      // Then straight back to the screen under it, before the keychain has answered either.
      holdTheQueue();
      await fireEvent.press(on("return").consent());
      await view.rerender(underProviders(both(null)));
      await act(async () => focus());
      await on("under").toSeeks();
      expect(on("under").agreed()).toBe(false);
      expect(on("under").onwardDisabled()).toBe(true);
    });
  });

  // The person who answered closed the bank's page, and the phone passes on.
  describe("one person's answers and the next person on the phone", () => {
    const SWITCH = "I agree to Kuutti ry processing these sensitive answers";
    const agreed = () => screen.getByLabelText(SWITCH).props.accessibilityState?.checked;
    /** From the bank's screen back through the terms and the questions to the first screen. */
    const toTheFirstScreen = async () => {
      for (const shown of [
        "Accept terms of use",
        "Where do you live?",
        "Who are you looking for?",
        "How do you describe yourself?",
        "What should we call you?",
      ]) {
        await press("Back");
        await screen.findByText(shown);
      }
      await press("Back");
      await screen.findByRole("button", { name: "I already have an account" });
    };
    const toSeeks = async () => {
      for (const shown of [
        "Accept terms of use",
        "Where do you live?",
        "Who are you looking for?",
      ]) {
        await press("Back");
        await screen.findByText(shown);
      }
    };

    it("Somebody who signs in to an account is given none of the answers held before", async () => {
      const { order } = serve();
      const first = await renderWithTheme(<SignInScreen />);
      await walkTheQuestions();
      await toTheBrowser();
      // The next person, who has an account, or believes so.
      await toTheFirstScreen();
      await press("I already have an account");
      await press("Sign in with your bank");
      await toTheBrowser();
      await first.unmount();
      const view = await renderWithTheme(<SignInScreen error="auth_cancelled" />);
      await press("Try again");
      await screen.findByRole("heading", { name: "Accept terms of use" });
      // Nobody's answers are about to be saved, and the terms do not say so.
      expect(screen.queryByText(/^To save your answers/)).toBeNull();
      await toTheBrowser();
      await view.rerender(underProviders(<SignInScreen code={CODE} />));
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
      expect(order).toEqual([
        "POST /auth/exchange",
        "POST /consents terms",
        "POST /consents privacy",
        "replace /",
      ]);
      expect(store.has(HELD)).toBe(false);
    });

    it("gives them none either when the app was closed in between, on a phone that knows the terms", async () => {
      store.set(AGREED, JSON.stringify({ terms: TERMS, privacy: PRIVACY }));
      store.set(HELD, JSON.stringify({ ...WALKED, at: Date.now(), attempt: "a".repeat(43) }));
      const { order } = serve();
      const first = await renderWithTheme(<SignInScreen />);
      await press("I already have an account");
      await press("Sign in with your bank");
      await waitFor(() => expect(sheet).toHaveBeenCalledTimes(1));
      await first.unmount();
      const view = await renderWithTheme(<SignInScreen error="auth_cancelled" />);
      await press("Try again");
      await waitFor(() => expect(sheet).toHaveBeenCalledTimes(2));
      await view.rerender(underProviders(<SignInScreen code={CODE} />));
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
      expect(order).toEqual(["POST /auth/exchange", "replace /"]);
    });

    it("still offers to go on from them, with the consent asked again", async () => {
      store.set(AGREED, JSON.stringify({ terms: TERMS, privacy: PRIVACY }));
      await answeredInThisRun();
      await renderWithTheme(<SignInScreen />);
      await press("I already have an account");
      await press("Sign in with your bank");
      await waitFor(() => expect(sheet).toHaveBeenCalledTimes(1));
      await press("Back");
      await press("Continue where you left off");
      expect(await screen.findByText("Step 3 of 4")).toBeTruthy();
      expect(checked("Men")).toBe(true);
      expect(agreed()).toBe(false);
      expect(onwardDisabled()).toBe(true);
    });

    it("asks the consent again once the app was left after a bank page closed with no answer", async () => {
      serve();
      const appState = appStates();
      await renderWithTheme(<SignInScreen />);
      await walkTheQuestions();
      await toTheBrowser();
      await appState("background");
      await appState("active");
      await toSeeks();
      expect(checked("Men")).toBe(true);
      expect(agreed()).toBe(false);
      expect(onwardDisabled()).toBe(true);
    });

    it("withdraws the consent an attempt still carries when the switch is turned on and off again", async () => {
      const { order } = serve();
      const appState = appStates();
      const view = await renderWithTheme(<SignInScreen />);
      await walkTheQuestions();
      await toTheBrowser();
      await appState("background");
      await appState("active");
      await toSeeks();
      await fireEvent.press(screen.getByLabelText(SWITCH));
      await fireEvent.press(screen.getByLabelText(SWITCH));
      expect(agreed()).toBe(false);
      // The page was still open in the phone's browser, and its code comes after all.
      await view.rerender(underProviders(<SignInScreen code={CODE} />));
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
      expect(order).not.toContain("POST /consents special_category");
      expect(order).not.toContain("PUT /preferences");
      expect(order).toContain("PUT /account/home");
    });

    it("leaves the consent an attempt carries to it when the switch is only turned on", async () => {
      const { order } = serve();
      const appState = appStates();
      const view = await renderWithTheme(<SignInScreen />);
      await walkTheQuestions();
      await toTheBrowser();
      await appState("background");
      await appState("active");
      await toSeeks();
      await fireEvent.press(screen.getByLabelText(SWITCH));
      expect(agreed()).toBe(true);
      await view.rerender(underProviders(<SignInScreen code={CODE} />));
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
      expect(order.slice(-SAVED.length - 1, -1)).toEqual(SAVED);
    });

    it("saves the consent of the person who went to the bank's own app and came back", async () => {
      const { order } = serve();
      const appState = appStates();
      const view = await renderWithTheme(<SignInScreen />);
      await walkTheQuestions();
      await toTheBrowser();
      await appState("background");
      await appState("active");
      await view.rerender(underProviders(<SignInScreen code={CODE} />));
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
      expect(order.slice(-SAVED.length - 1, -1)).toEqual(SAVED);
    });

    it.each<[string, { error?: string; code?: string }]>([
      ["cancelled there", { error: "auth_cancelled" }],
      ["whose code was refused", { code: CODE }],
    ])("shows it still given to that person, %s", async (_what, refusal) => {
      serve({ exchange: () => json({ error: { code: "x", message: "x", requestId: "r" } }, 500) });
      const appState = appStates();
      const first = await renderWithTheme(<SignInScreen />);
      await walkTheQuestions();
      await toTheBrowser();
      await appState("background");
      await appState("active");
      await first.unmount();
      await renderWithTheme(<SignInScreen {...refusal} />);
      await screen.findByText("Couldn’t sign in");
      await toSeeks();
      expect(agreed()).toBe(true);
      expect(onwardDisabled()).toBe(false);
    });

    it("asks the consent again when the app was left while the code that was then refused was exchanged", async () => {
      const answer = deferred<Response>();
      serve({ exchange: () => answer.promise });
      const appState = appStates();
      const view = await renderWithTheme(<SignInScreen />);
      await walkTheQuestions();
      await toTheBrowser();
      await view.rerender(underProviders(<SignInScreen code={CODE} />));
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      await appState("background");
      await appState("active");
      await act(async () =>
        answer.resolve(json({ error: { code: "x", message: "x", requestId: "r" } }, 500)),
      );
      await screen.findByText("Couldn’t sign in");
      await toSeeks();
      expect(checked("Men")).toBe(true);
      expect(agreed()).toBe(false);
      expect(onwardDisabled()).toBe(true);
    });

    it("asks the consent again when the app was left before the keychain said whose code it was", async () => {
      serve({ exchange: () => json({ error: { code: "x", message: "x", requestId: "r" } }, 500) });
      const appState = appStates();
      const view = await renderWithTheme(<SignInScreen />);
      await walkTheQuestions();
      await toTheBrowser();
      const release = holdTheQueue();
      await view.rerender(underProviders(<SignInScreen code={CODE} />));
      await appState("background");
      await appState("active");
      expect(fetchMock).not.toHaveBeenCalled();
      await release();
      await screen.findByText("Couldn’t sign in");
      await toSeeks();
      expect(agreed()).toBe(false);
      expect(onwardDisabled()).toBe(true);
    });

    it("asks the consent again when the app was left before the keychain had the answer", async () => {
      serve();
      const appState = appStates();
      await renderWithTheme(<SignInScreen />);
      await press("Get started");
      fireEvent.changeText(await screen.findByLabelText("Name on your card"), "Aino");
      await press("Continue");
      await waitFor(() => expect(row("Woman")).toBeTruthy());
      await fireEvent.press(row("Woman"));
      await press("Continue");
      await waitFor(() => expect(row("Men")).toBeTruthy());
      await fireEvent.press(row("Men"));
      await fireEvent.press(screen.getByLabelText(SWITCH));
      const release = holdTheQueue();
      await press("Continue");
      await appState("background");
      await appState("active");
      await release();
      await screen.findByText("Where do you live?");
      for (let step = 0; step < 4; step += 1) await press("Back");
      await press("Continue where you left off");
      expect(await screen.findByText("Step 3 of 4")).toBeTruthy();
      expect(agreed()).toBe(false);
      expect(onwardDisabled()).toBe(true);
    });
  });

  describe("shows nothing of answers that went from under the screen", () => {
    it.each([
      ["when it has the focus back", async () => act(async () => focus())],
      [
        "when the app comes back",
        async (appState: (state: string) => Promise<void>) => appState("active"),
      ],
    ])("%s", async (_, back) => {
      const appState = appStates();
      await renderWithTheme(<SignInScreen />);
      await press("Get started");
      fireEvent.changeText(await screen.findByLabelText("Name on your card"), "Aino");
      await press("Continue");
      await screen.findByText("Step 2 of 4");
      // Still held: the screen stays where it is.
      await back(appState);
      expect(screen.getByText("Step 2 of 4")).toBeTruthy();
      // The bank's screen over this one removed them, or their hour ran out.
      store.delete(HELD);
      await back(appState);
      expect(await screen.findByRole("button", { name: "Get started" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Start over" })).toBeNull();
    });

    it("stays on its question when the app comes back while its own answer is on the way to the keychain", async () => {
      const appState = appStates();
      await renderWithTheme(<SignInScreen />);
      await press("Get started");
      fireEvent.changeText(await screen.findByLabelText("Name on your card"), "Aino");
      await press("Continue");
      await waitFor(() => expect(row("Woman")).toBeTruthy());
      await fireEvent.press(row("Woman"));
      // An iPhone's queue: the write waits its turn, and the read of the app
      // coming back stands behind it.
      const [set, get] = [SecureStore.setItemAsync, SecureStore.getItemAsync] as jest.Mock[];
      const turn = deferred<void>();
      let written: Promise<unknown> = turn.promise;
      const write = set?.getMockImplementation() as (...args: unknown[]) => Promise<void>;
      const read = get?.getMockImplementation() as (...args: unknown[]) => Promise<unknown>;
      set?.mockImplementationOnce((...args: unknown[]) => {
        written = turn.promise.then(() => write(...args));
        return written;
      });
      putBack.push(() => get?.mockImplementation(read));
      await press("Continue");
      get?.mockImplementation(async (...args: unknown[]) => {
        await written;
        return read(...args);
      });
      await appState("active");
      await act(async () => turn.resolve());
      expect(await screen.findByText("Step 3 of 4")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Start over" })).toBeNull();
    });

    it("stays on the terms and the bank, which ask nothing of the answers", async () => {
      await renderWithTheme(<SignInScreen />);
      await walkTheQuestions();
      store.delete(HELD);
      await act(async () => focus());
      expect(screen.getByRole("heading", { name: "Accept terms of use" })).toBeTruthy();
    });
  });

  it("starts over from an empty name, the answers held before removed", async () => {
    store.set(HELD, JSON.stringify({ ...WALKED, at: Date.now() }));
    await renderWithTheme(<SignInScreen />);
    await press("Start over");
    expect(await screen.findByText("Step 1 of 4")).toBeTruthy();
    expect(screen.getByLabelText("Name on your card").props.value).toBe("");
    await waitFor(() => expect(store.has(HELD)).toBe(false));
  });

  it("starts over with nothing of the last person's: the terms are asked again", async () => {
    const view = await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await press("Agree and continue");
    await screen.findByRole("heading", { name: "Identification" });
    await view.unmount();
    // The next person on the phone.
    await renderWithTheme(<SignInScreen />);
    await press("Start over");
    await screen.findByText("Step 1 of 4");
    expect(await readHeldAnswers()).toBeNull();
    await press("Back");
    await press("I already have an account");
    expect(await screen.findByRole("heading", { name: "Accept terms of use" })).toBeTruthy();
  });

  it("begins afresh on answers held longer than an hour", async () => {
    store.set(HELD, JSON.stringify({ ...WALKED, at: Date.now() - HELD_ANSWERS_FOR_MS - 1 }));
    await renderWithTheme(<SignInScreen />);
    expect(await screen.findByRole("button", { name: "Get started" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start over" })).toBeNull();
    // Removed by the screen's own read, behind what it already shows (#867).
    await waitFor(() => expect(store.has(HELD)).toBe(false));
  });

  it("The bank login saves the held answers right after the exchange", async () => {
    const { calls, order } = serve();
    const view = await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    const challenge = await toTheBrowser();
    // Bound to this attempt, so only its exchange saves them.
    expect(held()).toMatchObject({ ...WALKED, attempt: challenge });
    expect(held()).not.toHaveProperty("specialCategory");
    await view.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    // All before the screen goes home: onboarding then finds them saved and asks the rest.
    expect(order).toEqual([
      "POST /auth/exchange",
      "POST /consents terms",
      "POST /consents privacy",
      ...SAVED,
      "replace /",
    ]);
    const sent = (line: string) => calls.find((call) => call.line === line);
    expect(sent("PUT /profile")?.body).toMatchObject({ displayName: "Aino", fields: {} });
    expect(sent("PUT /account/gender")?.body).toEqual({ gender: "woman" });
    expect(sent("POST /consents special_category")?.body).toEqual({
      kind: "special_category",
      version: SPECIAL,
      locale: "en",
    });
    expect(sent("PUT /preferences")?.body).toEqual({ seeks: ["man"] });
    expect(sent("PUT /account/home")?.body).toEqual({ postalCode: "00530" });
    // Each in the new account's name.
    for (const call of calls.filter((c) => c.line !== "POST /auth/exchange")) {
      expect(call.auth).toBe(`Bearer ${tokens.accessToken}`);
    }
    // Saved, they are gone from the phone.
    expect(store.has(HELD)).toBe(false);
  });

  // A request on a phone has no time limit, and each takes the session of the
  // moment it is sent: one that hung past a sign-out let the rest of one
  // person's answers go to whoever signed in next (#880).
  describe("the saves of a sign-in whose session ended under them", () => {
    const NEXT = {
      ...tokens,
      sessionId: "0b7c9d1e-2f3a-4b5c-8d6e-7f8091a2b3c4",
      accessToken: token("next"),
    };
    /** The API as `serve` has it, its first answer to `line` held until `go`. */
    function holdTheAnswerTo(line: string) {
      const turn = deferred<void>();
      const serving = fetchMock.getMockImplementation() as (input: Request) => Promise<Response>;
      let before = true;
      fetchMock.mockImplementation(async (input) => {
        const copy = (input as Request).clone();
        const answer = await serving(input as Request);
        const path = new URL(copy.url).pathname;
        const kind = path === "/consents" ? ` ${(await copy.json()).kind}` : "";
        if (before && `${copy.method} ${path}${kind}` === line) {
          before = false;
          await turn.promise;
        }
        return answer;
      });
      return () => act(async () => turn.resolve());
    }
    const LINES = ["POST /consents terms", "POST /consents privacy", ...SAVED];
    /** A newcomer's code exchanged, the API silent at `line`. */
    async function signingIn(line: string) {
      const { calls } = serve();
      const go = holdTheAnswerTo(line);
      await answeredInThisRun();
      const view = await renderWithTheme(<SignInScreen />);
      await press("Continue where you left off");
      await toTheBrowser();
      await view.rerender(underProviders(<SignInScreen code={CODE} />));
      await waitFor(() => expect(calls.at(-1)?.line).toBe(line));
      return { calls, go };
    }

    it("What a sign-in still had to save reaches nobody who signs in after it", async () => {
      const { calls, go } = await signingIn("POST /consents terms");
      await act(async () => {
        await clearSession();
        await saveSession(NEXT);
      });
      await go();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
      expect(calls.map((call) => call.line)).toEqual([
        "POST /auth/exchange",
        "POST /consents terms",
      ]);
    });

    // Not after the last of them, which nothing follows.
    it.each(LINES.slice(1, -1).map((line, at) => [line, LINES.slice(0, at + 2)] as const))(
      "sends nothing more when it was at %s",
      async (line, sent) => {
        const { calls, go } = await signingIn(line);
        await act(async () => {
          await clearSession();
          await saveSession(NEXT);
        });
        await go();
        await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
        expect(calls.map((call) => call.line)).toEqual(["POST /auth/exchange", ...sent]);
      },
    );

    it("sends nothing at all when the keychain says what was held only after the change", async () => {
      const { calls } = serve();
      await answeredInThisRun();
      const view = await renderWithTheme(<SignInScreen />);
      await press("Continue where you left off");
      await toTheBrowser();
      const turn = deferred<void>();
      const get = SecureStore.getItemAsync as jest.Mock;
      const read = get.getMockImplementation() as (key: string) => Promise<string | null>;
      let asked = false;
      get.mockImplementation(async (key: string) => {
        if (key === HELD) {
          asked = true;
          await turn.promise;
        }
        return read(key);
      });
      putBack.push(() => get.mockImplementation(read));
      await view.rerender(underProviders(<SignInScreen code={CODE} />));
      await waitFor(() => expect(asked).toBe(true));
      await act(async () => {
        await clearSession();
        await saveSession(NEXT);
      });
      await act(async () => turn.resolve());
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
      expect(calls.map((call) => call.line)).toEqual(["POST /auth/exchange"]);
    });

    it("takes its answers off the phone at once, and none of the next person's", async () => {
      const { go } = await signingIn("POST /consents terms");
      await waitFor(() => expect(store.has(HELD)).toBe(false));
      await act(async () => {
        await clearSession();
        await holdAnswers({ name: "Iida" });
      });
      await go();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
      expect(held()).toMatchObject({ name: "Iida" });
    });
  });

  it("saves the word given after a non-binary gender with the name", async () => {
    const { calls } = serve();
    await answeredInThisRun({ gender: "non_binary", identityLabel: "agender" });
    const again = await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await toTheBrowser();
    await again.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    const sent = (line: string) => calls.find((call) => call.line === line);
    expect(sent("PUT /profile")?.body).toMatchObject({
      displayName: "Aino",
      fields: { identityLabel: "agender" },
    });
    expect(sent("PUT /account/gender")?.body).toEqual({ gender: "non_binary" });
  });

  it("Answers held for another attempt are saved in nobody's account", async () => {
    const { order } = serve();
    const view = await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await toTheBrowser();
    // Another attempt's mark, as if started elsewhere since: its code is exchanged, the answers are not its.
    await markLoginStarted("e".repeat(64));
    await view.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(order).toEqual(["POST /auth/exchange", "replace /"]);
    // And they are gone: the phone has an account signed in now.
    expect(store.has(HELD)).toBe(false);
  });

  it("saves nothing held when somebody with an account signs in on this phone", async () => {
    store.set(AGREED, JSON.stringify({ terms: TERMS, privacy: PRIVACY }));
    store.set(HELD, JSON.stringify({ ...WALKED, at: Date.now() }));
    const { order } = serve();
    const view = await renderWithTheme(<SignInScreen />);
    await press("I already have an account");
    await press("Sign in with your bank");
    await waitFor(() => expect(sheet).toHaveBeenCalledTimes(1));
    // Not carried into this attempt: they are somebody's who never signed in.
    expect(held()).not.toHaveProperty("attempt");
    await view.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(order).toEqual(["POST /auth/exchange", "replace /"]);
    expect(store.has(HELD)).toBe(false);
  });

  it("fills only what the account lacks when somebody with one answered the questions anyway", async () => {
    // A name on the account already: the one held is not written over it.
    const { order } = serve({ name: "Iida" });
    const view = await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await toTheBrowser();
    await view.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(order).not.toContain("PUT /profile");
    expect(order).toContain("PUT /account/gender");
  });

  it("signs in and goes home when the saves fail, leaving to onboarding what did not land", async () => {
    const { order } = serve();
    const view = await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await toTheBrowser();
    // Every route after the exchange refuses, or cannot be reached.
    const answer = fetchMock.getMockImplementation();
    let refusals = 0;
    fetchMock.mockImplementation(async (input) => {
      const request = input as Request;
      if (new URL(request.url).pathname === "/auth/exchange") return answer?.(input) as never;
      refusals += 1;
      if (refusals % 2 === 0) throw new TypeError("Network request failed");
      return json({ error: { code: "internal_error", message: "x", requestId: "r" } }, 500);
    });
    await view.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(order).toContain("POST /auth/exchange");
    expect(currentSession()?.sessionId).toBe(tokens.sessionId);
    expect(screen.queryByText("Couldn’t sign in")).toBeNull();
    expect(store.has(HELD)).toBe(false);
  });

  describe("A refusal that lasts removes the held answers", () => {
    it.each([["auth_under_18"], ["auth_banned"], ["auth_suspended"], ["auth_cooldown"]])(
      "%s",
      async (error) => {
        const view = await renderWithTheme(<SignInScreen />);
        await walkTheQuestions();
        await toTheBrowser();
        await view.unmount();
        // The bank's answer opens a screen of its own (`/auth`).
        await renderWithTheme(<SignInScreen error={error} />);
        expect(await screen.findByText("Couldn’t sign in")).toBeTruthy();
        await waitFor(() => expect(store.has(HELD)).toBe(false));
        // Back on the first screen nothing is offered to go on with.
        await press("Back");
        expect(await screen.findByRole("button", { name: "Get started" })).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Start over" })).toBeNull();
      },
    );
  });

  it("removes the held answers at a refusal that lasts on the screen that opened the bank", async () => {
    const view = await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await toTheBrowser();
    await view.rerender(underProviders(<SignInScreen error="auth_under_18" />));
    expect(await screen.findByText(/Kumpa is for adults/)).toBeTruthy();
    await waitFor(() => expect(store.has(HELD)).toBe(false));
  });

  it("A cancelled bank login keeps the held answers", async () => {
    const { order } = serve();
    const first = await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await toTheBrowser();
    await first.unmount();
    // The bank's answer opens a screen of its own (`/auth`).
    const view = await renderWithTheme(<SignInScreen error="auth_cancelled" />);
    expect(await screen.findByText("Nothing was saved.")).toBeTruthy();
    expect(held()).toMatchObject(WALKED);
    // Another try asks for the terms again, as a newcomer's, and carries the answers.
    await press("Try again");
    expect(
      await screen.findByText(
        "To save your answers, accept the terms and verify your identity with your bank. This creates your account.",
      ),
    ).toBeTruthy();
    const challenge = await toTheBrowser();
    expect(held()).toMatchObject({ ...WALKED, attempt: challenge });
    await view.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(order.slice(-SAVED.length - 1, -1)).toEqual(SAVED);
  });

  it("goes on as a newcomer after a cancelled bank login also where the lock signed the phone out before", async () => {
    // The lock's notice stands until the next session, and opens the bank for somebody with an account.
    store.set(HELD, JSON.stringify({ ...WALKED, at: Date.now(), attempt: "a".repeat(43) }));
    await saveSession(tokens);
    serve();
    function AfterTheLock() {
      const { status, signOut } = useSession();
      useEffect(() => {
        if (status === "signed-in") void signOut("lock");
      }, [status, signOut]);
      return status === "signed-out" ? <SignInScreen error="auth_cancelled" /> : null;
    }
    await renderWithTheme(<AfterTheLock />);
    expect(await screen.findByText("Nothing was saved.")).toBeTruthy();
    await press("Try again");
    expect(await screen.findByText(/^To save your answers, accept the terms/)).toBeTruthy();
  });

  it("asks the consent after the bank when the attempt it went with was left without an answer", async () => {
    const { order } = serve();
    const view = await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await toTheBrowser();
    // Back from a browser closed without a link: whoever taps now may be somebody else.
    await press("Sign in with your bank");
    expect(await screen.findByRole("heading", { name: "Accept terms of use" })).toBeTruthy();
    await toTheBrowser();
    expect((await readHeldAnswers())?.specialCategory).toBeUndefined();
    // The screen shows so: back on its question the switch is off.
    await press("Back");
    await press("Back");
    await press("Back");
    await screen.findByText("Step 3 of 4");
    expect(
      screen.getByLabelText("I agree to Kuutti ry processing these sensitive answers").props
        .accessibilityState?.checked,
    ).toBe(false);
    await view.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(order).not.toContain("POST /consents special_category");
    expect(order).not.toContain("PUT /preferences");
    expect(order).toContain("PUT /account/home");
  });

  it("saves the consent with a newer attempt when an older one, left through another link, fails while its bank is open (#870)", async () => {
    const late = deferred<Response>();
    let exchanges = 0;
    const { order } = serve({
      exchange: () => (exchanges++ === 0 ? late.promise : json(tokens)),
    });
    const view = await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await toTheBrowser();
    await view.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(order).toEqual(["POST /auth/exchange"]));
    // Another link takes the screen, and with it the consent is free for the next try, which starts.
    await view.rerender(underProviders(<SignInScreen error="auth_cancelled" />));
    await press("Try again");
    await toTheBrowser();
    await act(async () =>
      late.resolve(json({ error: { code: "auth_code_used", message: "x", requestId: "r" } }, 401)),
    );
    await view.rerender(underProviders(<SignInScreen code={"d".repeat(43)} />));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(order).toEqual([
      "POST /auth/exchange",
      "POST /auth/exchange",
      "POST /consents terms",
      "POST /consents privacy",
      ...SAVED,
      "replace /",
    ]);
  });

  it("keeps the held answers past a refused exchange, for the next try", async () => {
    let exchanges = 0;
    const { order } = serve({
      exchange: () => {
        exchanges += 1;
        return exchanges === 1
          ? json({ error: { code: "auth_code_used", message: "x", requestId: "r" } }, 401)
          : json(tokens);
      },
    });
    const first = await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await toTheBrowser();
    await first.unmount();
    const view = await renderWithTheme(<SignInScreen code={CODE} />);
    await press("Try again");
    await toTheBrowser();
    await view.rerender(underProviders(<SignInScreen code={"d".repeat(43)} />));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(order.filter((line) => line === "POST /auth/exchange")).toHaveLength(2);
    expect(order.slice(-SAVED.length - 1, -1)).toEqual(SAVED);
  });
});
