import { CONSENT_VERSIONS } from "@kuutti/i18n";
import { type HiddenField, PROMPT_KEYS } from "@kuutti/schema";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import * as SecureStore from "expo-secure-store";
import { useEffect } from "react";
import { AppState, BackHandler, Platform, View } from "react-native";
import { writePreference } from "@/lib/preferences";
import {
  clearSession,
  currentSession,
  markLoginStarted,
  saveSession,
  takeLoginStarted,
} from "@/lib/session";
import { a11yProblems, type HostNode, pressables, visit } from "@/test/a11y";
import { deferred } from "@/test/deferred";
import { renderWithTheme, underProviders } from "@/test/render";
import { FakeXhr, partsOf } from "@/test/xhr";
import { afterAt, endAfter } from "./after/mark";
import { dropAgreements, heldAgreements, holdAgreements } from "./agreements";
import {
  bindHeldAnswers,
  dropHeldAnswers,
  HELD_ANSWERS_FOR_MS,
  holdAnswers,
  keepPhoto,
  readHeldAnswers,
} from "./held-answers";
import { agreeTo } from "./onboarding/client";
import { OnboardingScreen } from "./onboarding/OnboardingScreen";
import {
  saveHeldAnswers,
  saveWaitingAnswers,
  takeArrival,
  takeHeldPhotos,
} from "./onboarding/save-held";
import { SignInScreen } from "./SignInScreen";
import { useSession } from "./session";
import { challengeOf } from "./verifier";

// Most of these walk every question from the first screen to the bank: half a second alone,
// and over jest's five with every suite side by side on a busy computer (#977).
jest.setTimeout(20_000);

/**
 * The newcomer's way in (#863, ADR-010 §23): what Kumpa is, every question
 * and the photos held on the phone, the terms, then the bank, whose login
 * saves the answers. What each question holds and refuses is Walk.test.tsx's;
 * the bank's half itself and the terms are SignInScreen.test.tsx's.
 */

