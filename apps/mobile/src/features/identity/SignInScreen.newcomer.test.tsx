import { CONSENT_VERSIONS } from "@kuutti/i18n";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { AppState, BackHandler, Platform } from "react-native";
import { clearSession, currentSession, markLoginStarted } from "@/lib/session";
import { a11yProblems, type HostNode, pressables, visit } from "@/test/a11y";
import { renderWithTheme, underProviders } from "@/test/render";
import { FakeXhr } from "@/test/xhr";
import { dropAgreements } from "./agreements";
import {
  dropHeldAnswers,
  dropUnboundConsent,
  HELD_ANSWERS_FOR_MS,
  holdAnswers,
  keepPhoto,
  readHeldAnswers,
} from "./held-answers";
import { takeHeldPhotos, takeSavedHome } from "./onboarding/save-held";
import { SignInScreen } from "./SignInScreen";

/**
 * The newcomer's way in (#863, ADR-010 §23): what Kumpa is, every question
 * and the photos held on the phone, the terms, then the bank, whose login
 * saves the answers. What each question holds and refuses is Walk.test.tsx's;
 * the bank's half itself and the terms are SignInScreen.test.tsx's.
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
const { __files: files } = jest.requireMock("expo-file-system") as { __files: Map<string, string> };
const { launchImageLibraryAsync: library } = jest.requireMock("expo-image-picker") as {
  launchImageLibraryAsync: jest.Mock;
};
const HELD = "kuutti.heldAnswers";
const AGREED = "kuutti.preference.agreedVersions";
const OFFERED = "kuutti.preference.profileOffered";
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
/** Role, label and target of everything pressable; a slider's track is its knobs to a screen reader. */
const noProblems = () => {
  const found = pressables(screen.toJSON() as HostNode).filter((node) => {
    let knobs = 0;
    visit(node, (inner) => {
      if (inner !== node && inner.props.accessibilityRole === "adjustable") knobs += 1;
    });
    return knobs === 0;
  });
  expect(found.length).toBeGreaterThan(0);
  expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
};
const press = async (name: string | RegExp) =>
  fireEvent.press(await screen.findByRole("button", { name }));
/** An answer that is a whole-width row (#581) by its word, chosen or not. */
const row = (name: string) =>
  screen.getByRole(/^(radio|checkbox)$/, { name: new RegExp(`^(✓ )?${name}$`) });
const checked = (name: string) => row(name).props.accessibilityState?.checked;
const onwardDisabled = () =>
  screen.getByRole("button", { name: "Continue" }).props.accessibilityState?.disabled;

const CONSENT = "I agree to Kuutti ry processing these sensitive answers";
const consent = () => screen.getByLabelText(CONSENT);
const consentOn = () => consent().props.accessibilityState?.checked;
const AGAIN = "Kumpa didn’t keep your agreement while the app was closed, so it asks again here.";
const heading = (name: string) => screen.findByRole("heading", { name });
const TERMS_TITLE = "Accept terms of use";

type Call = { line: string; body?: unknown; auth?: string };

/**
 * The API of a whole first sign-in: the exchange as `exchange` answers, then
 * an account that has nothing yet, which the saves fill. Each call is kept in
 * order, beside the moment the screen goes home.
 */