const { __router: router, __focus: focus } = jest.requireMock("expo-router") as {
  __router: { push: jest.Mock; dismissTo: jest.Mock; setParams: jest.Mock };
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
/** The website's versions as the API holds them: the app carries none of the terms and the privacy notice (#911). */
const TERMS = "2026-12-1";
const PRIVACY = "2026-12-3";
const SPECIAL = String(CONSENT_VERSIONS.special_category);

const CODE = "c".repeat(43);
let logins = 0;
/** A login this phone started, whose answer is still out: without one a refusal is a link somebody wrote (#899). */
const aLogin = () => markLoginStarted(String(++logins).padStart(64, "0"));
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
/**
 * The network, but for the one question the photos' page asks with no account:
 * whether photos are checked before the bank (ADR-090). They are not here, and
 * the question says nothing of who asks; anything else is `fetchMock`'s.
 */
const network = async (input: Request | string): Promise<Response> => {
  if (typeof input === "string" || new URL(input.url).pathname !== "/photo-check") {
    return fetchMock(input);
  }
  expect([input.method, input.body, input.headers.get("authorization")]).toEqual([
    "GET",
    null,
    null,
  ]);
  return new Response(JSON.stringify({ on: false }), {
    headers: { "content-type": "application/json" },
  });
};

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
const heading = (name: string) => screen.findByRole("heading", { name });
const TERMS_TITLE = "Accept terms of use";
const AGREE = "Agree and continue";
const agreeDisabled = () =>
  screen.getByRole("button", { name: AGREE }).props.accessibilityState?.disabled;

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
    // As every account is made (#958).
    ageWindow: { min: 18, max: 99 } as unknown,
    fields: {} as Record<string, unknown>,
    prompts: [] as unknown[],
    consents: [] as string[],
    home: null as typeof KALLIO | null,
  };
  const status = () => {
    const missing = [
      ...(account.name ? [] : ["name"]),
      ...(account.gender ? [] : ["gender"]),
      ...(account.fields.height ? [] : ["height"]),
      ...(account.home ? [] : ["home"]),
      ...(account.fields.education ? [] : ["education"]),
      ...(account.fields.languages ? [] : ["languages"]),
      ...(account.seeks ? [] : ["seeks"]),
      ...(account.fields.intent ? [] : ["intent"]),
      "photos",
      ...(account.prompts.length >= 3 ? [] : ["prompts"]),
      ...(account.consents.includes("terms") ? [] : ["terms"]),
      ...(account.consents.includes("privacy") ? [] : ["privacy"]),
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
            fields: account.fields,
            hiddenFields: [],
            prompts: account.prompts,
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
      account.prompts = body?.prompts as unknown[];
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
  router.dismissTo.mockImplementation((to: string) => order.push(`dismissTo ${to}`));
  return { calls, order, account };
}

/** Two photos the picker gives, the way an iPhone names them. */
const choosePhotos = () =>
  library.mockResolvedValueOnce({
    canceled: false,
    assets: [1, 2].map((n) => ({ uri: `file:///picker/${n}.heic`, width: 3000, height: 2000 })),
  });

/** The first screen's way in, and one's name; the walk's next question. */
async function giveAName() {
  await press(/^(Get started|Continue where you left off)$/);
  await fireEvent.changeText(await screen.findByLabelText("Name on your card"), "Aino");
  await press("Continue");
  await heading("How do you describe yourself?");
}

/** From the height to whom one seeks: as tall as the wheel stands, at home in Kallio, with a degree and Finnish, no kids yet and no smoke. */
async function tellOfOneself() {
  await heading("How tall are you?");
  await press("Continue");
  await heading("Where do you live?");
  await fireEvent.changeText(screen.getByLabelText("Postal code"), "00530");
  await press("Continue");
  await heading("Education");
  await fireEvent.press(row("Master's or YAMK"));
  await press("Continue");
  await heading("Which languages do you speak?");
  await fireEvent.press(row("Finnish"));
  await press("Continue");
  await heading("Kids");
  await fireEvent.press(row("No kids"));
  await fireEvent.press(row("Want kids"));
  await press("Continue");
  await heading("Smoking and nicotine");
  await fireEvent.press(row("Never"));
  await press("Continue");
  await heading("Nice to meet you");
  await press("Continue");
  await heading("Who are you looking for?");
}

/** The three questions a card needs, each picked from the list and answered. */
async function answerThree() {
  await heading("Questions");
  for (const [question, words] of ANSWERS) {
    const add = screen.queryByRole("button", { name: "Add a question" });
    if (add) await fireEvent.press(add);
    await press(question);
    await fireEvent.changeText(screen.getByLabelText(`Your answer to: ${question}`), words);
  }
}

/** Every question before the bank, answered as a woman who seeks men and lives in Kallio. */
async function walkTheQuestions() {
  await giveAName();
  await fireEvent.press(row("Woman"));
  await press("Continue");
  await tellOfOneself();
  await fireEvent.press(row("Men"));
  await press("Continue");
  await heading("What are you here for?");
  await fireEvent.press(row("Something casual"));
  await press("Continue");
  await heading("Now the fun part");
  await press("Continue");
  await heading("Your photos");
  choosePhotos();
  await press("Add a photo");
  await screen.findByLabelText("Photo 2 of 2");
  await press("Continue");
  await answerThree();
  await press("Continue");
  await heading("That’s your profile");
  await press("Continue");
  await heading(TERMS_TITLE);
}

/** The walk's screens from the terms back to whom one seeks: Back passes those that ask nothing. */
const BACK_TO_SEEKS = [
  "Questions",
  "Your photos",
  "What are you here for?",
  "Who are you looking for?",
];
/** And from there back to the walk's first question. */
const BACK_TO_THE_NAME = [
  "Smoking and nicotine",
  "Kids",
  "Which languages do you speak?",
  "Education",
  "Where do you live?",
  "How tall are you?",
  "How do you describe yourself?",
  "What should we call you?",
];

/** From the terms to the bank's screen: a newcomer's consent given where it is not yet, and all of it agreed to. */
async function agree() {
  await heading(TERMS_TITLE);
  if (screen.queryByLabelText(CONSENT) && !consentOn()) await fireEvent.press(consent());
  await press(AGREE);
  await heading("Identification");
}

/** From the terms to the bank's browser, on an iPhone Safari's sheet inside the app: the attempt this phone started; its challenge. */
async function toTheBrowser(): Promise<string> {
  const before = sheet.mock.calls.length;
  await agree();
  await press("Sign in with your bank");
  await waitFor(() => expect(sheet).toHaveBeenCalledTimes(before + 1));
  return String(sheet.mock.calls.at(-1)?.[0]).split("&code_challenge=")[1] ?? "";
}

/** Three questions as the list names them, and what Aino says to each. */
const ANSWERS = [
  ["My ideal Sunday", "Rye bread"],
  ["Teach me", "Chess openings"],
  ["Overrated", "Brunch queues"],
] as const;
/** The answers the walk holds, as the store keeps them, the photos apart. */
const WALKED = {
  name: "Aino",
  gender: "woman" as const,
  seeks: ["man"] as const,
  fields: {
    height: 163,
    education: "maisteri" as const,
    languages: ["fi" as const],
    hasKids: "no" as const,
    wantsKids: "want" as const,
    smoking: "never" as const,
    intent: "casual" as const,
  },
  postalCode: "00530",
  prompts: [
    { key: "sunday" as const, answer: ANSWERS[0][1] },
    { key: "teach_me" as const, answer: ANSWERS[1][1] },
    { key: "overrated" as const, answer: ANSWERS[2][1] },
  ],
  // What starts off the card, said with the answers though not all were given (#960).
  hiddenFields: ["religion", "politics", "education", "nicotine"] satisfies HiddenField[],
};
/** The consent the terms give, held with the answers. */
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
/** All of it answered and the consent given with the terms, by somebody who has not gone to the bank yet. */
const answered = async (more: Partial<Parameters<typeof holdAnswers>[0]> = {}) =>
  holdAnswers({
    ...WALKED,
    seeks: ["man"],
    photos: await twoPhotos(),
    specialCategory: CONSENTED,
    step: "terms",
    ...more,
  });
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

/** The saves after the exchange, in order, bound to the new account. */
const SAVED = [
  "GET /onboarding",
  "PUT /account/gender",
  "POST /consents special_category",
  "PUT /preferences",
  "PUT /account/home",
  "GET /profile",
  "PUT /profile",
];

beforeEach(async () => {
  globalThis.fetch = network as unknown as typeof fetch;
  fetchMock.mockReset();
  router.dismissTo.mockReset();
  router.push.mockReset();
  router.setParams.mockReset();
  await clearSession();
  await endAfter();
  await takeLoginStarted();
  store.delete(AGREED);
  // The questions in the order of their list, and not shuffled: the walk names those it picks.
  await writePreference(
    "promptDeck",
    JSON.stringify({ order: PROMPT_KEYS.map((_, place) => place), at: 0 }),
  );
  await dropHeldAnswers();
  files.clear();
  await saveHeldAnswers(null);
  FakeXhr.install();
  library.mockReset().mockResolvedValue({ canceled: true, assets: null });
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
    expect(screen.getByText("About you 3 of 8")).toBeTruthy();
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

  it("stays at the first question when the walk's last screen is left after the answers were started over", async () => {
    // The screen after the questions asks nothing: its Continue leads to the terms.
    await answered({ step: "prompts" });
    const release = holdTheQueue();
    await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await heading("Questions");
    await press("Continue");
    // Through every screen of the walk behind it, to the first screen.
    for (const title of [...BACK_TO_SEEKS.slice(1), ...BACK_TO_THE_NAME]) {
      await press("Back");
      await heading(title);
    }
    await press("Back");
    await press("Start over");
    await release();
    expect(held()).toBeNull();
    expect(files.size).toBe(0);
    expect(screen.getByText("About you 1 of 8")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Accept terms of use" })).toBeNull();
  });

  it("keeps nothing of an answer that still waited when the answers were started over", async () => {
    const { name, gender, postalCode } = WALKED;
    const { intent: _, ...fields } = WALKED.fields;
    store.set(HELD, JSON.stringify({ name, gender, postalCode, fields, at: Date.now() }));
    const release = holdTheQueue();
    await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await fireEvent.press(row("Men"));
    await press("Continue");
    // Its turn has not come, and the way back is open all the while.
    expect(screen.getByText("Looking for 1 of 2")).toBeTruthy();
    for (const title of BACK_TO_THE_NAME) {
      await press("Back");
      await heading(title);
    }
    await press("Back");
    await press("Start over");
    await release();
    expect(held()).toBeNull();
    expect(screen.getByText("About you 1 of 8")).toBeTruthy();
    expect(screen.getByLabelText("Name on your card").props.value).toBe("");
    await press("Back");
    expect(screen.getByRole("button", { name: "Get started" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start over" })).toBeNull();
  });
});

describe("SignInScreen: the questions before the bank (#863, ADR-010 §23)", () => {
  it("The first screen says what Kumpa is before anything is asked", async () => {
    await renderWithTheme(<SignInScreen />);
    expect(
      await screen.findByRole("heading", { name: "A more confident start to dating" }),
    ).toBeTruthy();
    expect(drawn()).toEqual([
      "A more confident start to dating",
      "English",
      "Suomi",
      "Svenska",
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
    // Stadi is chosen in Settings (the maintainer, 01/01/2027).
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

  it("has Finnish chosen for somebody who picked Stadi in Settings, and no Stadi to pick", async () => {
    await writePreference("locale", "fi-x-stadi");
    try {
      await renderWithTheme(<SignInScreen />);
      await waitFor(() => expect(checked("Suomi")).toBe(true));
      expect(screen.getAllByRole("radio")).toHaveLength(3);
      expect(screen.queryByText("Stadi")).toBeNull();
    } finally {
      await writePreference("locale", null);
    }
  });

  it("The questions before the bank are held on the phone and sent nowhere", async () => {
    const before = Date.now();
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      jest.spyOn(console, level).mockImplementation(() => undefined),
    );
    await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    // The terms next, saying why the bank is asked, with the one consent, not given yet.
    expect(
      screen.getByText(
        "To save your answers, accept the terms and verify your identity with your bank. This creates your account.",
      ),
    ).toBeTruthy();
    expect(consentOn()).toBe(false);
    noProblems();
    // Held in this phone's keychain only, the photos as files of the app's own, with the
    // time of the last answer.
    const photos = held()?.photos as { uri: string }[];
    expect(held()).toEqual({
      ...WALKED,
      photos,
      step: "terms",
      version: expect.any(Number),
      at: expect.any(Number),
    });
    expect(photos).toHaveLength(2);
    expect([...files.keys()].sort()).toEqual(photos.map((photo) => photo.uri).sort());
    expect(Number(held()?.at)).toBeGreaterThanOrEqual(before);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(FakeXhr.sent).toEqual([]);
    expect(currentSession()).toBeNull();
    const logged = JSON.stringify(logs.flatMap((log) => log.mock.calls));
    for (const answer of ["Aino", "00530", "casual", "maisteri", "Rye", "kumpa-held-photos"]) {
      expect(logged).not.toContain(answer);
    }
  });

  it("steps back from the bank to the terms, the photos and through the questions to the first screen", async () => {
    await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await agree();
    await press("Back");
    await heading(TERMS_TITLE);
    await press("Back");
    // The walk's last screen, and the photos still behind it.
    await heading("Questions");
    expect(screen.getByText("3 of 3 answered")).toBeTruthy();
    await press("Back");
    await heading("Your photos");
    expect(screen.getByLabelText("Photo 2 of 2")).toBeTruthy();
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
    await agree();
    expect(await backKey()).toBe(true);
    await heading(TERMS_TITLE);
    expect(await backKey()).toBe(true);
    await heading("Questions");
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
    await agree();
    await press("Back");
    await press("Back");
    await heading("Questions");
    expect(listen).not.toHaveBeenCalled();
  });

  it("goes on where the answers stop or the walk stood, and to the terms only once the walk was walked to its end", async () => {
    store.set(HELD, JSON.stringify({ name: "Aino", gender: "woman", at: Date.now() }));
    const view = await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    expect(await screen.findByText("About you 3 of 8")).toBeTruthy();
    expect(screen.getByText("How tall are you?")).toBeTruthy();
    await view.unmount();

    // One photo short: the photos' screen, which the walk stood on.
    const [one] = await twoPhotos();
    if (!one) throw new Error("no photo kept");
    await answered({ photos: [one], step: "photos" });
    const again = await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await heading("Your photos");
    expect(onwardDisabled()).toBe(true);
    await again.unmount();

    // Walked to its end, then a photo taken off on the way back from the terms: the photos, not the terms.
    await answered({ photos: [one] });
    const short = await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await heading("Your photos");
    expect(onwardDisabled()).toBe(true);
    await short.unmount();

    // Three questions answered and the app closed on their screen: that screen.
    await answered({ step: "prompts" });
    const words = await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    expect(await screen.findByText("Photos and words 2 of 2")).toBeTruthy();
    expect(onwardDisabled()).toBe(false);
    await words.unmount();

    // One question short of three, though the walk was walked to its end: the questions, not the terms.
    await answered({ prompts: WALKED.prompts.slice(1) });
    const two = await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await heading("Questions");
    expect(onwardDisabled()).toBe(true);
    await two.unmount();

    await answered();
    await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await heading(TERMS_TITLE);
  });

  // Options that left their lists on 01/01/2027 are read as no answer.
  it.each<[string, object, string]>([
    ["asked after the bank now: the terms", { drinking: "rarely", exercise: "daily" }, TERMS_TITLE],
    ["the walk asks: its screen", { languages: ["other"] }, "Which languages do you speak?"],
    ["beside one that is: the terms", { languages: ["fi", "other"] }, TERMS_TITLE],
  ])(
    "goes on from answers of an older app with one that is no longer offered, %s",
    async (_what, was, next) => {
      await answered();
      const before = held();
      store.set(HELD, JSON.stringify({ ...before, fields: { ...WALKED.fields, ...was } }));
      await renderWithTheme(<SignInScreen />);
      await press("Continue where you left off");
      await heading(next);
      expect(files.size).toBe(2);
    },
  );

  it("A walk the phone closed goes on from the screen it stood on", async () => {
    // As a phone closes the app under the photo picker: the two photos are held with
    // everything asked before them, and the walk had not left the photos' screen.
    await answered({ step: "photos", prompts: undefined });
    await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await heading("Your photos");
    expect(screen.getByLabelText("Photo 2 of 2")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove photo 2" })).toBeTruthy();
    expect(onwardDisabled()).toBe(false);
    await press("Continue");
    // The questions, and only then the terms: the voice answer and the few words about oneself come after the bank (#958).
    expect(await screen.findByText("Photos and words 2 of 2")).toBeTruthy();
    await answerThree();
    await press("Continue");
    await heading("That’s your profile");
    await press("Continue");
    await heading(TERMS_TITLE);
    expect(held()).toMatchObject({ step: "terms", prompts: WALKED.prompts });
    expect(held()?.photos).toHaveLength(2);
  });

  it("The consent for sensitive answers is asked once, with the terms", async () => {
    const { calls, order } = serve();
    const first = await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    expect(consentOn()).toBe(false);
    expect(agreeDisabled()).toBe(true);
    // Pressed all the same, the terms stay and no bank button shows.
    await press(AGREE);
    await heading(TERMS_TITLE);
    expect(screen.queryByRole("button", { name: "Sign in with your bank" })).toBeNull();
    await fireEvent.press(consent());
    expect(agreeDisabled()).toBe(false);
    await press(AGREE);
    await screen.findByRole("button", { name: "Sign in with your bank" });
    expect(held()).toMatchObject({ ...WALKED, specialCategory: CONSENTED });

    // The app closed behind the bank still has it, and asks it nowhere else.
    await press("Sign in with your bank");
    await waitFor(() => expect(sheet).toHaveBeenCalledTimes(1));
    await first.unmount();
    dropAgreements();
    await renderWithTheme(<SignInScreen code={CODE} />);
    await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
    // The terms went with the app, so the welcome step asks them, and once they are in the rest
    // is saved, the consent as it was given and by no question of its own.
    expect(order).toEqual(["POST /auth/exchange", "GET /onboarding", "dismissTo /"]);
    await agreeTo("terms", "en");
    await agreeTo("privacy", "en");
    await act(async () => saveWaitingAnswers());
    expect(order.slice(-SAVED.length)).toEqual(SAVED);
    expect(calls.find((call) => call.line === "POST /consents special_category")?.body).toEqual({
      kind: "special_category",
      version: SPECIAL,
      locale: "en",
    });
  });

  it("The consent for sensitive answers is given by whoever is at the phone", async () => {
    const appState = appStates();
    const first = await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await agree();
    // Left: the bank's button leads back to the terms.
    await appState("background");
    await appState("active");
    await press("Sign in with your bank");
    await heading(TERMS_TITLE);
    expect(consentOn()).toBe(false);
    expect(agreeDisabled()).toBe(true);
    await press(AGREE);
    expect(screen.queryByRole("button", { name: "Sign in with your bank" })).toBeNull();
    // Closed: the answers are there still, and the terms come next.
    await agree();
    await first.unmount();
    dropAgreements();
    await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await heading(TERMS_TITLE);
    expect(consentOn()).toBe(false);
    expect(agreeDisabled()).toBe(true);
    expect(sheet).not.toHaveBeenCalled();
    expect(held()).toMatchObject(WALKED);
    await toTheBrowser();
  });

  it("shows it as given to nobody once it went to a bank, the app left or not", async () => {
    const appState = appStates();
    await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await toTheBrowser();
    await appState("background");
    await appState("active");
    await press("Back");
    await heading(TERMS_TITLE);
    expect(consentOn()).toBe(false);
    expect(agreeDisabled()).toBe(true);
    // The attempt has it still, and nobody else's login does.
    expect(held()).toMatchObject({ specialCategory: CONSENTED, attempt: expect.any(String) });
  });

  it("asks for the consent again where somebody accepted the terms for an account since", async () => {
    await answered();
    await renderWithTheme(<SignInScreen />);
    await press("I already have an account");
    await heading(TERMS_TITLE);
    expect(screen.queryByLabelText(CONSENT)).toBeNull();
    await agree();
    await press("Back");
    await press("Continue where you left off");
    await heading(TERMS_TITLE);
    expect(consentOn()).toBe(false);
    expect(agreeDisabled()).toBe(true);
  });

  it("The consent for sensitive answers can be taken back before the bank", async () => {
    await answered();
    await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await agree();
    await press("Back");
    await heading(TERMS_TITLE);
    expect(consentOn()).toBe(true);
    await fireEvent.press(consent());
    await waitFor(() => expect(held()).not.toHaveProperty("specialCategory"));
    expect(held()).toMatchObject(WALKED);
    expect(agreeDisabled()).toBe(true);
    await press(AGREE);
    await heading(TERMS_TITLE);
    expect(screen.queryByRole("button", { name: "Sign in with your bank" })).toBeNull();
    await fireEvent.press(consent());
    await press(AGREE);
    expect(await screen.findByRole("button", { name: "Sign in with your bank" })).toBeTruthy();
    expect(held()).toMatchObject({ specialCategory: CONSENTED });
  });

  // An app from before 01/01/2027 kept the consent in memory alone, and one
  // from before the wording changed has the older one: neither is a consent to this text.
  it.each([
    ["none", undefined],
    ["one to an older wording", { version: "2026-10-1", locale: "en" }],
  ])(
    "asks the consent of somebody whose answers an older app held with %s, and opens no bank without it",
    async (_what, specialCategory) => {
      const { calls } = serve();
      await answered({ specialCategory: undefined });
      store.set(HELD, JSON.stringify({ ...held(), specialCategory }));
      const view = await renderWithTheme(<SignInScreen />);
      await press("Continue where you left off");
      await heading(TERMS_TITLE);
      expect(consentOn()).toBe(false);
      expect(agreeDisabled()).toBe(true);
      await toTheBrowser();
      await view.rerender(underProviders(<SignInScreen code={CODE} />));
      await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
      expect(
        calls
          .filter((call) => call.line === "POST /consents special_category")
          .map(({ body }) => body),
      ).toEqual([{ kind: "special_category", version: SPECIAL, locale: "en" }]);
    },
  );

  it("asks the consent with its switch off again once the terms were left without agreeing", async () => {
    await answered({ specialCategory: undefined });
    await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await heading(TERMS_TITLE);
    await fireEvent.press(consent());
    expect(consentOn()).toBe(true);
    // Back to the walk's last screen, and on to the terms again.
    await press("Back");
    await heading("Questions");
    await press("Continue");
    await heading("That’s your profile");
    await press("Continue");
    await heading(TERMS_TITLE);
    expect(consentOn()).toBe(false);
    expect(agreeDisabled()).toBe(true);
  });

  /** The bank's button holds its read of the held answers, which comes after the acceptances were looked at; the release. */
  const holdTheAnswersRead = () => {
    const [asked, turn] = [deferred<void>(), deferred<void>()];
    const read = SecureStore.getItemAsync as jest.Mock;
    const plain = read.getMockImplementation() as (...args: unknown[]) => Promise<unknown>;
    read.mockImplementation(async (...args: unknown[]) => {
      if (args[0] === HELD) {
        asked.resolve();
        await turn.promise;
      }
      return plain(...args);
    });
    putBack.push(() => read.mockImplementation(plain));
    return { asked: asked.promise, release: () => act(async () => turn.resolve()) };
  };

  it.each([
    ["somebody with an account", "I already have an account", false],
    ["a newcomer", "Continue where you left off", true],
  ])(
    "takes the acceptances of %s to the bank though the app was left while the keychain still waited",
    async (_who, way, newcomer) => {
      const { order } = serve();
      const appState = appStates();
      // On a phone that has no record of the terms.
      if (newcomer) await answered();
      const view = await renderWithTheme(<SignInScreen />);
      await press(way);
      await agree();
      // The bank's button waits for the keychain (#867); the app is left meanwhile and comes back.
      const keychain = holdTheAnswersRead();
      await press("Sign in with your bank");
      await keychain.asked;
      await appState("background");
      await appState("active");
      await keychain.release();
      await waitFor(() => expect(sheet).toHaveBeenCalledTimes(1));
      // What was agreed went with the attempt, and its exchange records it.
      await view.rerender(underProviders(<SignInScreen code={CODE} />));
      await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
      expect(order.slice(1)).toEqual([
        "POST /consents terms",
        "POST /consents privacy",
        ...(newcomer ? SAVED : []),
        "dismissTo /",
      ]);
    },
  );

  // Whoever comes back to the app gives the acceptances (#418, #681).
  it("asks for the terms again when the app was left while their button still waited for the keychain", async () => {
    const appState = appStates();
    await answered({ specialCategory: undefined });
    await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await heading(TERMS_TITLE);
    await fireEvent.press(consent());
    const keychain = holdTheAnswersRead();
    await press(AGREE);
    await keychain.asked;
    await appState("background");
    await appState("active");
    await keychain.release();
    await heading("Identification");
    await press("Sign in with your bank");
    await heading(TERMS_TITLE);
    expect(sheet).not.toHaveBeenCalled();
  });

  it("shows nothing of answers a refusal that lasts removed while the bank's button still waited", async () => {
    await answered();
    const view = await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await agree();
    // An earlier login of this phone's still has its answer to come.
    await aLogin();
    // The button's second read of the answers, as the keychain gave it before the removal, waits its turn.
    const [asked, turn] = [deferred<void>(), deferred<void>()];
    const read = SecureStore.getItemAsync as jest.Mock;
    const plain = read.getMockImplementation() as (...args: unknown[]) => Promise<unknown>;
    let reads = 0;
    read.mockImplementation(async (...args: unknown[]) => {
      if (args[0] !== HELD) return plain(...args);
      reads += 1;
      if (reads !== 2) return plain(...args);
      const then = await plain(...args);
      asked.resolve();
      await turn.promise;
      return then;
    });
    putBack.push(() => read.mockImplementation(plain));
    await press("Sign in with your bank");
    await asked.promise;
    // A link with a refusal that lasts reaches the same screen meanwhile.
    await view.rerender(underProviders(<SignInScreen error="auth_under_18" />));
    await screen.findByText(/Kumpa is for adults/);
    await waitFor(() => expect(store.has(HELD)).toBe(false));
    await act(async () => turn.resolve());
    // The refusal stands, and the terms do not come up over it for answers that are gone.
    expect(screen.getByText(/Kumpa is for adults/)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: TERMS_TITLE })).toBeNull();
    expect(store.has(HELD)).toBe(false);
    expect(files.size).toBe(0);
    // Nothing of the answers is on the way back: the walk opens empty, and the first screen has nothing to go on from.
    await press("Back");
    await heading(TERMS_TITLE);
    await press("Back");
    expect((await screen.findByLabelText("Name on your card")).props.value).toBe("");
    await press("Back");
    expect(await screen.findByRole("button", { name: "Get started" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Continue where you left off" })).toBeNull();
  });

  // The bank's return opens a screen of its own (`/auth`) over the first one,
  // which stays mounted; the consent is one for both.
  describe("the consent on the bank's return screen and the one under it", () => {
    type Refusal = { error?: string; code?: string };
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
      const consent = () => of.getByLabelText(CONSENT);
      const backTo = async (...shown: string[]) => {
        for (const title of shown) {
          fireEvent.press(of.getByRole("button", { name: "Back" }));
          await of.findByRole("heading", { name: title });
        }
      };
      return {
        /** From the bank's screen back to the terms. */
        toTerms: async () => {
          await of.findByRole("heading", { name: "Identification" });
          await backTo(TERMS_TITLE);
        },
        /** From the terms back to whom one seeks: the questions, the photos and what one is here for. */
        toSeeks: () => backTo(...BACK_TO_SEEKS),
        consent,
        agreed: () => consent().props.accessibilityState?.checked,
        agreeDisabled: () =>
          of.getByRole("button", { name: AGREE }).props.accessibilityState?.disabled,
      };
    };

    /** The walk walked to its end, then the bank, which came back with `refusal` and no session. */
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
    ])(
      "is asked for again on both after %s, which ended the terms it was given with",
      async (_what, refusal) => {
        serve({
          exchange: () => json({ error: { code: "x", message: "x", requestId: "r" } }, 500),
        });
        await backFromTheBank(refusal);
        for (const id of ["return", "under"] as const) {
          await on(id).toTerms();
          expect(on(id).agreed()).toBe(false);
          expect(on(id).agreeDisabled()).toBe(true);
        }
      },
    );

    describe("started over from on the return screen, with one new answer", () => {
      /** The next person: starts over on the return screen, gives a name, and goes back to the screen under it. */
      async function startOver(view: Awaited<ReturnType<typeof renderWithTheme>>) {
        const of = within(screen.getByTestId("return"));
        await on("return").toTerms();
        await on("return").toSeeks();
        for (const shown of BACK_TO_THE_NAME) {
          await fireEvent.press(of.getByRole("button", { name: "Back" }));
          await of.findByRole("heading", { name: shown });
        }
        await fireEvent.press(of.getByRole("button", { name: "Back" }));
        await fireEvent.press(await of.findByRole("button", { name: "Start over" }));
        await fireEvent.changeText(await of.findByLabelText("Name on your card"), "Eino");
        await fireEvent.press(of.getByRole("button", { name: "Continue" }));
        await of.findByRole("heading", { name: "How do you describe yourself?" });
        await view.rerender(underProviders(both(null)));
        await act(async () => focus());
      }

      it("shows nothing of the last person's on the bank's screen under it", async () => {
        serve();
        const view = await backFromTheBank({ error: "auth_cancelled" });
        await startOver(view);
        // Back from the bank and the terms, the walk opens where the new person's stands.
        await on("under").toTerms();
        await press("Back");
        await heading("How do you describe yourself?");
        expect(checked("Woman")).toBe(false);
        expect(files.size).toBe(0);
        await press("Back");
        expect((await screen.findByLabelText("Name on your card")).props.value).toBe("Eino");
        // Nor is their consent, or anything else the last person said, down to whom they seek.
        expect(held()).not.toHaveProperty("specialCategory");
        await press("Continue");
        await fireEvent.press(row("Man"));
        await press("Continue");
        await heading("How tall are you?");
        await press("Continue");
        await heading("Where do you live?");
        expect(screen.getByLabelText("Postal code").props.value).toBe("");
        await fireEvent.changeText(screen.getByLabelText("Postal code"), "00530");
        await press("Continue");
        await heading("Education");
        expect(checked("Master's or YAMK")).toBe(false);
        await fireEvent.press(row("Doctorate"));
        await press("Continue");
        await heading("Which languages do you speak?");
        expect(checked("Finnish")).toBe(false);
        await fireEvent.press(row("Swedish"));
        await press("Continue");
        await heading("Kids");
        expect(checked("No kids")).toBe(false);
        await fireEvent.press(row("No kids"));
        await fireEvent.press(row("Want kids"));
        await press("Continue");
        await heading("Smoking and nicotine");
        expect(checked("Never")).toBe(false);
        await fireEvent.press(row("Never"));
        await press("Continue");
        await heading("Nice to meet you");
        await press("Continue");
        await heading("Who are you looking for?");
        expect(checked("Men")).toBe(false);
      }, 20_000);

      it("leaves the last person's question under it for the first screen, which goes on from the new answer", async () => {
        serve();
        const view = await renderWithTheme(both(null));
        await walkTheQuestions();
        await toTheBrowser();
        await on("under").toTerms();
        await on("under").toSeeks();
        await view.rerender(underProviders(both({ error: "auth_cancelled" })));
        await within(screen.getByTestId("return")).findByText("Couldn’t sign in");
        await startOver(view);
        await press("Continue where you left off");
        expect(await screen.findByText("About you 2 of 8")).toBeTruthy();
        expect(checked("Woman")).toBe(false);
      }, 20_000);
    });

    it("is off on the terms already open under it, once taken back on the return screen", async () => {
      serve();
      const view = await renderWithTheme(both(null));
      await walkTheQuestions();
      await toTheBrowser();
      await on("under").toTerms();
      await view.rerender(underProviders(both({ error: "auth_cancelled" })));
      await within(screen.getByTestId("return")).findByText("Couldn’t sign in");
      await on("return").toTerms();
      // Asked for again there, it is given and taken back.
      await fireEvent.press(on("return").consent());
      await fireEvent.press(on("return").consent());
      await waitFor(() => expect(held()).not.toHaveProperty("specialCategory"));
      await view.rerender(underProviders(both(null)));
      await act(async () => focus());
      // Agreed to from here it would be given again, by nobody's press of its switch.
      expect(on("under").agreed()).toBe(false);
      expect(on("under").agreeDisabled()).toBe(true);
    });

    it("is off on the screen under it once turned off on the return screen", async () => {
      serve();
      const view = await backFromTheBank({ error: "auth_cancelled" });
      await on("return").toTerms();
      // Asked for again there, it is given and taken back.
      await fireEvent.press(on("return").consent());
      await fireEvent.press(on("return").consent());
      await waitFor(() => expect(held()).not.toHaveProperty("specialCategory"));
      await view.rerender(underProviders(both(null)));
      await act(async () => focus());
      await on("under").toTerms();
      expect(on("under").agreed()).toBe(false);
      expect(on("under").agreeDisabled()).toBe(true);
    });

    it("opens no bank from the screen under it with the terms somebody accepted for an account over it", async () => {
      serve();
      const view = await backFromTheBank({ error: "auth_cancelled" });
      // Whoever comes next signs in to an account on the screen on top, and turns back before the bank.
      holdAgreements({ locale: "en", sensitive: false });
      await view.rerender(underProviders(both(null)));
      await act(async () => focus());
      const opened = sheet.mock.calls.length;
      await press("Sign in with your bank");
      await heading(TERMS_TITLE);
      expect(consentOn()).toBe(false);
      expect(sheet).toHaveBeenCalledTimes(opened);
    });

    it("opens no bank from the screen under it once taken back on the return screen, with the terms still accepted", async () => {
      serve();
      const view = await backFromTheBank({ error: "auth_cancelled" });
      await on("return").toTerms();
      await fireEvent.press(on("return").consent());
      await fireEvent.press(
        within(screen.getByTestId("return")).getByRole("button", { name: AGREE }),
      );
      await on("return").toTerms();
      await fireEvent.press(on("return").consent());
      await waitFor(() => expect(held()).not.toHaveProperty("specialCategory"));
      await view.rerender(underProviders(both(null)));
      await act(async () => focus());
      const opened = sheet.mock.calls.length;
      await press("Sign in with your bank");
      await heading(TERMS_TITLE);
      expect(consentOn()).toBe(false);
      expect(sheet).toHaveBeenCalledTimes(opened);
    });
  });

  // The person who answered closed the bank's page, and the phone passes on.
  describe("one person's answers and the next person on the phone", () => {
    const backThrough = async (titles: string[]) => {
      for (const shown of titles) {
        await press("Back");
        await heading(shown);
      }
    };
    /** From the bank's screen back through the terms and the questions to the first screen. */
    const toTheFirstScreen = async () => {
      await backThrough([TERMS_TITLE, ...BACK_TO_SEEKS, ...BACK_TO_THE_NAME]);
      await press("Back");
      await screen.findByRole("button", { name: "I already have an account" });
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
      await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
      expect(order).toEqual([
        "POST /auth/exchange",
        "POST /consents terms",
        "POST /consents privacy",
        "dismissTo /",
      ]);
      expect(store.has(HELD)).toBe(false);
      // Nor do the first person's photos wait for anybody's account.
      expect(files.size).toBe(0);
    });

    it("gives them none either when the app was closed in between, on a phone that knows the terms", async () => {
      store.set(AGREED, "true");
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
      await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
      expect(order).toEqual(["POST /auth/exchange", "dismissTo /"]);
    });

    it("still offers to go on from them, and asks for the consent again", async () => {
      store.set(AGREED, "true");
      await answered();
      await renderWithTheme(<SignInScreen />);
      await press("I already have an account");
      await press("Sign in with your bank");
      await waitFor(() => expect(sheet).toHaveBeenCalledTimes(1));
      await press("Back");
      await press("Continue where you left off");
      // The walk was walked to its end, so the terms come next.
      await heading(TERMS_TITLE);
      expect(consentOn()).toBe(false);
      expect(held()).toMatchObject({ ...WALKED, step: "terms" });
      expect(files.size).toBe(2);
    });

    it("withdraws the consent an attempt carries when its switch is turned off", async () => {
      const { order } = serve();
      const view = await renderWithTheme(<SignInScreen />);
      await walkTheQuestions();
      await toTheBrowser();
      await press("Back");
      await heading(TERMS_TITLE);
      // It is that attempt's, and not shown as given to whoever is here now: given, and taken back.
      expect(consentOn()).toBe(false);
      await fireEvent.press(consent());
      await fireEvent.press(consent());
      await waitFor(() => expect(held()).not.toHaveProperty("specialCategory"));
      // The page was still open in the phone's browser, and its code comes after all.
      await view.rerender(underProviders(<SignInScreen code={CODE} />));
      await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
      expect(order).not.toContain("POST /consents special_category");
      // Whom one seeks is not saved without the consent.
      expect(order).not.toContain("PUT /preferences");
      expect(order).toContain("PUT /account/home");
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
      await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
      expect(order.slice(-SAVED.length - 1, -1)).toEqual(SAVED);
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
      await screen.findByText("About you 2 of 8");
      // Still held: the screen stays where it is.
      await back(appState);
      expect(screen.getByText("About you 2 of 8")).toBeTruthy();
      // The bank's screen over this one removed them, or their thirty days ran out.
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
      expect(await screen.findByText("About you 3 of 8")).toBeTruthy();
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
    expect(await screen.findByText("About you 1 of 8")).toBeTruthy();
    expect(screen.getByLabelText("Name on your card").props.value).toBe("");
    await waitFor(() => expect(store.has(HELD)).toBe(false));
    expect(files.size).toBe(0);
  });

  it("starts over with nothing of the last person's: the terms are asked again", async () => {
    const view = await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await agree();
    await view.unmount();
    // The next person on the phone.
    await renderWithTheme(<SignInScreen />);
    await press("Start over");
    await screen.findByText("About you 1 of 8");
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
    // Removed by the screen's own read, behind what it already shows (#867).
    await waitFor(() => expect(store.has(HELD)).toBe(false));
  });

  it("keeps no photo on a phone that opens with nothing held, and leaves one alone as the bank comes back", async () => {
    // Left by an app the system ended between the bank and the upload.
    await twoPhotos();
    await aLogin();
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
    // Walked in this run as the walk's own tests do, the questions that can wait too, and
    // the neighbourhood chosen for the card.
    const fields = { ...WALKED.fields, religion: "agnostic" as const };
    await answered({ fields, bio: "I bake.", showArea: true });
    const kept = ((held()?.photos ?? []) as { uri: string }[]).map((photo) => photo.uri);
    const view = await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    const challenge = await toTheBrowser();
    // Bound to this attempt, so only its exchange saves them.
    expect(held()).toMatchObject({
      name: "Aino",
      postalCode: "00530",
      specialCategory: CONSENTED,
      attempt: challenge,
    });
    await view.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
    // All before the screen goes home: onboarding then finds them saved and asks the rest.
    expect(order).toEqual([
      "POST /auth/exchange",
      "POST /consents terms",
      "POST /consents privacy",
      ...SAVED,
      "dismissTo /",
    ]);
    const sent = (line: string) => calls.find((call) => call.line === line);
    expect(sent("PUT /profile")?.body).toMatchObject({
      displayName: "Aino",
      fields,
      prompts: WALKED.prompts,
      bio: "I bake.",
    });
    expect(sent("PUT /account/gender")?.body).toEqual({ gender: "woman" });
    expect(sent("POST /consents special_category")?.body).toEqual({
      kind: "special_category",
      version: SPECIAL,
      locale: "en",
    });
    // The ages are the account's own already, and asked after the bank (#958).
    expect(sent("PUT /preferences")?.body).toEqual({ seeks: ["man"] });
    expect(sent("PUT /account/home")?.body).toEqual({ postalCode: "00530", showArea: true });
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
      await answered();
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
      await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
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
        await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
        expect(calls.map((call) => call.line)).toEqual(["POST /auth/exchange", ...sent]);
      },
    );

    it("goes on after fifteen seconds when a save does not answer, and the rest is saved once it does (#922)", async () => {
      const { calls } = serve();
      const go = holdTheAnswerTo("PUT /preferences");
      await answered();
      const view = await renderWithTheme(<SignInScreen />);
      await press("Continue where you left off");
      await toTheBrowser();
      jest.useFakeTimers({ doNotFake: ["performance", "setImmediate", "nextTick"] });
      try {
        const pass = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));
        await view.rerender(underProviders(<SignInScreen code={CODE} />));
        await pass(14_000);
        expect(calls.at(-1)?.line).toBe("PUT /preferences");
        expect(router.dismissTo).not.toHaveBeenCalled();
        await pass(1_000);
        expect(router.dismissTo).toHaveBeenCalledWith("/");
        expect(calls.at(-1)?.line).toBe("PUT /preferences");
        await go();
        await pass(100);
        expect(calls.at(-1)?.line).toBe("PUT /profile");
      } finally {
        jest.useRealTimers();
      }
    });

    it("sends nothing at all when the keychain says what was held only after the change", async () => {
      const { calls } = serve();
      const voice = {
        uri: "file:///cache/kumpa-voice/1-1.wav",
        question: "worst_joke",
        durationMs: 4200,
      } as const;
      files.set(voice.uri, "sound");
      await answered({ voice });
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
      // The next person's own recording, held meanwhile, is theirs to keep.
      const theirs = "file:///cache/kumpa-voice/2-1.wav";
      files.set(theirs, "sound");
      await act(async () => turn.resolve());
      await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
      expect(calls.map((call) => call.line)).toEqual(["POST /auth/exchange"]);
      expect([...files.keys()]).toEqual([theirs]);
    });

    // The person is signed in from the exchange on, so a swipe back from
    // "Signing you in…" leads through home to onboarding, before the sign-in
    // has handed over what the phone held. The photos were deleted there (#898).
    describe("onboarding opened while the first acceptance is still without an answer", () => {
      const TAKEN = {
        status: 201,
        body: JSON.stringify({
          id: "0b7c9d1e-2f3a-4b5c-8d6e-7f8091a2b3c5",
          blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
          width: 1600,
          height: 1200,
          state: "pending",
          rejectionReason: null,
          appealable: false,
          position: 0,
          createdAt: "2026-11-19T10:00:00.000Z",
          caption: null,
          hidden: false,
        }),
      };
      const wentUp = () =>
        FakeXhr.sent.map((request) => [
          request.headers.authorization,
          partsOf(request).find((part) => typeof part.uri === "string")?.uri,
        ]);
      const photosOf = (answers: Record<string, unknown> | null) =>
        ((answers?.photos ?? []) as { uri: string }[]).map((photo) => photo.uri);

      it("keeps the person's photos, and sends them to their account once it is in", async () => {
        const { calls } = serve();
        const go = holdTheAnswerTo("POST /consents terms");
        await answered();
        const photos = photosOf(held());
        FakeXhr.answers = [TAKEN];
        const view = await renderWithTheme(<SignInScreen />);
        await press("Continue where you left off");
        await toTheBrowser();
        await view.rerender(underProviders(<SignInScreen code={CODE} />));
        await waitFor(() => expect(calls.at(-1)?.line).toBe("POST /consents terms"));
        await view.unmount();
        await renderWithTheme(<OnboardingScreen />);
        await waitFor(() => expect(calls.map((call) => call.line)).toContain("GET /onboarding"));
        await act(async () => new Promise<void>((done) => setImmediate(done)));
        expect([...files.keys()]).toEqual(photos);
        expect(FakeXhr.sent).toEqual([]);

        await go();
        await waitFor(() => expect(FakeXhr.sent).toHaveLength(2));
        await waitFor(() => expect(files.size).toBe(0));
        expect(wentUp()).toEqual(photos.map((uri) => [`Bearer ${tokens.accessToken}`, uri]));
        // The answers went too, and the screen that has gone changes nothing for the one that is up.
        expect(calls.map((call) => call.line)).toContain("PUT /profile");
        expect(router.dismissTo).not.toHaveBeenCalledWith("/");
      });

      it("sends the next person theirs alone, and none of the first's", async () => {
        const { calls, go } = await signingIn("POST /consents terms");
        const theFirsts = [...files.keys()];
        expect(theFirsts).toHaveLength(2);
        await screen.unmount();
        // Signed out, and somebody else has come in with two photos of their own.
        await clearSession();
        const theirs = await twoPhotos();
        await saveSession(NEXT);
        await saveHeldAnswers({ photos: theirs, at: Date.now() });
        FakeXhr.answers = [TAKEN];
        await renderWithTheme(<OnboardingScreen />);
        await go();
        // Their terms, which the API of this test counts for one account alone.
        if (screen.queryByRole("heading", { name: TERMS_TITLE })) await press(AGREE);
        await waitFor(() => expect(FakeXhr.sent).toHaveLength(2));
        await waitFor(() => expect(files.size).toBe(0));
        expect(wentUp()).toEqual(theirs.map(({ uri }) => [`Bearer ${NEXT.accessToken}`, uri]));
        expect(calls.filter((call) => call.line === "PUT /profile")).toEqual([]);
        expect(router.dismissTo).not.toHaveBeenCalledWith("/");
      });
    });

    it("keeps photos on their way on a first screen that opens with nothing held, until a sign-out", async () => {
      const { go } = await signingIn("POST /consents terms");
      await waitFor(() => expect(store.has(HELD)).toBe(false));
      await screen.unmount();
      const first = await renderWithTheme(<SignInScreen />);
      await screen.findByRole("button", { name: "Get started" });
      expect(files.size).toBe(2);
      await first.unmount();
      await act(() => clearSession());
      await renderWithTheme(<SignInScreen />);
      await screen.findByRole("button", { name: "Get started" });
      expect(files.size).toBe(0);
      await go();
    });

    it("removes the photos of a sign-in that ended before the keychain had answered, and leaves the next person's", async () => {
      serve();
      await answered();
      const view = await renderWithTheme(<SignInScreen />);
      await press("Continue where you left off");
      await toTheBrowser();
      // The keychain's own answer, given only once the session is over.
      const turn = deferred<void>();
      const get = SecureStore.getItemAsync as jest.Mock;
      const read = get.getMockImplementation() as (key: string) => Promise<string | null>;
      let asked = false;
      get.mockImplementation(async (key: string) => {
        const then = await read(key);
        if (key === HELD && !asked) {
          asked = true;
          await turn.promise;
        }
        return then;
      });
      putBack.push(() => get.mockImplementation(read));
      await view.rerender(underProviders(<SignInScreen code={CODE} />));
      await waitFor(() => expect(asked).toBe(true));
      // Somebody opens onboarding meanwhile: whose the photos are is not known yet.
      expect(files.size).toBe(2);
      await act(() => clearSession());
      const theirs = await twoPhotos();
      expect(files.size).toBe(4);
      await act(async () => turn.resolve());
      await waitFor(() => expect(files.size).toBe(2));
      expect([...files.keys()]).toEqual(theirs.map((photo) => photo.uri));
    });

    it("takes its answers off the phone at once, and none of the next person's", async () => {
      const { go } = await signingIn("POST /consents terms");
      await waitFor(() => expect(store.has(HELD)).toBe(false));
      await act(async () => {
        await clearSession();
        await holdAnswers({ name: "Iida" });
      });
      await go();
      await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
      expect(held()).toMatchObject({ name: "Iida" });
    });
  });

  describe("what nobody has to answer, after the bank (#958)", () => {
    const AFTER = "kuutti.preference.afterBank";

    it("waits for the account the bank login made, from its first screen", async () => {
      serve();
      await answered();
      const view = await renderWithTheme(<SignInScreen />);
      await press("Continue where you left off");
      await toTheBrowser();
      expect(store.has(AFTER)).toBe(false);
      await view.rerender(underProviders(<SignInScreen code={CODE} />));
      await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
      expect(store.get(AFTER)).toBe(`${tokens.sessionId} start`);
      expect(await afterAt()).toBe("start");
    });

    it("waits for one that brought no answers too", async () => {
      serve();
      aLogin();
      await renderWithTheme(<SignInScreen code={CODE} />);
      await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
      expect(await afterAt()).toBe("start");
    });

    it.each(["resumed", "unpaused"])(
      "is never asked of somebody who comes back: %s",
      async (outcome) => {
        serve({ exchange: () => json({ ...tokens, outcome }), name: "Aino" });
        aLogin();
        await renderWithTheme(<SignInScreen code={CODE} />);
        await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
        expect(store.has(AFTER)).toBe(false);
        expect(await afterAt()).toBeNull();
      },
    );
  });

  it("saves the word given after a non-binary gender with the name", async () => {
    const { calls } = serve();
    const fields = { ...WALKED.fields, identityLabel: ["agender" as const] };
    await answered({ gender: "non_binary", fields });
    const again = await renderWithTheme(<SignInScreen />);
    await press("Continue where you left off");
    await toTheBrowser();
    await again.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
    const sent = (line: string) => calls.find((call) => call.line === line);
    expect(sent("PUT /profile")?.body).toMatchObject({
      displayName: "Aino",
      fields,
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
    await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
    expect(order).toEqual(["POST /auth/exchange", "dismissTo /"]);
    // And they are gone, the photos too: the phone has an account signed in now.
    expect(store.has(HELD)).toBe(false);
    expect(takeHeldPhotos()).toEqual([]);
    expect(files.size).toBe(0);
  });

  it("saves nothing held when somebody with an account signs in on this phone", async () => {
    store.set(AGREED, "true");
    store.set(HELD, JSON.stringify({ ...WALKED, at: Date.now() }));
    const { order } = serve();
    const view = await renderWithTheme(<SignInScreen />);
    await press("I already have an account");
    await press("Sign in with your bank");
    await waitFor(() => expect(sheet).toHaveBeenCalledTimes(1));
    // Not carried into this attempt: they are somebody's who never signed in.
    expect(held()).not.toHaveProperty("attempt");
    await view.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
    expect(order).toEqual(["POST /auth/exchange", "dismissTo /"]);
    expect(store.has(HELD)).toBe(false);
  });

  // They answered everything and had an account all along (the maintainer, 01/01/2027).
  describe("somebody with a profile who answered the questions anyway", () => {
    const TITLE = "You already have a profile";
    /** Everything answered, and a bank login that comes back to an account with `name` on it. */
    async function signedIn(outcome: string, name = "Iida") {
      const api = serve({ name, exchange: () => json({ ...tokens, outcome }) });
      await answered();
      const view = await renderWithTheme(<SignInScreen />);
      await press("Continue where you left off");
      await toTheBrowser();
      await view.rerender(underProviders(<SignInScreen code={CODE} />));
      return api;
    }

    it.each(["resumed", "unpaused"])(
      "is told that it was kept, and what the account lacked is filled in: %s",
      async (outcome) => {
        const { order, account } = await signedIn(outcome);
        await heading(TITLE);
        expect(drawn()).toEqual([
          TITLE,
          "We kept it as it was. Your new answers were added only where something was missing.",
          "Continue",
          "Your profile",
        ]);
        noProblems();
        // A name on the account already: the one held is not written over it.
        expect(account.name).toBe("Iida");
        expect(account.fields).toEqual(WALKED.fields);
        expect(order).toContain("PUT /account/gender");
        // Said before home, which waits for the person's word.
        expect(router.dismissTo).not.toHaveBeenCalled();
        await press("Continue");
        expect(router.dismissTo.mock.calls).toEqual([["/"]]);
        expect(router.push).not.toHaveBeenCalled();
        // Onboarding, opened for what may still be missing, is no newcomer's.
        expect(takeArrival()).toBe(false);
        expect(await afterAt()).toBeNull();
      },
    );

    it("goes to their profile over home, so that its arrow has somewhere to go back to", async () => {
      const { order } = await signedIn("resumed");
      router.push.mockImplementation((to: string) => order.push(`push ${to}`));
      await heading(TITLE);
      await press("Your profile");
      expect(order.slice(-2)).toEqual(["dismissTo /", "push /profile"]);
    });

    it("goes home by Android's back key, and never back to the questions", async () => {
      jest.replaceProperty(Platform, "OS", "android");
      const keys: (() => unknown)[] = [];
      jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, listener) => {
        keys.push(listener as () => unknown);
        return { remove: () => void keys.splice(keys.indexOf(listener as () => unknown), 1) };
      });
      await signedIn("resumed");
      await heading(TITLE);
      await act(async () => expect(keys.at(-1)?.()).toBe(true));
      expect(router.dismissTo.mock.calls).toEqual([["/"]]);
    });

    it.each([
      ["fi-FI", "Sinulla on jo profiili", ["Jatka", "Profiilisi"]],
      ["sv-FI", "Du har redan en profil", ["Fortsätt", "Din profil"]],
    ])("is told in the phone's language: %s", async (languageTag, title, ways) => {
      serve({ name: "Iida", exchange: () => json({ ...tokens, outcome: "resumed" }) });
      await answered();
      const verifier = "e".repeat(64);
      await bindHeldAnswers(challengeOf(verifier));
      await markLoginStarted(verifier);
      (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
      try {
        await renderWithTheme(<SignInScreen code={CODE} />);
        await heading(title);
        expect(drawn().slice(-2)).toEqual(ways);
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });

    it.each([
      ["somebody back to an account with no name on it", "resumed", ""],
      ["a new account, which has none of its own", "created", ""],
    ])("is not said to %s", async (_who, outcome, name) => {
      await signedIn(outcome, name);
      await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
      expect(screen.queryByRole("heading", { name: TITLE })).toBeNull();
      expect(takeArrival()).toBe(true);
    });
  });

  // The phone asks for no friend's code any more, and the API drops the open
  // ones (the maintainer, 01/01/2027): what an older app kept is no answer.
  it("leaves an invitation code an older app held where it is, and sends it nowhere", async () => {
    const CODE_KEPT = "ABCDEFGHJK";
    const KEY = "kuutti.preference.invitationCode";
    store.set(KEY, CODE_KEPT);
    try {
      const { calls, order } = serve();
      const view = await renderWithTheme(<SignInScreen />);
      await walkTheQuestions();
      expect(JSON.stringify(held())).not.toContain(CODE_KEPT);
      await toTheBrowser();
      await view.rerender(underProviders(<SignInScreen code={CODE} />));
      await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
      expect(order.slice(-SAVED.length - 1, -1)).toEqual(SAVED);
      expect(JSON.stringify(calls)).not.toContain(CODE_KEPT);
      expect(calls.filter(({ line }) => line.includes("invitation"))).toEqual([]);
      expect(store.get(KEY)).toBe(CODE_KEPT);
    } finally {
      store.delete(KEY);
    }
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
    await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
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

  // Anybody can write such a link, and a tap on it opened this screen: it took
  // the answers and the photos of somebody still on the questions (#899).
  describe("a refusal's link with no bank login of this phone's under way", () => {
    const NOT_REQUESTED = "This sign-in link was not requested from this phone.";
    /** What the phone holds for a newcomer: the answers, the photos, and in memory the acceptances. */
    const all = () => [held(), files.size, heldAgreements()] as const;

    it("A refusal's link nobody here asked for changes nothing", async () => {
      const first = await renderWithTheme(<SignInScreen />);
      await walkTheQuestions();
      await agree();
      const before = all();
      expect(before).toEqual([
        expect.objectContaining({ name: "Aino", postalCode: "00530" }),
        2,
        { locale: "en", sensitive: true },
      ]);
      await first.unmount();
      // The link opens a screen of its own (`/auth`).
      const link = await renderWithTheme(<SignInScreen error="auth_banned" reason="harassment" />);
      expect(await screen.findByText(NOT_REQUESTED)).toBeTruthy();
      // Nor is it taken for the word of anybody at Kumpa.
      expect(screen.queryByText("This person may not use Kumpa.")).toBeNull();
      expect(screen.queryByText("Why: Harassment.")).toBeNull();
      expect(all()).toEqual(before);
      // Its ways on lead to the first screen, which still offers to go on.
      await press("Try again");
      expect(
        await screen.findByRole("button", { name: "Continue where you left off" }),
      ).toBeTruthy();
      expect(all()).toEqual(before);
      // The bank opens with them, and all is saved.
      await link.unmount();
      const { order } = serve();
      const view = await renderWithTheme(<SignInScreen />);
      await press("Continue where you left off");
      await toTheBrowser();
      await view.rerender(underProviders(<SignInScreen code={CODE} />));
      await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
      expect(order.slice(-SAVED.length - 1, -1)).toEqual(SAVED);
    });

    it.each([
      ["auth_under_18"],
      ["auth_banned"],
      ["auth_suspended"],
      ["auth_cooldown"],
      ["auth_cancelled"],
      ["auth_state_mismatch"],
      ["something_else"],
    ])("keeps the answers and the photos on the screen that gets one, %s", async (error) => {
      await answered();
      const view = await renderWithTheme(<SignInScreen />);
      await press("Continue where you left off");
      await heading(TERMS_TITLE);
      const before = all();
      await view.rerender(underProviders(<SignInScreen error={error} />));
      expect(await screen.findByText(NOT_REQUESTED)).toBeTruthy();
      await act(async () => new Promise<void>((done) => setImmediate(done)));
      expect(all()).toEqual(before);
      expect(files.size).toBe(2);
    });

    it.each([
      ["Back", "a refusal", { error: "auth_under_18" }],
      ["Try again", "a refusal", { error: "auth_under_18" }],
      ["Back", "a code", { code: CODE }],
      ["Try again", "a code", { code: CODE }],
    ])(
      "leads from it by %s to the first screen, whoever's the answers of an older login are: %s's link",
      async (way, _what, link) => {
        // Tied to a login cancelled some days ago, perhaps another person's.
        store.set(HELD, JSON.stringify({ ...WALKED, at: Date.now(), attempt: "a".repeat(43) }));
        const before = store.get(HELD);
        await renderWithTheme(<SignInScreen {...link} />);
        expect(await screen.findByText(NOT_REQUESTED)).toBeTruthy();
        await press(way);
        expect(
          await screen.findByRole("button", { name: "Continue where you left off" }),
        ).toBeTruthy();
        expect(screen.getByRole("button", { name: "I already have an account" })).toBeTruthy();
        expect(screen.getByRole("button", { name: "Start over" })).toBeTruthy();
        expect(store.get(HELD)).toBe(before);
      },
    );

    it("opens the bank from it on a phone that holds nothing and has recorded the terms", async () => {
      await writePreference("agreedVersions", "true");
      await renderWithTheme(<SignInScreen error="auth_cancelled" />);
      expect(await screen.findByText(NOT_REQUESTED)).toBeTruthy();
      await press("Try again");
      await waitFor(() => expect(sheet).toHaveBeenCalledTimes(1));
    });

    it("keeps them when the login it could have answered was started more than ten minutes ago", async () => {
      await answered();
      await markLoginStarted("e".repeat(64), Date.now() - 11 * 60 * 1000);
      await renderWithTheme(<SignInScreen error="auth_under_18" />);
      expect(await screen.findByText(NOT_REQUESTED)).toBeTruthy();
      expect(held()).toMatchObject({ name: "Aino" });
      expect(files.size).toBe(2);
    });

    it("does not tell somebody who was longer at the bank than a login lives that they never asked", async () => {
      await answered();
      const before = all();
      await markLoginStarted("e".repeat(64), Date.now() - 11 * 60 * 1000);
      await renderWithTheme(<SignInScreen error="auth_state_mismatch" />);
      // The title alone, as for any attempt that ran out (#581), and nothing ended.
      expect(await screen.findByText("Couldn’t sign in")).toBeTruthy();
      expect(screen.queryByText(NOT_REQUESTED)).toBeNull();
      expect(all()).toEqual(before);
      await press("Try again");
      expect(
        await screen.findByRole("button", { name: "Continue where you left off" }),
      ).toBeTruthy();
    });

    it("ends nothing of a sign-in whose code is with the API, which saves what it brought", async () => {
      const answer = deferred<Response>();
      const { order } = serve({ exchange: () => answer.promise });
      const view = await renderWithTheme(<SignInScreen />);
      await walkTheQuestions();
      await toTheBrowser();
      await view.rerender(underProviders(<SignInScreen code={CODE} />));
      await waitFor(() => expect(order).toEqual(["POST /auth/exchange"]));
      await view.rerender(underProviders(<SignInScreen error="auth_under_18" />));
      expect(await screen.findByText(NOT_REQUESTED)).toBeTruthy();
      await act(async () => answer.resolve(json(tokens)));
      await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
      expect(order).toEqual([
        "POST /auth/exchange",
        "POST /consents terms",
        "POST /consents privacy",
        ...SAVED,
        "dismissTo /",
      ]);
      expect(takeHeldPhotos()).toHaveLength(2);
      expect(files.size).toBe(2);
    });
  });

  it("signs in with the login's own code after a refusal somebody wrote came first", async () => {
    // While the bank is open a link of a refusal cannot be told from the login's own answer.
    await writePreference("agreedVersions", "true");
    const { order } = serve();
    const view = await renderWithTheme(<SignInScreen />);
    await press("I already have an account");
    await press("Sign in with your bank");
    await waitFor(() => expect(sheet).toHaveBeenCalledTimes(1));
    await view.rerender(underProviders(<SignInScreen error="auth_cancelled" />));
    expect(await screen.findByText("Nothing was saved.")).toBeTruthy();
    await view.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
    expect(order).toEqual(["POST /auth/exchange", "dismissTo /"]);
  });

  it("still ends what is held at a refusal that lasts after another refusal came first", async () => {
    // The first may be an older attempt's, or a link somebody wrote while the bank was open.
    const view = await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await toTheBrowser();
    await view.rerender(underProviders(<SignInScreen error="auth_cancelled" />));
    expect(await screen.findByText("Nothing was saved.")).toBeTruthy();
    expect(store.has(HELD)).toBe(true);
    await view.rerender(underProviders(<SignInScreen error="auth_under_18" />));
    expect(await screen.findByText(/Kumpa is for adults/)).toBeTruthy();
    await waitFor(() => expect(store.has(HELD)).toBe(false));
    expect(files.size).toBe(0);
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
    await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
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
    await aLogin();
    await renderWithTheme(<AfterTheLock />);
    expect(await screen.findByText("Nothing was saved.")).toBeTruthy();
    await press("Try again");
    expect(await screen.findByText(/^To save your answers, accept the terms/)).toBeTruthy();
  });

  it("asks for the terms and the consent again when the attempt they went with was left without an answer, and saves both with the next one", async () => {
    const { order } = serve();
    const view = await renderWithTheme(<SignInScreen />);
    await walkTheQuestions();
    await toTheBrowser();
    // Back from a browser closed without a link: whoever taps now may be somebody else.
    await press("Sign in with your bank");
    await heading(TERMS_TITLE);
    expect(consentOn()).toBe(false);
    await toTheBrowser();
    await view.rerender(underProviders(<SignInScreen code={CODE} />));
    await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
    expect(order.slice(-SAVED.length - 1, -1)).toEqual(SAVED);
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
    // Another link takes the screen, and its way on leads to the first one (#899).
    await view.rerender(underProviders(<SignInScreen error="auth_cancelled" />));
    await press("Try again");
    await press("Continue where you left off");
    await toTheBrowser();
    await act(async () =>
      late.resolve(json({ error: { code: "auth_code_used", message: "x", requestId: "r" } }, 401)),
    );
    await view.rerender(underProviders(<SignInScreen code={"d".repeat(43)} />));
    await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
    expect(order).toEqual([
      "POST /auth/exchange",
      "POST /auth/exchange",
      "POST /consents terms",
      "POST /consents privacy",
      ...SAVED,
      "dismissTo /",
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
    await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/"));
    expect(order.filter((line) => line === "POST /auth/exchange")).toHaveLength(2);
    expect(order.slice(-SAVED.length - 1, -1)).toEqual(SAVED);
  });
});