function serve(options: { exchange?: () => Response; name?: string } = {}) {
  const calls: Call[] = [];
  const order: string[] = [];
  const account = {
    name: options.name ?? null,
    gender: null as string | null,
    seeks: null as string[] | null,
    ageWindow: null as unknown,
    fields: {} as Record<string, unknown>,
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
      ...(account.ageWindow ? [] : ["age_window"]),
      ...(account.fields.intent ? [] : ["intent"]),
      "photos",
    ];
    return {
      state: "registered",
      age: 30,
      gender: account.gender,
      home: account.home,
      preferences: { seeks: account.seeks, ageWindow: account.ageWindow },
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
  const profile = (displayName: string | null) => ({
    profile:
      displayName === null
        ? null
        : {
            displayName,
            bio: null,
            bioPreset: null,
            fields: account.fields,
            hiddenFields: [],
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
      account.fields = body?.fields as Record<string, unknown>;
      return json(profile(account.name));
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
      if (body?.seeks) account.seeks = body.seeks as string[];
      if (body?.ageWindow) account.ageWindow = body.ageWindow;
      return json({ seeks: account.seeks, ageWindow: account.ageWindow });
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

/** Two photos the picker gives, the way an iPhone names them. */
const choosePhotos = () =>
  library.mockResolvedValueOnce({
    canceled: false,
    assets: [1, 2].map((n) => ({ uri: `file:///picker/${n}.heic`, width: 3000, height: 2000 })),
  });

/** What the app cannot do without, answered as a woman who seeks men and lives in Kallio; the rest left for later. */
async function walkTheQuestions() {
  await press(/^(Get started|Continue where you left off)$/);
  await fireEvent.changeText(await screen.findByLabelText("Name on your card"), "Aino");
  await press("Continue");
  await heading("How do you describe yourself?");
  await fireEvent.press(row("Woman"));
  await press("Continue");
  await heading("Who are you looking for?");
  await fireEvent.press(row("Men"));
  await fireEvent.press(consent());
  await press("Continue");
  await heading("What age range?");
  await press("Continue");
  await heading("What are you here for?");
  await fireEvent.press(row("Something casual"));
  await press("Continue");
  await heading("Relationship structure");
  await press("Ask me later");
  await heading("Height");
  await press("Ask me later");
  await fireEvent.changeText(await screen.findByLabelText("Postal code"), "00530");
  await press("0 0 5 3 0, Kallio");
  await heading("Finish your profile");
  await press("Not now");
  await heading("Two photos of you");
  choosePhotos();
  await press("Add a photo");
  await screen.findByText("2 photos, at most 6");
  await press("Continue");
  await heading(TERMS_TITLE);
}

/** From the terms to the bank's browser, on an iPhone Safari's sheet inside the app: the attempt this phone started; its challenge. */
async function toTheBrowser(): Promise<string> {
  const before = sheet.mock.calls.length;
  await press("Agree and continue");
  await press("Sign in with your bank");
  await waitFor(() => expect(sheet).toHaveBeenCalledTimes(before + 1));
  return String(sheet.mock.calls.at(-1)?.[0]).split("&code_challenge=")[1] ?? "";
}

/** The answers the walk holds, as the store keeps them, the photos apart: the consent is never there. */
const WALKED = {
  name: "Aino",
  gender: "woman" as const,
  seeks: ["man"] as const,
  ageWindow: { min: 18, max: 99 },
  fields: { intent: "casual" as const },
  postalCode: "00530",
};
/** The consent the walk gives, held in memory for this run. */
const CONSENTED = { version: SPECIAL, locale: "en" } as const;
/** Two photos held as files of the app's own, by the walk's own way of keeping them. */
const twoPhotos = () =>
  Promise.all(
    [1, 2].map((n) =>
      keepPhoto({
        uri: `file:///picker/${n}.jpg`,
        width: 1600,
        height: 1200,
        mimeType: "image/jpeg",
      }),
    ),
  );
/** All of it answered in this run, the consent with it, as a walk walked to its end leaves it. */
const answeredInThisRun = async (more: Partial<Parameters<typeof holdAnswers>[0]> = {}) =>
  holdAnswers({
    ...WALKED,
    seeks: ["man"],
    photos: await twoPhotos(),
    specialCategory: CONSENTED,
    step: "terms",
    ...more,
  });
/** The app closed and opened again since: the same answers, and no consent. */
const answeredInAnotherRun = async () => {
  await answeredInThisRun();
  dropUnboundConsent();
};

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

/** The saves after the exchange, in order, bound to the new account. */
const SAVED = [
  "GET /onboarding",
  "PUT /account/gender",
  "POST /consents special_category",
  "PUT /preferences",
  "GET /profile",
  "PUT /profile",
  "PUT /account/home",
];

beforeEach(async () => {
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  fetchMock.mockReset();
  router.replace.mockReset();
  router.setParams.mockReset();
  await clearSession();
  store.delete(AGREED);
  store.delete(OFFERED);
  await dropHeldAnswers();
  files.clear();
  takeHeldPhotos();
  takeSavedHome();
  FakeXhr.install();
  library.mockReset().mockResolvedValue({ canceled: true, assets: null });
  dropAgreements();
  sheet.mockReset().mockResolvedValue({ type: "cancel" });
});
afterEach(() => jest.restoreAllMocks());

describe("SignInScreen: the questions before the bank (#863, ADR-010 §23)", () => {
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
    expect(FakeXhr.sent).toEqual([]);
    expect(store.has(HELD)).toBe(false);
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
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      jest.spyOn(console, level).mockImplementation(() => undefined),
    );
    await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    // The terms next, saying why the bank is asked, and nothing of a consent this run has.
    expect(
      screen.getByText(
        "To save your answers, accept the terms and verify your identity with your bank. This creates your account.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText(CONSENT)).toBeNull();
    noProblems();
    // Held in this phone's keychain only, the photos as files of the app's own, with the
    // time of the last answer; the consent in memory for this run alone.
    const photos = held()?.photos as { uri: string }[];
    expect(held()).toEqual({
      ...WALKED,
      photos,
      step: "terms",
      passed: true,
      at: expect.any(Number),
    });
    expect(photos).toHaveLength(2);
    expect([...files.keys()].sort()).toEqual(photos.map((photo) => photo.uri).sort());
    expect(Number(held()?.at)).toBeGreaterThanOrEqual(before);
    expect((await readHeldAnswers())?.specialCategory).toEqual(CONSENTED);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(FakeXhr.sent).toEqual([]);
    expect(currentSession()).toBeNull();
    const logged = JSON.stringify(logs.flatMap((log) => log.mock.calls));
    for (const answer of ["Aino", "00530", "casual", "kumpa-held-photos"]) {
      expect(logged).not.toContain(answer);
    }
  });

  it("steps back from the bank to the terms, the photos and through the questions to the first screen", async () => {
    await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await press("Agree and continue");
    await heading("Identification");
    await press("Back");
    await heading(TERMS_TITLE);
    await press("Back");
    // The walk's last screen, with the photos still there.
    await heading("Two photos of you");
    expect(screen.getByText("2 photos, at most 6")).toBeTruthy();
    for (let screens = 0; screens < 30; screens += 1) {
      if (screen.queryByRole("heading", { name: "What should we call you?" })) break;
      await press("Back");
    }
    expect(screen.getByLabelText("Name on your card").props.value).toBe("Aino");
    await press("Back");
    // The first screen, now offering to go on where they were.
    expect(await screen.findByRole("button", { name: "Continue where you left off" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start over" })).toBeTruthy();
    noProblems();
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
    await heading(TERMS_TITLE);
    expect(await backKey()).toBe(true);
    await heading("Two photos of you");
    for (let screens = 0; screens < 30; screens += 1) {
      if (screen.queryByRole("heading", { name: "What should we call you?" })) break;
      expect(await backKey()).toBe(true);
    }
    expect(screen.getByRole("heading", { name: "What should we call you?" })).toBeTruthy();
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
    await heading("Two photos of you");
    expect(listen).not.toHaveBeenCalled();
  });

  it("goes on where the answers stop or the walk stood, and to the terms only once the walk was walked to its end", async () => {
    store.set(HELD, JSON.stringify({ name: "Aino", gender: "woman", at: Date.now() }));
    const view = await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    expect(await screen.findByText("Step 3 of 8")).toBeTruthy();
    expect(screen.getByText("Who are you looking for?")).toBeTruthy();
    await view.unmount();

    // One photo short: the photos' screen, which the walk stood on.
    const [one] = await twoPhotos();
    if (!one) throw new Error("no photo kept");
    await answeredInThisRun({ photos: [one], step: "photos" });
    const again = await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await heading("Two photos of you");
    expect(onwardDisabled()).toBe(true);
    await again.unmount();

    // Walked to its end, then a photo taken off on the way back from the terms: the photos, not the terms.
    await answeredInThisRun({ photos: [one] });
    const short = await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await heading("Two photos of you");
    expect(onwardDisabled()).toBe(true);
    await short.unmount();

    // The offer taken and the app closed on the first screen of one's own words: that screen.
    await answeredInThisRun({ step: "prompts" });
    const words = await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    expect(await screen.findByText("Your words 1 of 2")).toBeTruthy();
    await words.unmount();

    await answeredInThisRun();
    await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await heading(TERMS_TITLE);
  });

  it("A walk the phone closed goes on from the screen it stood on", async () => {
    // As a phone closes the app under the photo picker: everything the app needs is held,
    // the two photos among it, and the walk had not left the photos' screen.
    await answeredInThisRun({ step: "photos" });
    await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await heading("Two photos of you");
    expect(screen.getByText("2 photos, at most 6")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove photo 2" })).toBeTruthy();
    expect(onwardDisabled()).toBe(false);
    await press("Continue");
    // The offer was taken: the two screens of one's own words, and only then the terms.
    expect(await screen.findByText("Your words 1 of 2")).toBeTruthy();
    await press("Ask me later");
    expect(await screen.findByText("Your words 2 of 2")).toBeTruthy();
    await press("Ask me later");
    await heading(TERMS_TITLE);
    expect(held()).toMatchObject({ step: "terms" });
    expect(held()?.photos).toHaveLength(2);
  });

  it("The consent for sensitive answers is asked of whoever is at the phone", async () => {
    // Given to the screen: the app leaves it before Continue, and the switch is off on the way back.
    const appState = appStates();
    const view = await renderWithTheme(<SignInScreen />);
    await press("Get started");
    await fireEvent.changeText(await screen.findByLabelText("Name on your card"), "Aino");
    await press("Continue");
    await heading("How do you describe yourself?");
    await fireEvent.press(row("Woman"));
    await press("Continue");
    await heading("Who are you looking for?");
    await fireEvent.press(row("Men"));
    await fireEvent.press(consent());
    expect(onwardDisabled()).toBe(false);
    await appState("inactive");
    expect(consentOn()).toBe(true);
    await appState("background");
    await appState("active");
    expect(consentOn()).toBe(false);
    expect(onwardDisabled()).toBe(true);
    // Given again and held with the answer: closed with the app, it is asked again too.
    await fireEvent.press(consent());
    await press("Continue");
    await heading("What age range?");
    expect((await readHeldAnswers())?.specialCategory).toEqual(CONSENTED);
    expect(held()).not.toHaveProperty("specialCategory");
    await view.unmount();
    dropUnboundConsent();
    await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await heading("What age range?");
    await press("Back");
    await heading("Who are you looking for?");
    expect(row("Men").props.accessibilityState?.checked).toBe(true);
    expect(consentOn()).toBe(false);
    expect(onwardDisabled()).toBe(true);
    // Never in the keychain, at any write of all this.
    const { setItemAsync } = jest.requireMock("expo-secure-store") as { setItemAsync: jest.Mock };
    const written = setItemAsync.mock.calls.filter(([key]) => key === HELD);
    expect(written.length).toBeGreaterThan(0);
    for (const [, value] of written) expect(value).not.toContain("specialCategory");
  });

  it("The consent for sensitive answers is asked again with the terms when the run has lost it", async () => {
    const { calls, order } = serve();
    await answeredInAnotherRun();
    const view = await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await heading(TERMS_TITLE);
    expect(screen.getByText(AGAIN)).toBeTruthy();
    expect(consentOn()).toBe(false);
    const agree = () => screen.getByRole("button", { name: "Agree and continue" });
    expect(agree().props.accessibilityState?.disabled).toBe(true);
    noProblems();
    // Pressed all the same, the terms stay and no bank button shows.
    await fireEvent.press(agree());
    await heading(TERMS_TITLE);
    expect(screen.queryByRole("button", { name: "Sign in with your bank" })).toBeNull();
    // Turned on and off again, it is no consent.
    await fireEvent.press(consent());
    await fireEvent.press(consent());
    expect(agree().props.accessibilityState?.disabled).toBe(true);
    await fireEvent.press(consent());
    expect(agree().props.accessibilityState?.disabled).toBe(false);
    await toTheBrowser();
    expect(held()).not.toHaveProperty("specialCategory");
    await view.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(order.slice(-SAVED.length - 1, -1)).toEqual(SAVED);
    expect(calls.find((call) => call.line === "POST /consents special_category")?.body).toEqual({
      kind: "special_category",
      version: SPECIAL,
      locale: "en",
    });
  });

  it("drops the consent held when the app leaves the terms, and one turned on there with it", async () => {
    const appState = appStates();
    await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    expect(screen.queryByLabelText(CONSENT)).toBeNull();
    await appState("background");
    await appState("active");
    expect((await readHeldAnswers())?.specialCategory).toBeUndefined();
    expect(consentOn()).toBe(false);
    await fireEvent.press(consent());
    expect(consentOn()).toBe(true);
    await appState("background");
    await appState("active");
    expect(consentOn()).toBe(false);
    expect(held()).toMatchObject(WALKED);
  });

  it("goes back to the terms from the bank's button when the consent went while the app was away", async () => {
    const appState = appStates();
    await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await press("Agree and continue");
    await heading("Identification");
    await appState("background");
    await appState("active");
    await press("Sign in with your bank");
    await heading(TERMS_TITLE);
    expect(consentOn()).toBe(false);
    expect(sheet).not.toHaveBeenCalled();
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
      await screen.findByText("Step 2 of 8");
      // Still held: the screen stays where it is.
      await back(appState);
      expect(screen.getByText("Step 2 of 8")).toBeTruthy();
      // The bank's screen over this one removed them, or their thirty days ran out.
      store.delete(HELD);
      await back(appState);
      expect(await screen.findByRole("button", { name: "Get started" })).toBeTruthy();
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
    await holdAnswers({ photos: await twoPhotos() });
    expect(files.size).toBe(2);
    await renderWithTheme(<SignInScreen />);
    await press("Start over");
    expect(await screen.findByText("Step 1 of 8")).toBeTruthy();
    expect(screen.getByLabelText("Name on your card").props.value).toBe("");
    await waitFor(() => expect(store.has(HELD)).toBe(false));
    expect(files.size).toBe(0);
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
    await screen.findByText("Step 1 of 8");
    expect(await readHeldAnswers()).toBeNull();
    await press("Back");
    await press("I already have an account");
    expect(await screen.findByRole("heading", { name: "Accept terms of use" })).toBeTruthy();
  });

  it("begins afresh on answers held longer than thirty days", async () => {
    store.set(HELD, JSON.stringify({ ...WALKED, at: Date.now() - HELD_ANSWERS_FOR_MS - 1 }));
    await renderWithTheme(<SignInScreen />);
    expect(await screen.findByRole("button", { name: "Get started" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start over" })).toBeNull();
    expect(store.has(HELD)).toBe(false);
  });

  it("keeps no photo on a phone that opens with nothing held, and leaves one alone as the bank comes back", async () => {
    // Left by an app the system ended between the bank and the upload.
    await twoPhotos();
    const view = await renderWithTheme(<SignInScreen error="auth_cancelled" />);
    await screen.findByText("Nothing was saved.");
    expect(files.size).toBe(2);
    await view.unmount();
    await renderWithTheme(<SignInScreen />);
    await screen.findByRole("button", { name: "Get started" });
    expect(files.size).toBe(0);
  });

  it("The bank login saves the held answers right after the exchange", async () => {
    const { calls, order } = serve();
    // Walked in this run as the walk's own tests do, the questions that can wait too.
    await answeredInThisRun({
      fields: { intent: "casual", religion: "agnostic" },
      prompts: [{ key: "sunday", answer: "Rye bread" }],
      bio: "I bake.",
    });
    const kept = ((held()?.photos ?? []) as { uri: string }[]).map((photo) => photo.uri);
    const view = await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    const challenge = await toTheBrowser();
    // Bound to this attempt, so only its exchange saves them.
    expect(held()).toMatchObject({ name: "Aino", postalCode: "00530", attempt: challenge });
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
    expect(sent("PUT /profile")?.body).toMatchObject({
      displayName: "Aino",
      fields: { intent: "casual", religion: "agnostic" },
      prompts: [{ key: "sunday", answer: "Rye bread" }],
      bio: "I bake.",
    });
    expect(sent("PUT /account/gender")?.body).toEqual({ gender: "woman" });
    expect(sent("POST /consents special_category")?.body).toEqual({
      kind: "special_category",
      version: SPECIAL,
      locale: "en",
    });
    expect(sent("PUT /preferences")?.body).toEqual({
      seeks: ["man"],
      ageWindow: { min: 18, max: 99 },
    });
    expect(sent("PUT /account/home")?.body).toEqual({ postalCode: "00530" });
    // Each in the new account's name.
    for (const call of calls.filter((c) => c.line !== "POST /auth/exchange")) {
      expect(call.auth).toBe(`Bearer ${tokens.accessToken}`);
    }
    // Saved, they are gone from the phone; the photos wait to go up, their files still here.
    expect(store.has(HELD)).toBe(false);
    expect(FakeXhr.sent).toEqual([]);
    expect(takeHeldPhotos().map((photo) => photo.uri)).toEqual(kept);
    expect([...files.keys()].sort()).toEqual([...kept].sort());
  });

  it("saves the word given after a non-binary gender with the name", async () => {
    const { calls } = serve();
    await answeredInThisRun({
      gender: "non_binary",
      fields: { intent: "casual", identityLabel: "agender" },
    });
    const again = await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await toTheBrowser();
    await again.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    const sent = (line: string) => calls.find((call) => call.line === line);
    expect(sent("PUT /profile")?.body).toMatchObject({
      displayName: "Aino",
      fields: { intent: "casual", identityLabel: "agender" },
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
    // And they are gone, the photos too: the phone has an account signed in now.
    expect(store.has(HELD)).toBe(false);
    expect(takeHeldPhotos()).toEqual([]);
    expect(files.size).toBe(0);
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
    const { order, account } = serve({ name: "Iida" });
    const view = await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await toTheBrowser();
    await view.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(account.name).toBe("Iida");
    expect(account.fields).toEqual({ intent: "casual" });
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
        expect(files.size).toBe(0);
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
    expect(files.size).toBe(2);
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

  it("asks the consent again on the terms when the attempt it went with was left without an answer", async () => {
    const { order } = serve();
    const view = await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await toTheBrowser();
    // Back from a browser closed without a link: whoever taps now may be somebody else.
    await press("Sign in with your bank");
    await heading(TERMS_TITLE);
    expect(consentOn()).toBe(false);
    await fireEvent.press(consent());
    await toTheBrowser();
    await view.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(order.slice(-SAVED.length - 1, -1)).toEqual(SAVED);
  });

  it("asks the consent again before the bank opens when only the terms were accepted again after such an attempt", async () => {
    const { order } = serve();
    const view = await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await toTheBrowser();
    const opened = sheet.mock.calls.length;
    await press("Back");
    await heading(TERMS_TITLE);
    await press("Agree and continue");
    await press("Sign in with your bank");
    // The fresh acceptances alone do not open the bank for answers that would not be saved.
    await heading(TERMS_TITLE);
    expect(sheet).toHaveBeenCalledTimes(opened);
    expect(consentOn()).toBe(false);
    await fireEvent.press(consent());
    await toTheBrowser();
    await view.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(order.slice(-SAVED.length - 1, -1)).toEqual(SAVED);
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
