import { CONSENT_VERSIONS } from "@kuutti/i18n";
import {
  DISPLAY_NAME_MAX,
  type HomeSummary,
  PHOTOS_FOR_COMPLETENESS,
  type PhotoCaption,
  PROMPT_KEYS,
  PROMPTS_FOR_COMPLETENESS,
  type PromptAnswer,
} from "@kuutti/schema";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import * as ImagePicker from "expo-image-picker";
import { useLocales } from "expo-localization";
import type * as React from "react";
import { AccessibilityInfo, BackHandler, PixelRatio, Platform } from "react-native";
import { writePreference } from "@/lib/preferences";
import { clearSession, currentSession, saveSession } from "@/lib/session";
import { a11yProblems, type HostNode, nameOf, pressables, scrolls, visit } from "@/test/a11y";
import { deferred } from "@/test/deferred";
import { FAILED_TO_LOAD } from "@/test/failed";
import { hasCutText } from "@/test/layout";
import { renderWithTheme } from "@/test/render";
import { FakeXhr, partsOf } from "@/test/xhr";
import { MAX_FONT_SCALE } from "@/theme/a11y";
import { type HeldAnswers, keepPhoto } from "../held-answers";
import { OnboardingScreen } from "./OnboardingScreen";
import { expectHeldAnswers, saveHeldAnswers, saveWaitingAnswers } from "./save-held";

/** The names of the radio groups on the screen, each a plain view that a role query would leave out. */
const radioGroups = () =>
  screen.container
    .queryAll(
      (node) => typeof node.type === "string" && node.props.accessibilityRole === "radiogroup",
    )
    .map((node) => String(node.props.accessibilityLabel));

const { __router: router, __focus: focus } = jest.requireMock("expo-router") as {
  __router: { push: jest.Mock; replace: jest.Mock; back: jest.Mock };
  __focus: () => void;
};
// Long enough for a step's call and the status reads that follow it: an
// update that lands outside an act scope is never flushed in this runtime.
const settle = (ms = 40) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const flush = () => act(() => settle(120));
const show = (ui: React.ReactElement) =>
  act(async () => {
    renderWithTheme(ui);
    await settle();
  });
/** Shows a first walk past "Identity verified", which it reads before anything else (#863). */
const begin = async () => {
  await show(<OnboardingScreen />);
  await pastVerified();
};
const pastVerified = async () => {
  await screen.findByRole("heading", {
    name: /^(Identity verified|Henkilöllisyys vahvistettu|Identiteten är bekräftad)$/,
  });
  await press(screen.getByRole("button", { name: /^(Continue|Jatka|Fortsätt)$/ }));
  await flush();
};
/** Past the celebration a walk that asked something ends on. */
const pastReady = async () => {
  await screen.findByRole("heading", { name: /^Prof(ile ready|iili valmis|ilen klar)!$/ });
  await press(screen.getByRole("button", { name: /^(Continue|Jatka|Fortsätt)$/ }));
};
/** As `show`, with the view to take down again: the next run of the app. */
const renderedBy = async (ui: React.ReactElement) => {
  const view = await renderWithTheme(ui);
  await act(() => settle());
  return view;
};
const press = (element: ReturnType<typeof screen.getByRole>) =>
  act(async () => {
    fireEvent.press(element);
    await settle();
  });
const type = (element: ReturnType<typeof screen.getByLabelText>, text: string) =>
  act(async () => {
    fireEvent.changeText(element, text);
    await settle();
  });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
/** The website's versions as the API holds them: the app carries none of the terms and the privacy notice (#911). */
const TERMS = "2026-12-1";
const PRIVACY = "2026-12-3";
/** The version this build carries of the one consent worded in it. */
const SPECIAL = String(CONSENT_VERSIONS.special_category);
/** The answers of the fake home route, by code: an area kept, and one too small to keep. */
const HOMES: Readonly<Record<string, HomeSummary>> = {
  "00530": {
    town: { fi: "Helsinki", sv: "Helsingfors" },
    area: { fi: "Kallio", sv: "Berghäll" },
    showArea: false,
  },
  "83960": { town: { fi: "Joensuu", sv: "Joensuu" }, area: null, showArea: false },
};
const IN_KALLIO = HOMES["00530"] as HomeSummary;
const ACTIVATION = ["gender", "seeks", "age_window", "home", "terms", "privacy"];
/** A photo as the API lists it: in review, unless the check refused it. */
const aPhoto = (position: number, state: "pending" | "rejected") => ({
  id: `0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a${position.toString(16).padStart(2, "0")}`,
  blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
  width: 1600,
  height: 1200,
  state,
  rejectionReason: state === "rejected" ? "other" : null,
  appealable: false,
  position,
  createdAt: "2026-09-25T12:00:00.000Z",
  caption: null,
  hidden: false,
});

type Profile = {
  displayName: string;
  bio: string | null;
  fields: Record<string, unknown>;
  hiddenFields?: string[];
  prompts: PromptAnswer[];
};
/** What a card needs of the fields beside the intent (the maintainer, 28/12/2026). */
const NEEDED = { height: 172, education: "maisteri", languages: ["fi"] } as const;
/** As many answered questions as a card needs (#891). */
const THREE: PromptAnswer[] = [
  { key: "sunday", answer: "Sauna, then nothing." },
  { key: "teach_me", answer: "To whistle." },
  { key: "overrated", answer: "Brunch." },
];
/** A profile whose words and needed fields are in: `more` says what is not, or what else is. */
const profileOf = (more: Partial<Profile> = {}): Profile => ({
  displayName: "Noa",
  bio: null,
  fields: NEEDED,
  prompts: THREE,
  ...more,
});

/**
 * A tiny server: the status is computed from what the steps wrote, as the API
 * does (#146). It answers the invitations (#107) only when a test says whether
 * a code may be typed; otherwise their read is a 404, which onboarding passes
 * over without a word.
 */
function fakeApi(
  options: { age?: number; redeemable?: boolean; reward?: unknown; redeem?: () => Response } = {},
) {
  const server: {
    /** The versions of the website's texts in force; a text that changes moves its own. */
    inForce: { terms: string; privacy: string };
    /** The account was active before: it stays so whatever is asked again. */
    member: boolean;
    gender: string | null;
    seeks: string[] | null;
    ageWindow: { min: number; max: number } | null;
    /** Every row given; a withdrawn one keeps its row with the time (ADR-010 §4). */
    consents: { kind: string; version: string; locale: string; withdrawnAt?: string }[];
    profile: Profile | null;
    /** The photos that count, as the API counts them: any but a refused one. */
    photos: number;
    /** The photos the check refused, after those on the list: they count for nothing. */
    refusedPhotos: number;
    /** From when a gender change is possible again; set, the API refuses one with 429 (#147). */
    genderFrom: string | null;
    /** The API refuses whom one seeks: the consent went while the step was open (ADR-010 §16). */
    seeksRefused: boolean;
    /** What a photo's caption is met with instead of being saved (#296). */
    captionRefused: (() => Response) | null;
    /** The home as the API reads it back. */
    home: HomeSummary | null;
  } = {
    inForce: { terms: TERMS, privacy: PRIVACY },
    member: false,
    gender: null,
    seeks: null,
    ageWindow: null,
    consents: [],
    profile: null,
    photos: 0,
    refusedPhotos: 0,
    genderFrom: null,
    seeksRefused: false,
    captionRefused: null,
    home: null,
  };
  const calls: { method: string; path: string; body: unknown }[] = [];
  const has = (kind: string, version: string) =>
    server.consents.some((c) => c.kind === kind && c.version === version && !c.withdrawnAt);
  const status = () => {
    // A set to the screen, which has an order of its own (#863). The few words about oneself are no step.
    const missing = [
      ...(server.profile?.displayName ? [] : ["name"]),
      ...(server.gender ? [] : ["gender"]),
      ...(server.seeks && has("special_category", SPECIAL) ? [] : ["seeks"]),
      ...(server.home ? [] : ["home"]),
      ...(has("terms", server.inForce.terms) ? [] : ["terms"]),
      ...(has("privacy", server.inForce.privacy) ? [] : ["privacy"]),
      ...(server.ageWindow ? [] : ["age_window"]),
      ...["intent", "languages", "education", "height"].filter(
        (field) => server.profile?.fields[field] === undefined,
      ),
      ...((server.profile?.prompts.length ?? 0) >= PROMPTS_FOR_COMPLETENESS ? [] : ["prompts"]),
      ...(server.photos >= PHOTOS_FOR_COMPLETENESS ? [] : ["photos"]),
    ];
    return {
      state:
        !server.member && missing.some((step) => ACTIVATION.includes(step))
          ? "registered"
          : "active",
      age: options.age ?? 36,
      gender: server.gender,
      home: server.home,
      preferences: { seeks: server.seeks, ageWindow: server.ageWindow },
      consents: {
        terms: has("terms", server.inForce.terms) ? server.inForce.terms : null,
        privacy: has("privacy", server.inForce.privacy) ? server.inForce.privacy : null,
        specialCategory: has("special_category", SPECIAL) ? SPECIAL : null,
      },
      currentVersions: { ...server.inForce, special_category: SPECIAL },
      nextChange: { gender: server.genderFrom },
      missing,
      complete: missing.length === 0,
    };
  };
  const profileResponse = () => ({
    profile: server.profile
      ? {
          hiddenFields: [],
          ...server.profile,
          specialCategoryConsent: null,
          updatedAt: "2026-09-26T10:00:00.000Z",
        }
      : null,
    completeness: { complete: false, missing: [] },
    home: server.home,
  });
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const path = new URL(request.url).pathname;
    const sent = request.method === "GET" ? "" : await request.text();
    const body = sent ? JSON.parse(sent) : undefined;
    calls.push({ method: request.method, path, body });
    if (path === "/onboarding") return json(status());
    if (path === "/photos" && request.method === "GET") {
      const photos = Array.from({ length: server.photos + server.refusedPhotos }, (_, position) =>
        aPhoto(position, position < server.photos ? "pending" : "rejected"),
      );
      return json({ photos, maxPhotos: 6, tips: [] });
    }
    const captioned = /^\/photos\/([^/]+)\/caption$/.exec(path);
    if (captioned) {
      const { caption } = body as { caption: string | null };
      return (
        server.captionRefused?.() ?? json({ ...aPhoto(0, "pending"), id: captioned[1], caption })
      );
    }
    const thumb = /^\/photos\/([^/]+)\/thumb$/.exec(path);
    if (thumb) {
      return json({
        id: thumb[1],
        variant: "thumb",
        url: "https://media.test/media/k/thumb.webp?Signature=s",
        expiresAt: "2030-01-01T00:15:00.000Z",
      });
    }
    if (path === "/invitations" && options.redeemable !== undefined) {
      return json({
        canInvite: false,
        redeemable: options.redeemable,
        reward: options.reward ?? { inviterFish: 1, friendFish: 1 },
        open: [],
        counted: 0,
        earned: { fish: 0 },
      });
    }
    if (path === "/invitations/redeem") {
      return options.redeem?.() ?? new Response(null, { status: 204 });
    }
    if (path === "/profile" && request.method === "GET") return json(profileResponse());
    if (path === "/profile") {
      const b = body as Profile;
      server.profile = {
        displayName: b.displayName,
        bio: b.bio,
        fields: b.fields,
        hiddenFields: b.hiddenFields ?? [],
        prompts: b.prompts,
      };
      return json(profileResponse());
    }
    if (path === "/account/gender" && server.genderFrom) {
      const error = { code: "change_too_soon", message: "Changed recently", requestId: "r" };
      return json({ error }, 429);
    }
    if (path === "/account/gender") {
      server.gender = (body as { gender: string }).gender;
      return new Response(null, { status: 204 });
    }
    if (path === "/account/home") {
      const { postalCode, showArea } = body as { postalCode?: string; showArea?: boolean };
      if (postalCode !== undefined) {
        const found = HOMES[postalCode];
        if (!found) {
          const error = { code: "postal_code_unknown", message: "No such code", requestId: "r" };
          return json({ error }, 400);
        }
        server.home = found;
      }
      if (showArea !== undefined && server.home) server.home = { ...server.home, showArea };
      return json(server.home);
    }
    if (path === "/preferences" && server.seeksRefused) {
      const error = { code: "consent_required", message: "Consent first", requestId: "r" };
      return json({ error }, 403);
    }
    if (path === "/preferences") {
      // Either row or both, each replacing its own (ADR-010 §13).
      const b = body as { seeks?: string[]; ageWindow?: { min: number; max: number } };
      if (b.seeks) server.seeks = b.seeks;
      if (b.ageWindow) server.ageWindow = b.ageWindow;
      return json({ seeks: server.seeks, ageWindow: server.ageWindow });
    }
    if (path === "/consents") {
      if (request.method === "POST") {
        // The API names the version in force of the website's texts itself (#911).
        const given = body as { kind: string; version: string; locale: string };
        server.consents.push({
          ...given,
          version: server.inForce[given.kind as "terms" | "privacy"] ?? given.version,
        });
      }
      return json({
        // The newest hundred, as the API lists them (ADR-010 §4).
        consents: server.consents.slice(-100).map((c) => ({
          ...c,
          givenAt: "2026-09-26T10:00:00.000Z",
          withdrawnAt: c.withdrawnAt ?? null,
        })),
        currentVersions: status().currentVersions,
      });
    }
    return json({ error: { code: "not_found", message: "no", requestId: "r" } }, 404);
  }) as unknown as typeof fetch;
  return { server, calls };
}

/** Role, label and target of everything pressable; a slider's track is its knobs to a screen reader. */
const checkA11y = () => {
  const found = pressables(screen.toJSON() as HostNode).filter((node) => {
    // The wheel is as wide as its page, which a test does not lay out (wheel.test.tsx holds its height).
    if (node.props.testID === "wheel") return false;
    let knobs = 0;
    visit(node, (inner) => {
      if (inner !== node && inner.props.accessibilityRole === "adjustable") knobs += 1;
    });
    return knobs === 0;
  });
  expect(found.length).toBeGreaterThan(0);
  expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
};
/** Every text on the screen, in order. */
const drawn = () => screen.queryAllByText(/./).map((node) => node.props.children as unknown);
/** One of them as it reads, a star beside its words with them. */
const line = (at: number) => [drawn()[at]].flat(2).join("");
/**
 * The question as the screen's one heading, heard as one, over everything else
 * (#581) but the way past it, where it has one, in the line at the top.
 */
const asked = (question: string, past?: string) => {
  const first = past === undefined ? [question] : [past, question];
  expect(drawn().slice(0, first.length)).toEqual(first);
  const heading = screen.getByRole("heading", { name: question });
  expect(heading.props["aria-level"]).toBe("1");
  const titles = screen.getAllByRole("heading").filter((h) => h.props["aria-level"] === "1");
  expect(titles).toHaveLength(1);
};
/** One knob of the ages' slider, or the height's wheel, one step up or down, as a screen reader's own gesture moves it. */
const moveKnob = (name: string, actionName: "increment" | "decrement") =>
  act(async () => {
    fireEvent(screen.getByRole("adjustable", { name }), "accessibilityAction", {
      nativeEvent: { actionName },
    });
  });
const onward = () => screen.getByRole("button", { name: "Continue" });
const readOnly = () => onward().props.accessibilityState?.disabled;
const launch = ImagePicker.launchImageLibraryAsync as jest.Mock;
/** A photo through the step's own button: the picker, the upload, and the API counting it. */
const addPhoto = async (server: ReturnType<typeof fakeApi>["server"]) => {
  launch.mockResolvedValueOnce({
    canceled: false,
    assets: [{ uri: "file:///a.heic", width: 4032, height: 3024 }],
  });
  const next = server.photos + server.refusedPhotos;
  FakeXhr.answers = [{ status: 201, body: JSON.stringify(aPhoto(next, "pending")) }];
  const tiles = screen.queryAllByRole("button", { name: /^Open photo/ }).length;
  server.photos += 1;
  await press(screen.getByRole("button", { name: "Add a photo" }));
  await flush();
  await waitFor(() =>
    expect(screen.getAllByRole("button", { name: /^Open photo/ })).toHaveLength(tiles + 1),
  );
};
/** An answer that is a whole-width row (#581) by its word, chosen or not: the chosen one's name carries its mark. */
const row = (name: string) =>
  screen.getByRole(/^(radio|checkbox)$/, { name: new RegExp(`^(✓ )?${name}$`) });
const checked = (name: string) => row(name).props.accessibilityState?.checked;
const QUESTIONS: Partial<Record<string, string>> = {
  sunday: "My ideal Sunday",
  teach_me: "Teach me",
  overrated: "Overrated",
};
/** A question of the list picked and answered, the list opened first where it stands behind the cards. */
const answer = async (question: string, words: string) => {
  const more = screen.queryByRole("button", { name: "Add a question" });
  if (more) await press(more);
  await press(screen.getByRole("button", { name: question }));
  await type(screen.getByLabelText(`Your answer to: ${question}`), words);
};
/** The step's own Continue, and what follows it: the status read again. */
const goOn = async () => {
  await press(onward());
  await flush();
};
/** Waits for the page with this heading, the screen's one. */
const page = async (title: string) => {
  await screen.findByRole("heading", { name: title });
  asked(title);
};
const consented = (kind: string) => ({
  kind,
  version: { terms: TERMS, privacy: PRIVACY, special_category: SPECIAL }[
    kind as "terms" | "privacy" | "special_category"
  ],
  locale: "en",
});

const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};
const { __files: files } = jest.requireMock("expo-file-system") as { __files: Map<string, string> };
const AGREED = "kuutti.preference.agreedVersions";
/** The session this phone let home open for with an answer missing (#922). */
const LET_IN = "kuutti.preference.letIn";
const TERMS_TITLE = "Accept terms of use";
const NOT_SAVED = "We couldn’t save your changes. Check your answers and try again.";
const CONTACT_REFUSED =
  "Remove any e-mail addresses, links, phone numbers or social media handles from your profile. You can share contact details after you match.";
const AGREE = "Agree and continue";
const ACCEPT_LINE =
  "By tapping Agree and continue, you accept our Terms of Use and our Privacy Notice.";

afterEach(() => jest.restoreAllMocks());

/** Every test has a session of its own: the phone remembers who went home with something missing by it (#922). */
let sessions = 0;

beforeEach(async () => {
  sessions += 1;
  router.replace.mockReset();
  router.push.mockReset();
  launch.mockReset();
  FakeXhr.install();
  store.delete(AGREED);
  store.delete(LET_IN);
  // The questions in the order of their list, and not shuffled: a test names those it picks.
  await writePreference(
    "promptDeck",
    JSON.stringify({ order: PROMPT_KEYS.map((_, place) => place), at: 0 }),
  );
  // Nothing of the last test's sign-in.
  files.clear();
  await saveHeldAnswers(null);
  await saveSession({
    sessionId: `6f1c1c4e-9a8e-4a0b-9c3a-${String(sessions).padStart(12, "0")}`,
    accessToken: token("access"),
    accessExpiresAt: "2030-01-01T00:15:00.000Z",
    refreshToken: `${token("family")}.${token("refresh")}`,
    refreshExpiresAt: "2030-04-01T00:00:00.000Z",
  });
});

describe("OnboardingScreen", () => {
  it("walks an account whose answers did not land through every step, numbering none, to Profile ready and home (#681, #863)", async () => {
    // What a bank login finds when nothing held before it was saved: the terms
    // and the privacy notice are rows (#418), and the rest is asked here in the
    // order of the questions before the bank, with no step numbered after it.
    const { server, calls } = fakeApi();
    server.consents.push(consented("terms"), consented("privacy"));
    await show(<OnboardingScreen />);
    await page("Identity verified");
    expect(screen.queryByText(TERMS_TITLE)).toBeNull();
    checkA11y();
    await pastVerified();

    await page("What should we call you?");
    checkA11y();
    await type(screen.getByLabelText("Name on your card"), "Aino");
    await goOn();

    await page("How do you describe yourself?");
    expect(server.profile?.displayName).toBe("Aino");
    checkA11y();
    await press(row("Woman"));
    await goOn();

    await page("How tall are you?");
    expect(server.gender).toBe("woman");
    checkA11y();
    await moveKnob("Height", "decrement");
    await goOn();

    await page("Where do you live?");
    expect(server.profile?.fields).toEqual({ height: 174 });
    await type(screen.getByLabelText("Postal code"), "00530");
    checkA11y();
    await press(row("Kallio"));
    await goOn();

    await page("Education");
    expect(server.home?.showArea).toBe(true);
    checkA11y();
    await press(row("Master's or YAMK"));
    await goOn();

    await page("Which languages do you speak?");
    checkA11y();
    await press(row("Finnish"));
    await press(row("Swedish"));
    await goOn();

    await page("Who are you looking for?");
    expect(server.profile?.fields).toEqual({
      height: 174,
      education: "maisteri",
      languages: ["fi", "sv"],
    });
    checkA11y();
    await press(row("Men"));
    await press(row("Non-binary people"));
    // Nothing moves on without the article 9 consent, given on this screen.
    expect(readOnly()).toBe(true);
    expect(screen.getByText(/special categories of personal data/)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: `Read the full text on the website (version ${SPECIAL})` }),
    ).toBeTruthy();
    await press(screen.getByLabelText("I agree to Kuutti ry processing these sensitive answers"));
    await flush();
    expect(server.consents.at(-1)).toEqual(consented("special_category"));
    await goOn();

    await page("What age range?");
    // Whom one seeks is saved on leaving its screen, before the ages (ADR-010 §13).
    expect(server.seeks).toEqual(["man", "non_binary"]);
    expect(server.ageWindow).toBeNull();
    // The window starts around the person's own age (36), which only an account has.
    expect(screen.getByText("31 – 41")).toBeTruthy();
    checkA11y();
    await moveKnob("Youngest", "decrement");
    await moveKnob("Oldest", "increment");
    await goOn();

    await page("What are you here for?");
    expect(server.ageWindow).toEqual({ min: 30, max: 42 });
    checkA11y();
    await press(row("Something casual"));
    await goOn();

    await page("Two photos of you");
    expect(server.profile?.fields).toMatchObject({ intent: "casual" });
    checkA11y();
    // The step is the grid itself: two photos added on it, and on with its Continue (#581).
    await addPhoto(server);
    expect(readOnly()).toBe(true);
    await addPhoto(server);
    checkA11y();
    await goOn();

    await page("Questions");
    checkA11y();
    for (const { key, answer: words } of THREE) await answer(QUESTIONS[key] as string, words);
    checkA11y();
    await goOn();

    // Nothing is missing: the celebration, and home from its button.
    await page("Profile ready!");
    expect(server.profile?.prompts).toEqual(THREE);
    checkA11y();
    expect(router.replace).not.toHaveBeenCalled();
    expect(screen.queryByText(/^Step \d+ of \d+$/)).toBeNull();
    await press(onward());
    expect(router.replace).toHaveBeenCalledWith("/");
    expect(router.push).not.toHaveBeenCalled();
    expect(server.consents.map((c) => c.kind)).toEqual(["terms", "privacy", "special_category"]);
    expect(calls.filter((c) => c.method !== "GET").map((c) => c.path)).toEqual([
      "/profile",
      "/account/gender",
      "/profile",
      "/account/home",
      "/profile",
      "/profile",
      "/consents",
      "/preferences",
      "/preferences",
      "/profile",
      "/profile",
    ]);
    expect(calls.filter((c) => c.path === "/preferences" && c.method === "PUT")).toEqual([
      { method: "PUT", path: "/preferences", body: { seeks: ["man", "non_binary"] } },
      { method: "PUT", path: "/preferences", body: { ageWindow: { min: 30, max: 42 } } },
    ]);
    // Every step in one walk: a CI runner needs more than a test's five seconds for it, and a walk cut
    // short runs on into the tests after it.
  }, 20_000);

  describe("right after the bank (#863, ADR-010 §23)", () => {
    const picked = (n: number) => ({
      uri: `file:///picker/${n}.jpg`,
      width: 1600,
      height: 1200,
      mimeType: "image/jpeg",
    });
    const all = {
      name: "Aino",
      gender: "woman" as const,
      seeks: ["man" as const],
      ageWindow: { min: 28, max: 40 },
      fields: { height: 172, education: "maisteri", languages: ["fi"], intent: "casual" } as const,
      prompts: THREE,
      specialCategory: { version: SPECIAL, locale: "en" as const },
      postalCode: "00530",
    } satisfies Omit<HeldAnswers, "at">;
    /**
     * What the exchange does with the answers of the phone, `photos` files among them, each with
     * the caption picked for it if one was; the account has the terms.
     */
    const signedIn = async (
      photos: number,
      more: Partial<HeldAnswers> = {},
      captions: (PhotoCaption | undefined)[] = [],
      /** The routes whose saves do not get through until `mend`. */
      broken: string[] = [],
    ) => {
      const api = fakeApi();
      api.server.consents.push(consented("terms"), consented("privacy"));
      const answers = globalThis.fetch;
      const down = new Set(broken);
      globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        const lost = request.method === "PUT" && down.has(new URL(request.url).pathname);
        if (lost) throw new TypeError("Network request failed");
        return answers(request);
      }) as unknown as typeof fetch;
      const kept = await Promise.all(
        Array.from({ length: photos }, (_, at) =>
          keepPhoto({ ...picked(at + 1), caption: captions[at] }),
        ),
      );
      await saveHeldAnswers({
        ...all,
        ...(photos > 0 ? { photos: kept } : {}),
        ...more,
        at: Date.now(),
      });
      // The API counts a photo it took: the answers of `FakeXhr` say which.
      return { ...api, kept, mend: () => down.clear() };
    };
    /** The API's answer to a photo it took, the one of this place. */
    const takenAt = (at: number) => ({
      status: 201,
      body: JSON.stringify(aPhoto(at, "pending")),
    });
    const taken = takenAt(0);
    /** The captions sent, each to its photo. */
    const captionsOf = (calls: { method: string; path: string; body: unknown }[]) =>
      calls
        .filter((call) => call.path.endsWith("/caption"))
        .map((call) => [call.method, call.path, call.body]);
    const refusal = {
      status: 422,
      body: JSON.stringify({ error: { code: "image_unreadable", message: "x", requestId: "r" } }),
    };
    const sentUris = () =>
      FakeXhr.sent.map(
        (request) =>
          (partsOf(request).find((part) => typeof part.uri === "string") ?? { uri: null }).uri,
      );

    it("Identity verified is said once on a first walk", async () => {
      const { server } = await signedIn(0);
      const view = await renderedBy(<OnboardingScreen />);
      await waitFor(() => expect(screen.getByText("Identity verified")).toBeTruthy());
      asked("Identity verified");
      expect(drawn()).toEqual([
        "Identity verified",
        "You’re confirmed as an adult. At least age-wise.",
        "Your answers are saved.",
        "Bank ID checked",
        "Age 18 or older",
        "Your age is always on your card",
        "Continue",
      ]);
      checkA11y();
      await press(onward());
      await waitFor(() => expect(screen.getByText("Two photos of you")).toBeTruthy());
      // The status read again on the way back does not bring it back.
      await act(async () => {
        focus();
        await settle(120);
      });
      expect(screen.queryByText("Identity verified")).toBeNull();
      await view.unmount();
      // The account comes back in a later run to the step it left open: straight to it.
      server.profile = { ...(server.profile as Profile), fields: NEEDED };
      await saveHeldAnswers(null);
      await show(<OnboardingScreen />);
      await waitFor(() => expect(screen.getByText("What are you here for?")).toBeTruthy());
      expect(screen.queryByText("Identity verified")).toBeNull();
    });

    it.each([
      ["fi-FI", "Henkilöllisyys vahvistettu", "Vastauksesi on tallennettu.", "Jatka"],
      ["sv-FI", "Identiteten är bekräftad", "Dina svar är sparade.", "Fortsätt"],
    ])("says so on a %s phone in its language", async (languageTag, title, saved, go) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
      try {
        await signedIn(0);
        await show(<OnboardingScreen />);
        await waitFor(() => expect(screen.getByText(title)).toBeTruthy());
        expect(screen.getByText(saved)).toBeTruthy();
        expect(screen.getByRole("button", { name: go })).toBeTruthy();
        checkA11y();
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });

    it("does not say the answers are saved when one did not land, or when the phone brought none", async () => {
      await signedIn(0, { fields: undefined });
      const view = await renderedBy(<OnboardingScreen />);
      await waitFor(() => expect(screen.getByText("Identity verified")).toBeTruthy());
      expect(screen.queryByText("Your answers are saved.")).toBeNull();
      await view.unmount();

      const { server } = fakeApi();
      server.consents.push(consented("terms"), consented("privacy"));
      await show(<OnboardingScreen />);
      await waitFor(() => expect(screen.getByText("Identity verified")).toBeTruthy());
      expect(screen.queryByText("Your answers are saved.")).toBeNull();
    });

    /** The API counts each photo as it takes it. */
    const counting = (server: ReturnType<typeof fakeApi>["server"]) => {
      const send = FakeXhr.prototype.send;
      jest.spyOn(FakeXhr.prototype, "send").mockImplementation(function (this: FakeXhr, body) {
        server.photos += 1;
        send.call(this, body);
      });
    };

    it("The photos picked before the bank go up through the API after it", async () => {
      const { server, calls, kept } = await signedIn(2);
      FakeXhr.answers = [taken];
      counting(server);
      expect(FakeXhr.sent).toEqual([]);
      expect(files.size).toBe(2);
      await show(<OnboardingScreen />);
      await flush();
      // Behind what the person reads, the first picked first: a card shows them in that order.
      expect(screen.getByText("Identity verified")).toBeTruthy();
      expect(sentUris()).toEqual(kept.map((photo) => photo.uri));
      expect(
        FakeXhr.sent.map((request) => [request.method, new URL(request.url).pathname]),
      ).toEqual([
        ["POST", "/photos"],
        ["POST", "/photos"],
      ]);
      for (const request of FakeXhr.sent) {
        expect(request.headers.authorization).toBe(`Bearer ${token("access")}`);
      }
      // All up: the files go, and nothing of them is asked or said.
      expect(files.size).toBe(0);
      await press(onward());
      await waitFor(() => expect(screen.getByText("Profile ready!")).toBeTruthy());
      expect(FakeXhr.sent).toHaveLength(2);
      expect(calls.filter((c) => c.path === "/account/home")).toHaveLength(1);
    });

    it("sends the voice answer once more when the photos are up, where it did not get through (ADR-086)", async () => {
      const voice = {
        uri: "file:///cache/kumpa-voice/1-1.wav",
        question: "worst_joke",
        durationMs: 4200,
      } as const;
      files.set(voice.uri, "sound");
      // This API does not answer about the voice answer yet.
      const { server } = await signedIn(2, { voice });
      expect(files.has(voice.uri)).toBe(true);
      const serving = globalThis.fetch;
      globalThis.fetch = jest.fn(async (input: Request) =>
        new URL(input.url).pathname === "/voice" ? json({ voice: null }) : serving(input),
      ) as unknown as typeof fetch;
      const said = {
        id: aPhoto(9, "pending").id,
        question: "worst_joke",
        durationMs: 4200,
        state: "pending",
        rejectionReason: null,
        createdAt: "2026-12-29T12:00:00.000Z",
      };
      FakeXhr.answers = [taken, taken, { status: 200, body: JSON.stringify(said) }];
      counting(server);
      await show(<OnboardingScreen />);
      await flush();
      expect(
        FakeXhr.sent.map((request) => [request.method, new URL(request.url).pathname]),
      ).toEqual([
        ["POST", "/photos"],
        ["POST", "/photos"],
        ["PUT", "/voice"],
      ]);
      expect(files.size).toBe(0);
      // Nothing is said of it: the person is reading something else.
      expect(screen.getByText("Identity verified")).toBeTruthy();
    });

    it("says which photo is on its way to somebody who has read everything before", async () => {
      const { server } = await signedIn(2);
      // The API answers each when the test says so.
      const waiting: (() => void)[] = [];
      const send = FakeXhr.prototype.send;
      jest.spyOn(FakeXhr.prototype, "send").mockImplementation(function (this: FakeXhr, body) {
        waiting.push(() => send.call(this, body));
      });
      FakeXhr.answers = [taken];
      await begin();
      await waitFor(() => expect(screen.getByText("Saving your photos")).toBeTruthy());
      asked("Saving your photos");
      expect(drawn()).toEqual(["Saving your photos", "Photo 1 of 2"]);
      expect(screen.getByText("Photo 1 of 2").props.accessibilityLiveRegion).toBe("polite");
      await act(async () => {
        waiting[0]?.();
        await settle();
      });
      expect(drawn()).toEqual(["Saving your photos", "Photo 2 of 2"]);
      server.photos = 2;
      // The status takes its time: until it answers, nobody is asked for the photos just sent.
      const answers = globalThis.fetch;
      const slow = deferred<void>();
      globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
        await slow.promise;
        return answers(input, init);
      }) as unknown as typeof fetch;
      await act(async () => {
        waiting[1]?.();
        await settle(120);
      });
      expect(screen.queryByText("Two photos of you")).toBeNull();
      await act(async () => {
        slow.resolve();
        await settle(120);
      });
      await waitFor(() => expect(screen.getByText("Profile ready!")).toBeTruthy());
    });

    it("A photo that did not go up is offered again", async () => {
      const { server, kept } = await signedIn(3);
      FakeXhr.answers = [taken, refusal, refusal];
      await show(<OnboardingScreen />);
      await flush();
      server.photos = 1;
      await press(onward());
      await waitFor(() => expect(screen.getByText("2 photos couldn’t be saved.")).toBeTruthy());
      asked("Saving your photos");
      expect(drawn()).toEqual([
        "Saving your photos",
        "2 photos couldn’t be saved.",
        "Try again",
        "Continue",
      ]);
      checkA11y();
      expect(files.size).toBe(3);
      // Again: those two alone, and one of them goes up this time.
      FakeXhr.sent = [];
      FakeXhr.answers = [taken, refusal];
      await press(screen.getByRole("button", { name: "Try again" }));
      await flush();
      expect(sentUris()).toEqual(kept.slice(1).map((photo) => photo.uri));
      expect(screen.getByText("One photo couldn’t be saved.")).toBeTruthy();
      expect(files.size).toBe(3);
      // On without it: the files go, and home opens, which says that a photo is missing (#922).
      await press(onward());
      expect(files.size).toBe(0);
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
      expect(screen.queryByText("Two photos of you")).toBeNull();
      expect(screen.queryByText("Profile ready!")).toBeNull();
      expect(store.get(LET_IN)).toBe(currentSession()?.sessionId);
    });

    describe("an answer that did not save (#922)", () => {
      const saves = (calls: { method: string; path: string }[]) =>
        calls.filter((c) => c.method === "PUT" && !c.path.startsWith("/photos"));

      it("An answer that did not save after the bank keeps nobody out", async () => {
        const { server, calls } = await signedIn(2, {}, [], ["/preferences", "/account/home"]);
        FakeXhr.answers = [taken];
        counting(server);
        expect(server).toMatchObject({ gender: "woman", seeks: null, ageWindow: null, home: null });
        await show(<OnboardingScreen />);
        await waitFor(() => expect(screen.getByText("Identity verified")).toBeTruthy());
        // Not said, since it is not so.
        expect(screen.queryByText("Your answers are saved.")).toBeNull();
        const sent = saves(calls).length;
        await press(onward());
        // Whom one seeks, the ages and the home are not asked again: home opens, and remembers why.
        await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
        expect(screen.queryByRole("heading")).toBeNull();
        expect(store.get(LET_IN)).toBe(currentSession()?.sessionId);
        expect(saves(calls)).toHaveLength(sent);
      });

      it("asks what the phone did not bring, and nothing it did", async () => {
        const { server } = await signedIn(0, { gender: undefined }, [], ["/profile"]);
        expect(server.profile).toBeNull();
        await begin();
        await page("How do you describe yourself?");
        await press(row("Woman"));
        await goOn();
        // The name, the height and the rest were given: the photos were not.
        await page("Two photos of you");
      });

      it("asks whom one seeks where the phone brought no consent for it", async () => {
        await signedIn(2, { specialCategory: undefined }, [], ["/account/home"]);
        FakeXhr.answers = [taken];
        await begin();
        await page("Who are you looking for?");
      });

      it("ends on Profile ready once what was missing has landed meanwhile", async () => {
        const { server, calls, mend } = await signedIn(2, {}, [], ["/account/home"]);
        FakeXhr.answers = [taken];
        counting(server);
        await show(<OnboardingScreen />);
        await waitFor(() => expect(screen.getByText("Identity verified")).toBeTruthy());
        expect(server.home).toBeNull();
        mend();
        // The phone tries again by itself, and the screen hears of it.
        await act(() => saveWaitingAnswers());
        await flush();
        expect(server.home).toEqual(IN_KALLIO);
        expect(screen.getByText("Your answers are saved.")).toBeTruthy();
        await press(onward());
        await waitFor(() => expect(screen.getByText("Profile ready!")).toBeTruthy());
        // The one that was lost never reached this API.
        expect(calls.filter((c) => c.path === "/account/home")).toHaveLength(1);
      });

      it("goes home with no photos where the phone could not open them before the bank", async () => {
        await signedIn(0, { withoutPhotos: true });
        await show(<OnboardingScreen />);
        await waitFor(() => expect(screen.getByText("Identity verified")).toBeTruthy());
        expect(screen.getByText("Your answers are saved.")).toBeTruthy();
        await press(onward());
        await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
        expect(store.get(LET_IN)).toBe(currentSession()?.sessionId);
      });
    });

    it("A caption picked before the bank goes up with its photo", async () => {
      const { server, calls } = await signedIn(3, {}, ["travelling", undefined, "my_hobby"]);
      FakeXhr.answers = [takenAt(0), takenAt(1), takenAt(2)];
      counting(server);
      await show(<OnboardingScreen />);
      await flush();
      expect(FakeXhr.sent).toHaveLength(3);
      // By the id the API gave each photo; one with no caption asks for nothing.
      expect(captionsOf(calls)).toEqual([
        ["PUT", `/photos/${aPhoto(0, "pending").id}/caption`, { caption: "travelling" }],
        ["PUT", `/photos/${aPhoto(2, "pending").id}/caption`, { caption: "my_hobby" }],
      ]);
      expect(files.size).toBe(0);
      await press(onward());
      await waitFor(() => expect(screen.getByText("Profile ready!")).toBeTruthy());
    });

    it.each<[string, () => Response]>([
      [
        "the API answers with an error",
        () => json({ error: { code: "internal", message: "x", requestId: "r" } }, 500),
      ],
      [
        "there is no network",
        () => {
          throw new TypeError("Network request failed");
        },
      ],
    ])("keeps a photo that is up though its caption is not saved, as when %s", async (_, met) => {
      const { server, calls } = await signedIn(2, {}, ["travelling", "my_hobby"]);
      server.captionRefused = met;
      FakeXhr.answers = [takenAt(0), takenAt(1)];
      counting(server);
      await show(<OnboardingScreen />);
      await flush();
      expect(captionsOf(calls)).toHaveLength(2);
      await press(onward());
      // Nothing is said to have failed, no photo goes up twice, and the files go.
      await waitFor(() => expect(screen.getByText("Profile ready!")).toBeTruthy());
      expect(FakeXhr.sent).toHaveLength(2);
      expect(files.size).toBe(0);
    });

    it("sends the caption of a photo that did not go up once the photo does", async () => {
      const { server, calls } = await signedIn(2, {}, ["travelling", undefined]);
      FakeXhr.answers = [refusal, takenAt(0)];
      await show(<OnboardingScreen />);
      await flush();
      expect(captionsOf(calls)).toEqual([]);
      server.photos = 1;
      await press(onward());
      await waitFor(() => expect(screen.getByText("One photo couldn’t be saved.")).toBeTruthy());
      FakeXhr.answers = [takenAt(1)];
      server.photos = 2;
      await press(screen.getByRole("button", { name: "Try again" }));
      await flush();
      expect(captionsOf(calls)).toEqual([
        ["PUT", `/photos/${aPhoto(1, "pending").id}/caption`, { caption: "travelling" }],
      ]);
    });

    it("sends no photo before the terms are the account's, and then all of them", async () => {
      const api = fakeApi();
      const kept = await Promise.all([1, 2].map((n) => keepPhoto(picked(n))));
      // The acceptances did not land with the exchange: nothing held is saved yet.
      await saveHeldAnswers({ ...all, photos: kept, at: Date.now() });
      expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]);
      FakeXhr.answers = [taken];
      await show(<OnboardingScreen />);
      await waitFor(() => expect(screen.getByText(TERMS_TITLE)).toBeTruthy());
      await flush();
      expect(FakeXhr.sent).toEqual([]);
      expect(files.size).toBe(2);
      await press(screen.getByRole("button", { name: AGREE }));
      await flush();
      await waitFor(() => expect(screen.getByText("Identity verified")).toBeTruthy());
      // The answers waited for the same press.
      expect(screen.getByText("Your answers are saved.")).toBeTruthy();
      expect(api.server.profile?.displayName).toBe("Aino");
      expect(api.server.seeks).toEqual(["man"]);
      expect(sentUris()).toEqual(kept.map((photo) => photo.uri));
      await press(onward());
      // This API counted neither: they were given, so nothing is asked, and home says so (#922).
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    });

    it("sends no photo to an account that has its own, and removes the files", async () => {
      const { server } = await signedIn(2);
      server.photos = PHOTOS_FOR_COMPLETENESS;
      await show(<OnboardingScreen />);
      await flush();
      expect(FakeXhr.sent).toEqual([]);
      expect(files.size).toBe(0);
    });

    it("removes files an app the system ended left behind", async () => {
      const { server } = fakeApi();
      allAnswered(server);
      await keepPhoto(picked(1));
      expect(files.size).toBe(1);
      await show(<OnboardingScreen />);
      expect(files.size).toBe(0);
      expect(FakeXhr.sent).toEqual([]);
    });

    // A swipe back from "Signing you in…" opens this screen before the sign-in
    // has handed over what the phone held (#898).
    describe("opened while the sign-in is still under way", () => {
      it("keeps the photos, and sends them once they are handed over", async () => {
        const { server } = fakeApi();
        server.consents.push(consented("terms"), consented("privacy"));
        const kept = await Promise.all([1, 2].map((n) => keepPhoto(picked(n))));
        expectHeldAnswers();
        FakeXhr.answers = [taken];
        counting(server);
        await show(<OnboardingScreen />);
        await waitFor(() => expect(screen.getByText("Identity verified")).toBeTruthy());
        expect(screen.queryByText("Your answers are saved.")).toBeNull();
        expect(files.size).toBe(2);
        expect(FakeXhr.sent).toEqual([]);

        await act(async () => {
          await saveHeldAnswers({ ...all, photos: kept, at: Date.now() });
        });
        await flush();
        expect(sentUris()).toEqual(kept.map((photo) => photo.uri));
        expect(files.size).toBe(0);
        // The answers count as those of any first sign-in: said to be saved, and not asked again.
        expect(screen.getByText("Your answers are saved.")).toBeTruthy();
        await press(onward());
        await waitFor(() => expect(screen.getByText("Profile ready!")).toBeTruthy());
        expect(FakeXhr.sent).toHaveLength(2);
      });

      it("removes the files once the sign-in has brought nothing", async () => {
        const { server } = fakeApi();
        server.consents.push(consented("terms"), consented("privacy"));
        await keepPhoto(picked(1));
        expectHeldAnswers();
        await show(<OnboardingScreen />);
        await waitFor(() => expect(screen.getByText("Identity verified")).toBeTruthy());
        expect(files.size).toBe(1);
        await act(async () => {
          await saveHeldAnswers(null);
        });
        expect(files.size).toBe(0);
        expect(FakeXhr.sent).toEqual([]);
      });
    });

    it("leaves the photos to the next screen when it closes before the terms are in", async () => {
      const api = fakeApi();
      const kept = await Promise.all([1, 2].map((n) => keepPhoto(picked(n))));
      await saveHeldAnswers({ ...all, photos: kept, at: Date.now() });
      const first = await renderedBy(<OnboardingScreen />);
      await waitFor(() => expect(screen.getByText(TERMS_TITLE)).toBeTruthy());
      await first.unmount();
      expect(files.size).toBe(2);
      api.server.consents.push(consented("terms"), consented("privacy"));
      FakeXhr.answers = [taken];
      counting(api.server);
      await show(<OnboardingScreen />);
      await flush();
      expect(sentUris()).toEqual(kept.map((photo) => photo.uri));
      expect(files.size).toBe(0);
    });

    it("leaves photos on their way alone when another screen of it opens, which sends none twice", async () => {
      const { kept } = await signedIn(2);
      const waiting: (() => void)[] = [];
      const send = FakeXhr.prototype.send;
      jest.spyOn(FakeXhr.prototype, "send").mockImplementation(function (this: FakeXhr, body) {
        waiting.push(() => send.call(this, body));
      });
      FakeXhr.answers = [taken];
      const first = await renderedBy(<OnboardingScreen />);
      await waitFor(() => expect(waiting).toHaveLength(1));
      await first.unmount();
      await show(<OnboardingScreen />);
      await flush();
      expect(files.size).toBe(2);
      for (const at of [0, 1]) {
        await act(async () => {
          waiting[at]?.();
          await settle();
        });
      }
      expect(waiting).toHaveLength(2);
      expect(sentUris()).toEqual(kept.map((photo) => photo.uri));
      expect(files.size).toBe(0);
    });

    describe("a photo the API did not take, once the screen that sent it has closed", () => {
      it("goes up from the next screen, when the first closed while it was still sending", async () => {
        const { kept } = await signedIn(2);
        const waiting: (() => void)[] = [];
        const send = FakeXhr.prototype.send;
        jest.spyOn(FakeXhr.prototype, "send").mockImplementation(function (this: FakeXhr, body) {
          waiting.push(() => send.call(this, body));
        });
        const answer = async (at: number) => {
          await act(async () => {
            waiting[at]?.();
            await settle();
          });
        };
        FakeXhr.answers = [taken, refusal, taken];
        const first = await renderedBy(<OnboardingScreen />);
        await waitFor(() => expect(waiting).toHaveLength(1));
        await first.unmount();
        // The next one is open already when the second photo is refused, and sends that one alone.
        await show(<OnboardingScreen />);
        await answer(0);
        await answer(1);
        await waitFor(() => expect(waiting).toHaveLength(3));
        expect(files.size).toBe(2);
        await answer(2);
        expect(sentUris()).toEqual([kept[0], kept[1], kept[1]].map((photo) => photo?.uri));
        expect(files.size).toBe(0);
      });

      it("goes up from the next screen, when the first closed over what could not be saved", async () => {
        const { kept } = await signedIn(2);
        FakeXhr.answers = [taken, refusal];
        const first = await renderedBy(<OnboardingScreen />);
        await flush();
        await press(onward());
        await waitFor(() => expect(screen.getByText("One photo couldn’t be saved.")).toBeTruthy());
        await first.unmount();
        FakeXhr.sent = [];
        FakeXhr.answers = [taken];
        await show(<OnboardingScreen />);
        await flush();
        expect(sentUris()).toEqual([kept[1]?.uri]);
        expect(files.size).toBe(0);
      });

      it("is never sent as the next person's, when the first closes only after they signed in", async () => {
        const { kept } = await signedIn(2);
        FakeXhr.answers = [taken, refusal];
        const first = await renderedBy(<OnboardingScreen />);
        await flush();
        await press(onward());
        await waitFor(() => expect(screen.getByText("One photo couldn’t be saved.")).toBeTruthy());
        await act(async () => {
          await saveSession({
            sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4c",
            accessToken: token("other"),
            accessExpiresAt: "2030-01-01T00:15:00.000Z",
            refreshToken: `${token("family")}.${token("refresh")}`,
            refreshExpiresAt: "2030-04-01T00:00:00.000Z",
          });
          await saveHeldAnswers(null);
          await settle();
        });
        await first.unmount();
        FakeXhr.sent = [];
        await show(<OnboardingScreen />);
        await flush();
        expect(sentUris()).not.toContain(kept[1]?.uri);
        expect(FakeXhr.sent).toEqual([]);
      });

      it("is not sent again when the person went on without it", async () => {
        await signedIn(2);
        FakeXhr.answers = [taken, refusal];
        const first = await renderedBy(<OnboardingScreen />);
        await flush();
        await press(onward());
        await waitFor(() => expect(screen.getByText("One photo couldn’t be saved.")).toBeTruthy());
        await press(onward());
        await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
        await first.unmount();
        FakeXhr.sent = [];
        await show(<OnboardingScreen />);
        await flush();
        expect(FakeXhr.sent).toEqual([]);
        expect(files.size).toBe(0);
      });
    });

    // Each upload takes the session of the moment it starts, and has no time
    // limit: one that hung past a sign-out would send the rest of one person's
    // photos to whoever signed in next (#880).
    describe.each<[string, () => Promise<void>]>([
      [
        "somebody else has signed in",
        () =>
          saveSession({
            sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4c",
            accessToken: token("other"),
            accessExpiresAt: "2030-01-01T00:15:00.000Z",
            refreshToken: `${token("family")}.${token("refresh")}`,
            refreshExpiresAt: "2030-04-01T00:00:00.000Z",
          }),
      ],
      ["the person has signed out", () => clearSession()],
    ])("once %s while a photo is on its way", (_, change) => {
      /** Two photos brought, each with a caption, and each upload answered when the test says so. */
      const uploading = async () => {
        const { calls } = await signedIn(2, {}, ["travelling", "my_hobby"]);
        const waiting: (() => void)[] = [];
        const send = FakeXhr.prototype.send;
        jest.spyOn(FakeXhr.prototype, "send").mockImplementation(function (this: FakeXhr, body) {
          waiting.push(() => send.call(this, body));
        });
        FakeXhr.answers = [taken];
        await show(<OnboardingScreen />);
        await waitFor(() => expect(waiting).toHaveLength(1));
        return { waiting, calls };
      };
      const answer = async (send: (() => void) | undefined) => {
        await act(async () => {
          send?.();
          await settle();
        });
      };

      it("sends no more of them, nor the caption of the one that went", async () => {
        const { waiting, calls } = await uploading();
        await act(change);
        await answer(waiting[0]);
        expect(waiting).toHaveLength(1);
        expect(captionsOf(calls)).toEqual([]);
        expect(files.size).toBe(2);
      });

      it("leaves the files on the phone though the last one went up", async () => {
        const { waiting, calls } = await uploading();
        await answer(waiting[0]);
        expect(waiting).toHaveLength(2);
        await act(change);
        await answer(waiting[1]);
        // The first photo's caption, and not the second's.
        expect(captionsOf(calls).map(([, , body]) => body)).toEqual([{ caption: "travelling" }]);
        // They may be the next person's by now, picked before their bank login.
        expect(files.size).toBe(2);
      });
    });
  });

  it("asks for an app update, and never goes on, when the status names a step this build does not know", async () => {
    const { server } = fakeApi();
    allAnswered(server);
    const answers = globalThis.fetch;
    globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const response = await answers(request);
      if (new URL(request.url).pathname !== "/onboarding") return response;
      return json({ ...(await response.json()), missing: ["a_later_step"], complete: false });
    }) as unknown as typeof fetch;
    await show(<OnboardingScreen />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Update the app" })).toBeTruthy(),
    );
    expect(router.replace).not.toHaveBeenCalled();
    checkA11y();
  });

  it("offers a friend's invitation code once, right after the identity, and Skip goes on to the ages (#107, #418, #681)", async () => {
    // The answers held before the bank landed; the acceptances did not.
    const { server, calls } = fakeApi({ redeemable: true });
    heldLanded(server);
    await show(<OnboardingScreen />);
    await press(await screen.findByRole("button", { name: AGREE }));
    await flush();
    await pastVerified();
    await waitFor(() => expect(screen.getByText("Did a friend invite you?")).toBeTruthy());
    asked("Did a friend invite you?");
    expect(screen.queryByText(/^Step \d+ of \d+$/)).toBeNull();
    expect(screen.getByLabelText("Invitation code")).toBeTruthy();
    // What it earns, the field and the way past it: nothing explains them, and nothing points to Settings (#581).
    expect(drawn()).toEqual([
      "Did a friend invite you?",
      "The code earns you a flower and your friend a flower once your profile is complete.",
      "Invitation code",
      "Use the code",
      "Skip",
    ]);
    checkA11y();
    await press(screen.getByRole("button", { name: "Skip" }));
    await waitFor(() => expect(screen.getByText("What age range?")).toBeTruthy());
    // Once a walk: the status read again on focus does not bring it back.
    await act(async () => {
      focus();
      await settle(120);
    });
    expect(screen.getByText("What age range?")).toBeTruthy();
    expect(calls.filter((c) => c.path === "/invitations")).toHaveLength(1);
    expect(calls.filter((c) => c.path === "/invitations/redeem")).toEqual([]);
  });

  it("says one moment and nothing else while the invitations are read, and the step comes with their answer (#503, #581)", async () => {
    const { server } = fakeApi({ redeemable: true });
    server.consents.push(consented("terms"), consented("privacy"));
    // The server above, but the invitations wait for the test.
    const answered = globalThis.fetch;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      if (new URL(request.url).pathname === "/invitations") await held;
      return answered(request);
    }) as unknown as typeof fetch;
    await begin();
    await waitFor(() => expect(screen.getByText("Loading…")).toBeTruthy());
    // Centred, as the status's own wait: no heading until there is an offer, and no number.
    expect(drawn()).toEqual(["Loading…"]);
    expect(screen.getByText("Loading…").props.accessibilityLiveRegion).toBe("polite");
    await act(async () => {
      release();
      await settle();
    });
    await waitFor(() => expect(screen.getByText("Did a friend invite you?")).toBeTruthy());
    asked("Did a friend invite you?");
    expect(screen.queryByText("Loading…")).toBeNull();
  });

  it.each([
    [
      { inviterFish: 1, friendFish: 1 },
      "The code earns you a flower and your friend a flower once your profile is complete.",
    ],
    [
      { inviterFish: 0, friendFish: 2 },
      "The code earns you 2 flowers once your profile is complete.",
    ],
  ])(
    "says at the step what the reward %j read from the API earns (#503)",
    async (reward, words) => {
      const { server } = fakeApi({ redeemable: true, reward });
      server.consents.push(consented("terms"), consented("privacy"));
      await begin();
      await waitFor(() => expect(screen.getByText(words)).toBeTruthy());
      checkA11y();
    },
  );

  it("leaves the line out of the step when the reward read earns the person nothing (#503)", async () => {
    const { server } = fakeApi({ redeemable: true, reward: { inviterFish: 1, friendFish: 0 } });
    server.consents.push(consented("terms"), consented("privacy"));
    await begin();
    await waitFor(() => expect(screen.getByText("Did a friend invite you?")).toBeTruthy());
    expect(screen.getByLabelText("Invitation code")).toBeTruthy();
    expect(screen.queryByText(/^The code earns/)).toBeNull();
    checkA11y();
  });

  it("takes a code that works, says it is in, and Continue goes on to the name (#107)", async () => {
    const { server, calls } = fakeApi({ redeemable: true });
    server.consents.push(consented("terms"), consented("privacy"));
    await begin();
    await waitFor(() => expect(screen.getByText("Did a friend invite you?")).toBeTruthy());
    await type(screen.getByLabelText("Invitation code"), "abcde-fghjk");
    await press(screen.getByRole("button", { name: "Use the code" }));
    expect(calls.filter((c) => c.path === "/invitations/redeem")).toEqual([
      { method: "POST", path: "/invitations/redeem", body: { code: "abcde-fghjk" } },
    ]);
    expect(screen.getByText("Invitation code accepted.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
    checkA11y();
    await press(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(screen.getByText("What should we call you?")).toBeTruthy());
  });

  it("says a refused code in the API's words and stays at the step until it is skipped (#107)", async () => {
    const { server } = fakeApi({
      redeemable: true,
      redeem: () =>
        json({ error: { code: "invitation_unknown", message: "x", requestId: "r" } }, 404),
    });
    server.consents.push(consented("terms"), consented("privacy"));
    await begin();
    await waitFor(() => expect(screen.getByText("Did a friend invite you?")).toBeTruthy());
    await type(screen.getByLabelText("Invitation code"), "ABCDE FGHJK");
    await press(screen.getByRole("button", { name: "Use the code" }));
    expect(screen.getByText("That code does not work. Check it and try again.")).toBeTruthy();
    // The step's own words, not onboarding's: nothing in onboarding failed.
    expect(screen.queryByText("Something did not load. Try again.")).toBeNull();
    expect(screen.getByText("Did a friend invite you?")).toBeTruthy();
    await press(screen.getByRole("button", { name: "Skip" }));
    await waitFor(() => expect(screen.getByText("What should we call you?")).toBeTruthy());
  });

  it.each([
    ["the API says no code may be typed", false, undefined],
    ["the invitations cannot be read", undefined, undefined],
    ["the answer is not the contract", true, { fish: 1, likes: 0 }],
  ])("goes straight on to the name when %s (#107)", async (_why, redeemable, reward) => {
    const { server, calls } = fakeApi({ redeemable, reward });
    server.consents.push(consented("terms"), consented("privacy"));
    await begin();
    await waitFor(() => expect(screen.getByText("What should we call you?")).toBeTruthy());
    expect(screen.queryByText("Did a friend invite you?")).toBeNull();
    expect(calls.filter((c) => c.path === "/invitations")).toHaveLength(1);
  });

  it("does not offer the code to a walk resumed past the ages, and asks nothing about it (#107)", async () => {
    const { server, calls } = fakeApi({ redeemable: true });
    heldLanded(server);
    server.consents.push(consented("terms"), consented("privacy"));
    server.ageWindow = { min: 30, max: 42 };
    await show(<OnboardingScreen />);
    await waitFor(() => expect(screen.getByText("What are you here for?")).toBeTruthy());
    expect(calls.filter((c) => c.path === "/invitations")).toEqual([]);
  });

  it("resumes at the ages with whom one seeks and the home kept, then asks what one is here for and the photos", async () => {
    // What a relaunch finds after whom one seeks: the answers and the consent stored, the
    // window and the intent not yet (ADR-010 §13). The screen's own memory is empty.
    const { server, calls } = fakeApi();
    server.consents.push(consented("terms"), consented("privacy"), consented("special_category"));
    server.profile = profileOf();
    server.gender = "non_binary";
    server.seeks = ["woman", "man", "non_binary"];
    server.home = IN_KALLIO;
    await begin();
    await waitFor(() => expect(screen.getByText("What age range?")).toBeTruthy());
    expect(screen.queryByText("Who are you looking for?")).toBeNull();
    expect(screen.queryByText("Where do you live?")).toBeNull();
    await press(screen.getByRole("button", { name: "Continue" }));
    await flush();
    await waitFor(() => expect(screen.getByText("What are you here for?")).toBeTruthy());
    await press(row("Something long-term"));
    await press(screen.getByRole("button", { name: "Continue" }));
    await flush();
    await waitFor(() => expect(screen.getByText("Two photos of you")).toBeTruthy());
    expect(server.seeks).toEqual(["woman", "man", "non_binary"]);
    expect(server.ageWindow).toEqual({ min: 31, max: 41 });
    expect(server.profile?.fields).toEqual({ ...NEEDED, intent: "long_term" });
    expect(calls.filter((c) => c.path === "/preferences" && c.method === "PUT")).toEqual([
      { method: "PUT", path: "/preferences", body: { ageWindow: { min: 31, max: 41 } } },
    ]);
  });

  it("offers a dance partner beside the other three intents, and saves it (#175)", async () => {
    const { server } = fakeApi();
    server.consents.push(consented("terms"), consented("privacy"), consented("special_category"));
    server.profile = profileOf();
    server.gender = "man";
    server.seeks = ["woman"];
    server.home = IN_KALLIO;
    server.ageWindow = { min: 30, max: 42 };
    await show(<OnboardingScreen />);
    await waitFor(() => expect(screen.getByText("What are you here for?")).toBeTruthy());
    for (const name of [
      "Something long-term",
      "Something casual",
      "Open to either",
      "A dance partner",
    ]) {
      expect(checked(name)).toBe(false);
    }
    checkA11y();
    await press(row("A dance partner"));
    expect(checked("A dance partner")).toBe(true);
    await press(screen.getByRole("button", { name: "Continue" }));
    await flush();
    await waitFor(() => expect(screen.getByText("Two photos of you")).toBeTruthy());
    expect(server.profile?.fields).toEqual({ ...NEEDED, intent: "dance_partner" });
  });

  /** What comes before a step answered, so that the step is next, in the order the app asks them (#863). */
  const answeredBefore = (server: ReturnType<typeof fakeApi>["server"], step: string) => {
    const order = [
      "name",
      "gender",
      "height",
      "home",
      "education",
      "languages",
      "seeks",
      "age",
      "intent",
      "photos",
      "prompts",
    ];
    const past = (answer: string) => order.indexOf(answer) < order.indexOf(step);
    server.consents.push(consented("terms"), consented("privacy"));
    if (past("name")) {
      const fields = Object.entries({ ...NEEDED, intent: "long_term" });
      server.profile = profileOf({
        fields: Object.fromEntries(fields.filter(([field]) => past(field))),
        prompts: [],
      });
    }
    if (past("gender")) server.gender = "man";
    if (past("seeks")) {
      server.seeks = ["woman"];
      server.consents.push(consented("special_category"));
    }
    if (past("age")) server.ageWindow = { min: 30, max: 42 };
    if (past("home")) server.home = IN_KALLIO;
    if (past("photos")) server.photos = PHOTOS_FOR_COMPLETENESS;
  };

  /** The step shown, past "Identity verified" where the ages are open: a first walk. */
  const showStep = (server: ReturnType<typeof fakeApi>["server"]) =>
    server.ageWindow === null ? begin() : show(<OnboardingScreen />);

  describe("each question, the screen's one heading, numbered nowhere, with at most one line under it (#581, #681)", () => {
    it.each([
      ["en-US", "name", "What should we call you?", "Name on your card"],
      ["fi-FI", "name", "Miksi sinua kutsutaan?", "Nimi kortillasi"],
      ["sv-FI", "name", "Vad ska vi kalla dig?", "Namn på ditt kort"],
      [
        "en-US",
        "gender",
        "How do you describe yourself?",
        "You choose what appears on your card. This information doesn’t come from your bank.",
      ],
      [
        "fi-FI",
        "gender",
        "Miten kuvailet itseäsi?",
        "Valitset itse, mitä kortillasi näkyy. Tieto ei tule pankilta.",
      ],
      [
        "sv-FI",
        "gender",
        "Hur beskriver du dig själv?",
        "Du väljer själv vad som ska stå på kortet. Uppgiften kommer inte från banken.",
      ],
      [
        "en-US",
        "seeks",
        "Who are you looking for?",
        "You’ll only see people of the genders you choose. Your card is only shown to people looking for someone of your gender.",
      ],
      [
        "fi-FI",
        "seeks",
        "Ketä etsit?",
        "Näet vain niitä, joiden sukupuolen olet valinnut. Sinut näkevät vain ne, jotka ovat valinneet sinun sukupuolesi.",
      ],
      ["en-US", "education", "Education", "Education level *"],
      ["fi-FI", "education", "Koulutus", "Koulutustaso *"],
      ["sv-FI", "education", "Utbildning", "Utbildningsnivå *"],
      ["en-US", "languages", "Which languages do you speak?", "Finnish"],
      ["fi-FI", "languages", "Mitä kieliä puhut?", "Suomi"],
      ["sv-FI", "languages", "Vilka språk talar du?", "Finska"],
      ["en-US", "prompts", "Questions", "Answer at least three and at most six."],
      ["fi-FI", "prompts", "Kysymykset", "Vastaa vähintään kolmeen ja enintään kuuteen."],
      ["sv-FI", "prompts", "Frågor", "Svara på minst tre och högst sex."],
      [
        "sv-FI",
        "seeks",
        "Vem söker du?",
        "Du ser bara personer av de kön du valt. Du visas bara för personer som söker någon av ditt kön.",
      ],
      [
        "en-US",
        "intent",
        "What are you here for?",
        "You're shown only to people who want the same thing.",
      ],
      [
        "fi-FI",
        "intent",
        "Mitä etsit täältä?",
        "Sinut näkevät vain ne, jotka etsivät samaa kuin sinä.",
      ],
      ["sv-FI", "intent", "Vad söker du här?", "Du visas bara för dem som vill samma sak."],
      // The ages have no line: the range itself comes right under the question.
      ["en-US", "age", "What age range?", "31 – 41"],
      ["fi-FI", "age", "Minkä ikäisiä?", "31 – 41"],
      ["sv-FI", "age", "Vilka åldrar?", "31 – 41"],
      [
        "en-US",
        "home",
        "Where do you live?",
        "Kumpa uses your postal code to work out how far away people live. Others see your town or area by name. Your postal code stays private.",
      ],
      [
        "fi-FI",
        "home",
        "Missä asut?",
        "Kumpa arvioi etäisyydet postinumeron perusteella. Muut näkevät vain kaupungin tai alueen nimen.",
      ],
      [
        "sv-FI",
        "home",
        "Var bor du?",
        "Kumpa använder ditt postnummer för att beräkna avståndet till andra. De ser namnet på din ort eller ditt område, aldrig ditt postnummer.",
      ],
      [
        "en-US",
        "photos",
        "Two photos of you",
        "A photo that shows your face helps people notice your profile.",
      ],
      ["fi-FI", "photos", "Kaksi kuvaa sinusta", "Kasvokuva auttaa muita huomaamaan profiilisi."],
      [
        "sv-FI",
        "photos",
        "Två bilder på dig",
        "När ditt ansikte syns på bilden är det lättare att lägga märke till din profil.",
      ],
    ])("on a %s phone, the %s step", async (tag, step, question, under) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        const { server } = fakeApi();
        answeredBefore(server, step);
        await showStep(server);
        await waitFor(() => expect(screen.getByText(question)).toBeTruthy());
        asked(question);
        expect(line(1)).toBe(under);
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });

    it.each([
      ["en-US", "How tall are you?", "Height"],
      ["fi-FI", "Kuinka pitkä olet?", "Pituus"],
      ["sv-FI", "Hur lång är du?", "Längd"],
    ])("on a %s phone, the height over its wheel alone", async (tag, question, name) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        const { server } = fakeApi();
        answeredBefore(server, "height");
        await showStep(server);
        await waitFor(() => expect(screen.getByText(question)).toBeTruthy());
        asked(question);
        expect(screen.getByRole("adjustable", { name })).toBeTruthy();
        expect(screen.queryByText(name)).toBeNull();
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });

    it.each([
      [
        "en-US",
        "Non-binary",
        "Continue",
        "Skip",
        "Would you like to describe your gender in more detail?",
        "Shown on your card, never used for matching.",
      ],
      [
        "fi-FI",
        "Muunsukupuolinen",
        "Jatka",
        "Ohita",
        "Haluatko kuvailla sukupuoltasi tarkemmin?",
        "Sana näkyy kortillasi. Se ei vaikuta seuranhakuun.",
      ],
      [
        "sv-FI",
        "Icke-binär",
        "Fortsätt",
        "Hoppa över",
        "Vill du beskriva din könsidentitet med ett ord?",
        "Ditt svar syns på kortet men används aldrig för matchning.",
      ],
    ])("on a %s phone, the word after %s", async (tag, gender, go, past, question, under) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        const { server } = fakeApi();
        answeredBefore(server, "gender");
        await showStep(server);
        await press(await screen.findByRole("radio", { name: gender }));
        await press(screen.getByRole("button", { name: go }));
        await flush();
        await waitFor(() => expect(screen.getByText(question)).toBeTruthy());
        asked(question, past);
        expect(line(2)).toBe(under);
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });

    it.each([
      ["name", "What should we call you?", "Always on your card"],
      ["gender", "How do you describe yourself?", "Always on your card"],
      ["height", "How tall are you?", "Always on your card"],
      ["education", "Education", "* Needed before your card can be shown"],
      ["languages", "Which languages do you speak?", "Show on my card"],
      ["seeks", "Who are you looking for?", "Never shown to anyone. Only used for matching."],
      ["age", "What age range?", "Never shown to anyone. Only used for matching."],
      ["intent", "What are you here for?", "Show on my card"],
      ["prompts", "Questions", "On your card"],
    ])(
      "says over its button what a card shows of the answer: the %s step",
      async (step, question, words) => {
        const { server } = fakeApi();
        answeredBefore(server, step);
        await showStep(server);
        await waitFor(() => expect(screen.getByText(question)).toBeTruthy());
        expect(scrolls(screen.getByText(question))).toBe(true);
        expect(scrolls(screen.getByText(words))).toBe(false);
      },
    );

    it("names the name's field over it, as The basics does, and says no more", async () => {
      const { server } = fakeApi();
      answeredBefore(server, "name");
      await showStep(server);
      await waitFor(() => expect(screen.getByText("What should we call you?")).toBeTruthy());
      expect(drawn()).toEqual([
        "What should we call you?",
        "Name on your card",
        "Always on your card",
        "Continue",
      ]);
      const field = screen.getByLabelText("Name on your card");
      // Every step is what the card needs, so nothing is starred or said of it (#616).
      expect(field.props.accessibilityHint).toBeUndefined();
      expect(field.props.maxLength).toBe(DISPLAY_NAME_MAX);
      expect(field.props.autoCapitalize).toBe("words");
      expect(readOnly()).toBe(true);
      await type(field, "   ");
      expect(readOnly()).toBe(true);
      // A way to reach the person is said under the field as it is typed, and holds the step.
      await type(screen.getByLabelText("Name on your card"), "Aino @aino_example");
      expect(screen.getByText(CONTACT_REFUSED)).toBeTruthy();
      expect(readOnly()).toBe(true);
      await type(screen.getByLabelText("Name on your card"), " Aino ");
      expect(screen.queryByText(CONTACT_REFUSED)).toBeNull();
      expect(readOnly()).toBe(false);
      checkA11y();
      await press(onward());
      await flush();
      await waitFor(() => expect(screen.getByText("How do you describe yourself?")).toBeTruthy());
      expect(server.profile?.displayName).toBe("Aino");
    });
  });

  describe("the photos step, the grid itself (#581)", () => {
    const LEAD =
      "Hold a photo and drag it to change the order. A new photo is checked before anyone else sees it.";
    /** Everything before the photos answered: the step is next, and the questions after it. */
    const atPhotos = async () => {
      const api = fakeApi();
      answeredBefore(api.server, "photos");
      await show(<OnboardingScreen />);
      await waitFor(() => expect(screen.getByText(LEAD)).toBeTruthy());
      return api;
    };
    const reads = (calls: ReturnType<typeof fakeApi>["calls"], path: string) =>
      calls.filter((c) => c.method === "GET" && c.path === path).length;
    const backFromAPhoto = () =>
      act(async () => {
        focus();
        await settle(120);
      });

    it("opens on the grid with nothing to press first, and no screen of its own to go to", async () => {
      await atPhotos();
      asked("Two photos of you");
      expect(drawn()).toEqual([
        "Two photos of you",
        "A photo that shows your face helps people notice your profile.",
        LEAD,
        "Add a photo",
        "Continue",
      ]);
      expect(router.push).not.toHaveBeenCalled();
      expect(readOnly()).toBe(true);
      checkA11y();
    });

    it("waits for two photos, and even then for its Continue, and does not come back after it", async () => {
      const { server } = await atPhotos();
      await addPhoto(server);
      expect(readOnly()).toBe(true);
      await addPhoto(server);
      expect(readOnly()).toBe(false);
      await flush();
      // Two photos answer the step to the API, and nothing has moved.
      expect(screen.getByText("Two photos of you")).toBeTruthy();
      await goOn();
      await page("Questions");
      await backFromAPhoto();
      expect(screen.getByText("Questions")).toBeTruthy();
      expect(screen.queryByText("Two photos of you")).toBeNull();
    });

    it("stands while a photo is looked at full size and after, though the status read on the way back says two are enough", async () => {
      const { server } = await atPhotos();
      await addPhoto(server);
      await addPhoto(server);
      await press(screen.getByRole("button", { name: "Open photo 1" }));
      expect(router.push).toHaveBeenCalledWith(
        expect.objectContaining({ pathname: "/photos/[id]" }),
      );
      await backFromAPhoto();
      expect(screen.getByText("Two photos of you")).toBeTruthy();
      expect(screen.getAllByRole("button", { name: /^Open photo/ })).toHaveLength(2);
      await goOn();
      await page("Questions");
    });

    it("reads both the list and the status again at its press", async () => {
      const { server, calls } = await atPhotos();
      await addPhoto(server);
      await addPhoto(server);
      const list = reads(calls, "/photos");
      const status = reads(calls, "/onboarding");
      await press(onward());
      await flush();
      await page("Questions");
      expect(reads(calls, "/photos")).toBe(list + 1);
      expect(reads(calls, "/onboarding")).toBe(status + 1);
    });

    it("stays when a photo was refused since the list was read, says why on its tile, and goes on with another", async () => {
      const { server } = await atPhotos();
      await addPhoto(server);
      await addPhoto(server);
      expect(readOnly()).toBe(false);
      // The check's answer came after the last read: two on the phone, one to the API.
      server.photos = 1;
      server.refusedPhotos = 1;
      await press(onward());
      await flush();
      expect(screen.getByText("Two photos of you")).toBeTruthy();
      expect(screen.getByText("Not accepted. Try another photo.")).toBeTruthy();
      expect(readOnly()).toBe(true);
      await addPhoto(server);
      expect(readOnly()).toBe(false);
      await goOn();
      await page("Questions");
    });

    it("shows the upload's words for a list that could not be read, reads it again at Continue, and stays while the API says so", async () => {
      const { server, calls } = fakeApi();
      answeredBefore(server, "photos");
      const api = failingUntilOk("/photos");
      await show(<OnboardingScreen />);
      await waitFor(() => expect(screen.getByText("That didn’t work. Try again.")).toBeTruthy());
      expect(screen.getByText("Two photos of you")).toBeTruthy();
      expect(readOnly()).toBe(false);
      api.ok();
      const status = reads(calls, "/onboarding");
      await press(onward());
      await flush();
      await waitFor(() => expect(screen.getByText(LEAD)).toBeTruthy());
      expect(reads(calls, "/onboarding")).toBe(status + 1);
      expect(screen.getByText("Two photos of you")).toBeTruthy();
      expect(screen.queryByText("That didn’t work. Try again.")).toBeNull();
      expect(readOnly()).toBe(true);
    });

    it("can be passed once a photo did not go up, and home opens after the rest (#922)", async () => {
      const { server } = await atPhotos();
      const without = () => screen.queryByRole("button", { name: "Continue without this" });
      expect(without()).toBeNull();
      launch.mockResolvedValueOnce({
        canceled: false,
        assets: [{ uri: "file:///a.heic", width: 4032, height: 3024 }],
      });
      FakeXhr.answers = [
        {
          status: 500,
          body: JSON.stringify({ error: { code: "internal", message: "x", requestId: "r" } }),
        },
      ];
      await press(screen.getByRole("button", { name: "Add a photo" }));
      await flush();
      await waitFor(() => expect(without()).toBeTruthy());
      checkA11y();
      await press(without() as NonNullable<ReturnType<typeof without>>);
      await page("Questions");
      for (const { key, answer: words } of THREE) await answer(QUESTIONS[key] as string, words);
      await goOn();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
      expect(server.photos).toBe(0);
      expect(store.get(LET_IN)).toBe(currentSession()?.sessionId);
    });

    it("says a status that could not be read at Continue, and goes on once it can", async () => {
      const { server } = await atPhotos();
      await addPhoto(server);
      await addPhoto(server);
      const api = failingUntilOk("/onboarding");
      await press(onward());
      await flush();
      await waitFor(() => expect(screen.getByText(FAILED_TO_LOAD)).toBeTruthy());
      api.ok();
      await press(screen.getByRole("button", { name: "Try again" }));
      await flush();
      // A read is no Continue: the step is still the person's to end.
      await waitFor(() => expect(screen.getByText("Two photos of you")).toBeTruthy());
      await goOn();
      await page("Questions");
    });

    it("leaves for home after the celebration, drawing nothing on the way, when the photos were all that was missing", async () => {
      const { server } = fakeApi();
      allAnswered(server);
      server.photos = 1;
      await show(<OnboardingScreen />);
      await waitFor(() => expect(screen.getByText(LEAD)).toBeTruthy());
      await addPhoto(server);
      await press(onward());
      await flush();
      await pastReady();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
      expect(drawn()).toEqual([]);
    });

    it("stands until its Continue after a refusal too, once another photo makes it two", async () => {
      const { server } = await atPhotos();
      await addPhoto(server);
      await addPhoto(server);
      server.photos = 1;
      server.refusedPhotos = 1;
      await press(onward());
      await flush();
      expect(readOnly()).toBe(true);
      await addPhoto(server);
      await backFromAPhoto();
      expect(screen.getByText("Two photos of you")).toBeTruthy();
    });
  });

  describe("the steps that ask one thing, as whole-width rows (#581)", () => {
    const atGender = async () => {
      const { server } = fakeApi();
      server.consents.push(consented("terms"), consented("privacy"));
      server.profile = { displayName: "Noa", bio: null, fields: {}, prompts: [] };
      await begin();
      await waitFor(() => expect(screen.getByText("How do you describe yourself?")).toBeTruthy());
    };

    it("the gender as radios in a group, with nothing chosen until a press", async () => {
      await atGender();
      expect(screen.getByLabelText("Gender").props.accessibilityRole).toBe("radiogroup");
      expect(screen.getAllByRole("radio").map((r) => r.props.accessibilityLabel)).toEqual([
        "Woman",
        "Man",
        "Non-binary",
      ]);
      await press(row("Man"));
      expect(checked("Man")).toBe(true);
      expect(checked("Woman")).toBe(false);
      checkA11y();
    });

    it("the intent as radios in a group, a row each, one chosen at a time, and no way on until one is", async () => {
      const { server } = fakeApi();
      answeredBefore(server, "intent");
      await show(<OnboardingScreen />);
      await waitFor(() => expect(screen.getByText("What are you here for?")).toBeTruthy());
      const group = screen.getByLabelText("Looking for");
      expect(group.props.accessibilityRole).toBe("radiogroup");
      expect(group.props.className).not.toMatch(/\bflex-row\b/);
      expect(screen.getAllByRole("radio").map((r) => r.props.accessibilityLabel)).toEqual([
        "Something long-term",
        "Something casual",
        "Open to either",
        "A dance partner",
      ]);
      expect(row("Something casual").parent).toBe(group);
      expect(readOnly()).toBe(true);
      await press(row("Something casual"));
      expect(checked("Something casual")).toBe(true);
      expect(readOnly()).toBe(false);
      await press(row("Open to either"));
      expect(checked("Open to either")).toBe(true);
      expect(checked("Something casual")).toBe(false);
      checkA11y();
    });

    it("the identity label as radios in a group of its own", async () => {
      await atGender();
      await press(row("Non-binary"));
      await press(screen.getByRole("button", { name: "Continue" }));
      await flush();
      await waitFor(() =>
        expect(
          screen.getByText("Would you like to describe your gender in more detail?"),
        ).toBeTruthy(),
      );
      asked("Would you like to describe your gender in more detail?", "Skip");
      expect(drawn()[2]).toBe("Shown on your card, never used for matching.");
      const group = screen.getByLabelText("Would you like to describe your gender in more detail?");
      expect(group.props.accessibilityRole).toBe("radiogroup");
      expect(screen.getAllByRole("radio")).toHaveLength(7);
      expect(row("Genderfluid").parent).toBe(group);
    });

    it("whom one seeks as checkboxes, in no group that says one goes", async () => {
      const { server } = fakeApi();
      answeredBefore(server, "seeks");
      await begin();
      await waitFor(() => expect(screen.getByText("Who are you looking for?")).toBeTruthy());
      expect(screen.getAllByRole("checkbox").map((r) => r.props.accessibilityLabel)).toEqual([
        "Women",
        "Men",
        "Non-binary people",
        "Anyone",
      ]);
      expect(radioGroups()).toEqual([]);
    });
  });

  it("offers the identity label after a non-binary gender only, and saves the one chosen", async () => {
    const { server } = fakeApi();
    server.consents.push(consented("terms"), consented("privacy"));
    server.profile = { displayName: "Noa", bio: null, fields: {}, prompts: [] };
    await begin();
    await waitFor(() => expect(screen.getByText("How do you describe yourself?")).toBeTruthy());
    await press(row("Non-binary"));
    await press(screen.getByRole("button", { name: "Continue" }));
    await flush();
    await waitFor(() =>
      expect(
        screen.getByText("Would you like to describe your gender in more detail?"),
      ).toBeTruthy(),
    );
    checkA11y();
    await press(row("Genderfluid"));
    await press(screen.getByRole("button", { name: "Continue" }));
    await flush();
    await waitFor(() => expect(screen.getByText("How tall are you?")).toBeTruthy());
    expect(server.profile?.fields).toEqual({ identityLabel: "genderfluid" });
  });

  it("says from when a gender change is possible when one is refused for its cadence", async () => {
    const { server } = fakeApi();
    server.consents.push(consented("terms"), consented("privacy"));
    server.profile = { displayName: "Noa", bio: null, fields: {}, prompts: [] };
    server.genderFrom = "2026-11-08T10:00:00.000Z";
    await begin();
    await waitFor(() => expect(screen.getByText("How do you describe yourself?")).toBeTruthy());
    await press(row("Woman"));
    await press(screen.getByRole("button", { name: "Continue" }));
    await flush();
    await waitFor(() => expect(screen.getByText(/^You changed this recently/)).toBeTruthy());
    // One refusal, said at once: why, and from when.
    expect(
      screen.getByText(/^You changed this recently.* Next change possible: 8\.11\.2026\.$/),
    ).toBeTruthy();
  });

  it("skips the identity label on request and never offers it after another gender", async () => {
    const { server } = fakeApi();
    server.consents.push(consented("terms"), consented("privacy"));
    server.profile = { displayName: "Noa", bio: null, fields: {}, prompts: [] };
    await begin();
    await waitFor(() => expect(screen.getByText("How do you describe yourself?")).toBeTruthy());
    await press(row("Non-binary"));
    await press(screen.getByRole("button", { name: "Continue" }));
    await flush();
    await waitFor(() =>
      expect(
        screen.getByText("Would you like to describe your gender in more detail?"),
      ).toBeTruthy(),
    );
    await press(screen.getByRole("button", { name: "Skip" }));
    await waitFor(() => expect(screen.getByText("How tall are you?")).toBeTruthy());
    expect(server.profile?.fields).toEqual({});
  });

  it("keeps the age window inside the bounds and the youngest at most the oldest", async () => {
    const { server } = fakeApi({ age: 18 });
    server.consents.push(consented("terms"), consented("privacy"), consented("special_category"));
    server.profile = profileOf({ fields: { ...NEEDED, intent: "long_term" } });
    server.gender = "man";
    server.home = IN_KALLIO;
    await begin();
    await waitFor(() => expect(screen.getByText("Who are you looking for?")).toBeTruthy());
    await press(row("Anyone"));
    await press(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(screen.getByText("What age range?")).toBeTruthy());
    expect(screen.getByText("18 – 23")).toBeTruthy();
    await moveKnob("Youngest", "decrement");
    for (let i = 0; i < 6; i += 1) await moveKnob("Oldest", "decrement");
    expect(screen.getByText("18 – 18")).toBeTruthy();
    await press(onward());
    await flush();
    expect(server.ageWindow).toEqual({ min: 18, max: 18 });
    expect(server.seeks).toEqual(["woman", "man", "non_binary"]);
  });

  it("asks only whom one seeks again after a withdrawal, and keeps the age window", async () => {
    // A withdrawal of the sensitive-answers consent removes whom one seeks (#204); the window
    // is no sensitive answer and stays, so the ages are not asked again (ADR-010 §13).
    const { server, calls } = fakeApi({ age: 43 });
    server.consents.push(consented("terms"), consented("privacy"));
    server.profile = profileOf({ fields: { ...NEEDED, intent: "open_to_either" } });
    server.gender = "woman";
    server.ageWindow = { min: 35, max: 50 };
    server.home = IN_KALLIO;
    await show(<OnboardingScreen />);
    await waitFor(() => expect(screen.getByText("Who are you looking for?")).toBeTruthy());
    await press(row("Anyone"));
    await press(screen.getByLabelText("I agree to Kuutti ry processing these sensitive answers"));
    await press(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(screen.getByText("Two photos of you")).toBeTruthy());
    expect(screen.queryByText("What age range?")).toBeNull();
    expect(server.seeks).toEqual(["woman", "man", "non_binary"]);
    expect(server.ageWindow).toEqual({ min: 35, max: 50 });
    expect(calls.filter((c) => c.path === "/preferences" && c.method === "PUT")).toEqual([
      { method: "PUT", path: "/preferences", body: { seeks: ["woman", "man", "non_binary"] } },
    ]);
  });

  it("The welcome step asks for the terms and the privacy notice when they are missing after the sign-in", async () => {
    // The acceptances before the bank did not become rows (lost with the process, or a failed post).
    const { server, calls } = fakeApi();
    await show(<OnboardingScreen />);
    await waitFor(() => expect(screen.getByText(TERMS_TITLE)).toBeTruthy());
    // The one heading, the rules under it, and the two texts as links where their summaries were (#681).
    asked(TERMS_TITLE);
    expect(drawn()).toEqual([
      TERMS_TITLE,
      "Be respectful. Use photos of yourself. Don't copy or collect other members' photos or profiles.",
      "We may remove accounts that break these rules.",
      "Read the Terms of Use",
      "Read the Privacy Notice",
      ACCEPT_LINE,
      AGREE,
      "Other options",
    ]);
    // The button is never in reach with what it accepts out of sight: both stand under the list.
    expect(scrolls(screen.getByText("Read the Privacy Notice"))).toBe(true);
    expect(scrolls(screen.getByText(ACCEPT_LINE))).toBe(false);
    expect(scrolls(screen.getByRole("button", { name: AGREE }))).toBe(false);
    expect(screen.getAllByRole("link")).toHaveLength(2);
    // Nothing of keeping answers: after the bank there is an account to keep them.
    expect(screen.queryByText(/To keep your answers/)).toBeNull();
    // English is the binding text (#208): nothing calls it a translation.
    expect(screen.queryByText(/is the one that counts/)).toBeNull();
    expect(screen.queryByText(/^Step \d+ of \d+$/)).toBeNull();
    checkA11y();
    await press(screen.getByRole("button", { name: AGREE }));
    await flush();
    await waitFor(() => expect(screen.getByText("Identity verified")).toBeTruthy());
    expect(server.consents.map((c) => [c.kind, c.version, c.locale])).toEqual([
      ["terms", TERMS, "en"],
      ["privacy", PRIVACY, "en"],
    ]);
    expect(calls.filter((c) => c.method !== "GET").map((c) => c.path)).toEqual([
      "/consents",
      "/consents",
    ]);
    // This phone has them now: its next sign-in goes straight to the bank.
    expect(store.get(AGREED)).toBe("true");
  });

  it("gives the welcome step's acceptances in Finnish on a Finnish phone", async () => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: "fi-FI" }]);
    try {
      const { server } = fakeApi();
      await show(<OnboardingScreen />);
      await waitFor(() => expect(screen.getByText("Hyväksy käyttöehdot")).toBeTruthy());
      expect(screen.getByText("Lue käyttöehdot")).toBeTruthy();
      expect(screen.getByText("Lue tietosuojaseloste")).toBeTruthy();
      await press(screen.getByRole("button", { name: "Hyväksy ja jatka" }));
      await flush();
      expect(server.consents.map((c) => [c.kind, c.locale])).toEqual([
        ["terms", "fi"],
        ["privacy", "fi"],
      ]);
      expect(store.has(AGREED)).toBe(true);
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });

  it("asks somebody who chose Stadi for the sensitive answers' consent as Finnish: the binding line in Finnish, and fi on the record (#521)", async () => {
    store.set("kuutti.preference.locale", "fi-x-stadi");
    try {
      const { server } = fakeApi();
      server.consents.push(consented("terms"), consented("privacy"));
      server.profile = profileOf();
      server.gender = "non_binary";
      server.home = IN_KALLIO;
      await begin();
      await waitFor(() => expect(screen.getByText("Ketä etsit?")).toBeTruthy());
      expect(screen.getByText("Arkaluonteiset tiedot")).toBeTruthy();
      expect(screen.getByText("Tämä on käännös. Englanninkielinen teksti on sitova.")).toBeTruthy();
      await press(
        screen.getByLabelText("Annan Kuutti ry:lle luvan käsitellä näitä arkaluonteisia tietoja"),
      );
      await flush();
      expect(server.consents.at(-1)).toEqual({ ...consented("special_category"), locale: "fi" });
    } finally {
      store.delete("kuutti.preference.locale");
    }
  });

  // The legal texts are written in English and Finnish: a Swedish phone reads
  // the English, which binds, so nothing there is a translation (#208).
  it.each([
    [
      "en-US",
      "Who are you looking for?",
      "I agree to Kuutti ry processing these sensitive answers",
    ],
    [
      "sv-FI",
      "Vem söker du?",
      "Jag samtycker till att Kuutti ry behandlar de här känsliga uppgifterna",
    ],
  ])(
    "asks a %s phone for the sensitive answers' consent in the English text itself, and calls nothing a translation",
    async (tag, question, allow) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        const { server } = fakeApi();
        server.consents.push(consented("terms"), consented("privacy"));
        server.profile = profileOf();
        server.gender = "non_binary";
        server.home = IN_KALLIO;
        await begin();
        await waitFor(() => expect(screen.getByText(question)).toBeTruthy());
        expect(screen.getByText("Sensitive answers")).toBeTruthy();
        expect(screen.getByText(/^These answers are special categories/)).toBeTruthy();
        expect(screen.getByLabelText("Religion: You choose if it’s shown")).toBeTruthy();
        expect(screen.queryByText(/one that counts|som gäller|on sitova/)).toBeNull();
        await press(screen.getByLabelText(allow));
        await flush();
        expect(server.consents.at(-1)).toMatchObject({
          kind: "special_category",
          version: SPECIAL,
        });
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    },
  );

  it("stays at the welcome step, remembering nothing, when a consent there is refused", async () => {
    const { server } = fakeApi();
    const api = failingUntilOk("/consents");
    await show(<OnboardingScreen />);
    await waitFor(() => expect(screen.getByText(TERMS_TITLE)).toBeTruthy());
    await press(screen.getByRole("button", { name: AGREE }));
    await flush();
    await waitFor(() =>
      expect(screen.getByText("Something did not load. Try again.")).toBeTruthy(),
    );
    expect(screen.getByText(TERMS_TITLE)).toBeTruthy();
    expect(server.consents).toEqual([]);
    expect(store.has(AGREED)).toBe(false);
    // Pressed again once the API takes it: both land, and only then is the phone remembered.
    api.ok();
    await press(screen.getByRole("button", { name: AGREE }));
    await flush();
    await waitFor(() => expect(screen.getByText("Identity verified")).toBeTruthy());
    expect(store.has(AGREED)).toBe(true);
  });

  /** What the bank login saved of the answers held before it (#681): the walk begins at the ages. */
  function heldLanded(server: ReturnType<typeof fakeApi>["server"]) {
    server.consents.push(consented("special_category"));
    server.profile = profileOf({ displayName: "Aino" });
    server.gender = "woman";
    server.seeks = ["man"];
    server.home = IN_KALLIO;
  }

  /** Everything answered: nothing is missing. */
  function allAnswered(server: ReturnType<typeof fakeApi>["server"]) {
    server.consents.push(consented("terms"), consented("privacy"), consented("special_category"));
    server.gender = "woman";
    server.seeks = ["man"];
    server.ageWindow = { min: 30, max: 40 };
    server.profile = profileOf({ displayName: "Aino", fields: { ...NEEDED, intent: "casual" } });
    server.home = IN_KALLIO;
    server.photos = 3;
  }

  /** The API answers one path with a refusal until `ok()` is called. */
  /** `route` is a path, or one method of it: "PUT /profile". */
  function failingUntilOk(route: string, status = 500, code = "internal_error") {
    const [path, method] = route.split(" ").reverse();
    const answers = globalThis.fetch;
    let failing = true;
    globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const asked =
        new URL(request.url).pathname === path && (method ?? request.method) === request.method;
      if (failing && asked) {
        return json({ error: { code, message: "x", requestId: "r" } }, status);
      }
      return answers(input, init);
    }) as unknown as typeof fetch;
    return {
      ok: () => {
        failing = false;
      },
    };
  }

  it("leaves once whom one seeks is answered anew after a withdrawal, asking nothing else (#146)", async () => {
    // Onboarding walked once; then the sensitive-answers consent was withdrawn in
    // Settings, and whom one seeks with it. The withdrawn row stays (ADR-010 §4).
    const { server } = fakeApi();
    allAnswered(server);
    server.consents = server.consents.map((c) =>
      c.kind === "special_category" ? { ...c, withdrawnAt: "2026-10-01T10:00:00.000Z" } : c,
    );
    server.seeks = null;
    await show(<OnboardingScreen />);
    await waitFor(() => expect(screen.getByText("Who are you looking for?")).toBeTruthy());
    await press(row("Men"));
    await press(screen.getByLabelText("I agree to Kuutti ry processing these sensitive answers"));
    await press(screen.getByRole("button", { name: "Continue" }));
    await flush();
    await pastReady();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(server.seeks).toEqual(["man"]);
  });

  it("says why whom one seeks was refused and offers the consent again when it went meanwhile", async () => {
    const { server } = fakeApi();
    allAnswered(server);
    server.seeks = null;
    await show(<OnboardingScreen />);
    await waitFor(() => expect(screen.getByText("Who are you looking for?")).toBeTruthy());
    await press(row("Men"));
    // Taken back on another device while the step was open (ADR-010 §16).
    server.consents = server.consents.map((c) =>
      c.kind === "special_category" ? { ...c, withdrawnAt: "2026-10-01T10:00:00.000Z" } : c,
    );
    server.seeksRefused = true;
    await press(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() =>
      expect(screen.getByText("This field needs your explicit consent first.")).toBeTruthy(),
    );
    expect(server.seeks).toBeNull();
    // The status was read again, so the switch can be given once more.
    server.seeksRefused = false;
    await press(screen.getByLabelText("I agree to Kuutti ry processing these sensitive answers"));
    await press(screen.getByRole("button", { name: "Continue" }));
    await flush();
    await pastReady();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(server.seeks).toEqual(["man"]);
  });

  it.each([
    ["the first question they did not answer", "00530", "Education"],
    ["the home they did not give", undefined, "Where do you live?"],
  ])(
    "asks somebody whose answers the bank login could not save %s, and none they gave",
    async (_, postalCode, next) => {
      // The acceptances landed at the exchange and its read of the status failed
      // once: the answers wait in memory, and the phone saves them by itself (#922).
      const { server } = fakeApi();
      server.consents.push(consented("terms"), consented("privacy"));
      const api = globalThis.fetch;
      globalThis.fetch = jest.fn(async () => {
        throw new Error("no network");
      }) as unknown as typeof fetch;
      await saveHeldAnswers({
        name: "Aino",
        gender: "woman",
        seeks: ["man"],
        specialCategory: { version: SPECIAL, locale: "en" },
        ageWindow: { min: 28, max: 40 },
        fields: { intent: "long_term", height: 172 },
        ...(postalCode ? { postalCode } : {}),
        at: Date.now(),
      });
      globalThis.fetch = api;
      await begin();
      await page(next);
      expect(server.profile).toBeNull();
      await act(() => saveWaitingAnswers());
      await flush();
      // Saved by now, the optional answer too, and the question stands.
      expect(server.profile).toMatchObject({
        displayName: "Aino",
        fields: { intent: "long_term", height: 172 },
      });
      expect(server).toMatchObject({
        gender: "woman",
        seeks: ["man"],
        ageWindow: { min: 28, max: 40 },
        home: postalCode ? IN_KALLIO : null,
      });
      asked(next);
    },
  );

  describe("a question that fails to save after the bank (#922)", () => {
    const WITHOUT = "Continue without this";
    const way = () => screen.queryByRole("button", { name: WITHOUT });

    it("A question that fails to save after the bank can be passed", async () => {
      const { server } = fakeApi();
      server.consents.push(consented("terms"), consented("privacy"));
      server.profile = profileOf();
      server.home = IN_KALLIO;
      const api = failingUntilOk("/account/gender");
      await begin();
      await page("How do you describe yourself?");
      expect(way()).toBeNull();
      await press(row("Non-binary"));
      await goOn();
      expect(screen.getByText("Something did not load. Try again.")).toBeTruthy();
      checkA11y();
      api.ok();
      await press(screen.getByRole("button", { name: WITHOUT }));
      // The next question, with no refusal of the last and no word for a gender that is not saved.
      await page("Who are you looking for?");
      expect(screen.queryByText("Something did not load. Try again.")).toBeNull();
      expect(way()).toBeNull();
      expect(server.gender).toBeNull();
    });

    it("stands until the step goes, though the save is tried again", async () => {
      const { server } = fakeApi();
      allAnswered(server);
      server.home = null;
      const api = failingUntilOk("/account/home");
      await show(<OnboardingScreen />);
      await page("Where do you live?");
      await type(screen.getByLabelText("Postal code"), "00530");
      await press(row("Kallio"));
      await goOn();
      expect(way()).toBeTruthy();
      api.ok();
      await goOn();
      expect(server.home).toMatchObject({ showArea: true });
      await page("Profile ready!");
      expect(store.get(LET_IN)).toBeUndefined();
    });

    it("goes home from the last one, with no celebration, and remembers it", async () => {
      const { server } = fakeApi();
      allAnswered(server);
      server.profile = profileOf({ fields: { ...NEEDED, intent: "casual" }, prompts: [] });
      failingUntilOk("PUT /profile");
      await show(<OnboardingScreen />);
      await page("Questions");
      for (const { key, answer: words } of THREE) await answer(QUESTIONS[key] as string, words);
      await goOn();
      expect(screen.getByText(NOT_SAVED)).toBeTruthy();
      checkA11y();
      await press(screen.getByRole("button", { name: WITHOUT }));
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
      expect(screen.queryByText("Profile ready!")).toBeNull();
      expect(store.get(LET_IN)).toBe(currentSession()?.sessionId);
    });

    it("sends nothing of an answer left behind with the next one", async () => {
      const { server, calls } = fakeApi();
      allAnswered(server);
      const { languages: _l, education: _e, ...fields } = { ...NEEDED, intent: "casual" };
      server.profile = profileOf({ fields });
      const api = failingUntilOk("PUT /profile");
      await show(<OnboardingScreen />);
      await page("Education");
      await press(row("Doctorate"));
      await goOn();
      await press(screen.getByRole("button", { name: WITHOUT }));
      await page("Which languages do you speak?");
      api.ok();
      await press(row("Finnish"));
      await goOn();
      expect(server.profile?.fields).toEqual({ ...fields, languages: ["fi"] });
      expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1);
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    });

    it.each([
      ["en-US", "Continue", WITHOUT],
      ["fi-FI", "Jatka", "Jatka ilman tätä"],
      ["sv-FI", "Fortsätt", "Fortsätt utan det här"],
    ])(
      "goes past every question of a profile that cannot be read, on a %s phone",
      async (languageTag, _go, without) => {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
        try {
          const { server } = fakeApi();
          server.consents.push(consented("terms"), consented("privacy"));
          failingUntilOk("GET /profile");
          await begin();
          // No question of the profile can be drawn, so its failure stands in their place.
          await waitFor(() => expect(screen.getByRole("button", { name: without })).toBeTruthy());
          checkA11y();
          await press(screen.getByRole("button", { name: without }));
          // The gender is the account's own: it is asked.
          expect(screen.getAllByRole("radio")).toHaveLength(3);
        } finally {
          (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
        }
      },
    );

    it("reads the profile again on request, and asks its questions once it can", async () => {
      const { server } = fakeApi();
      server.consents.push(consented("terms"), consented("privacy"));
      const api = failingUntilOk("GET /profile");
      await begin();
      await waitFor(() => expect(screen.getByText(FAILED_TO_LOAD)).toBeTruthy());
      api.ok();
      await press(screen.getByRole("button", { name: "Try again" }));
      await flush();
      await page("What should we call you?");
    });

    it("goes home right after the terms for somebody it let in before", async () => {
      const { server } = fakeApi();
      server.member = true;
      server.consents.push(consented("privacy"));
      store.set(LET_IN, String(currentSession()?.sessionId));
      await show(<OnboardingScreen />);
      await page(TERMS_TITLE);
      await press(screen.getByRole("button", { name: AGREE }));
      await flush();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
      expect(screen.queryByText("Identity verified")).toBeNull();
    });
  });

  describe("the end of the walk", () => {
    /** Everything answered but whom one seeks, whose Continue ends the walk. */
    const toTheEnd = async () => {
      const { server } = fakeApi();
      allAnswered(server);
      server.seeks = null;
      await show(<OnboardingScreen />);
      await waitFor(() => expect(screen.getByText("Who are you looking for?")).toBeTruthy());
      await press(row("Men"));
      await press(onward());
      await flush();
      await waitFor(() =>
        expect(screen.getByRole("heading", { name: "Profile ready!" })).toBeTruthy(),
      );
    };

    it("celebrates a walk that asked something, the person's own photo in review with it, and goes home from its one button", async () => {
      await toTheEnd();
      expect(drawn()).toEqual([
        "Profile ready!",
        "Nicely done. That was the hard part.",
        "Continue",
      ]);
      // The photo is on the screen and kept from the reader: the words say it all.
      await waitFor(() =>
        expect(screen.getByLabelText("You", { includeHiddenElements: true })).toBeTruthy(),
      );
      expect(screen.queryByLabelText("You")).toBeNull();
      // Home waits for the button.
      expect(router.replace).not.toHaveBeenCalled();
      checkA11y();
      await press(onward());
      expect(router.replace).toHaveBeenCalledWith("/");
    });

    it("celebrates with the same words and button when reduce motion is on", async () => {
      jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
      await toTheEnd();
      expect(screen.getByText("Nicely done. That was the hard part.")).toBeTruthy();
      await press(onward());
      expect(router.replace).toHaveBeenCalledWith("/");
    });

    it("goes home at once when nothing was asked, with no celebration", async () => {
      const { server } = fakeApi();
      allAnswered(server);
      await show(<OnboardingScreen />);
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
      expect(screen.queryByRole("heading", { name: "Profile ready!" })).toBeNull();
    });
  });

  describe("the seeks step and a stored answer (#542)", () => {
    const TITLE = "Who are you looking for?";
    const CONSENT = "I agree to Kuutti ry processing these sensitive answers";
    const selected = checked;
    const continueDisabled = () =>
      screen.getByRole("button", { name: "Continue" }).props.accessibilityState?.disabled;
    const putsOfPreferences = (calls: ReturnType<typeof fakeApi>["calls"]) =>
      calls.filter((c) => c.path === "/preferences" && c.method === "PUT");
    /** A new wording: the API reads the old consent as none, and only that leaves an answer here. */
    const outdated = (server: ReturnType<typeof fakeApi>["server"], seeks: string[]) => {
      allAnswered(server);
      server.seeks = seeks;
      server.consents = server.consents.map((c) =>
        c.kind === "special_category" ? { ...c, version: "2026-01-older" } : c,
      );
    };
    const atTheStep = async () => {
      await show(<OnboardingScreen />);
      await waitFor(() => expect(screen.getByText(TITLE)).toBeTruthy());
    };

    it("starts from the stored answer when a new wording has outdated the consent", async () => {
      const { server } = fakeApi();
      outdated(server, ["woman", "non_binary"]);
      await atTheStep();
      expect(selected("Women")).toBe(true);
      expect(selected("Non-binary people")).toBe(true);
      expect(selected("Men")).toBe(false);
      expect(selected("Anyone")).toBe(false);
      // The consent is what is asked: its switch is off, and Continue waits for it.
      expect(screen.getByLabelText(CONSENT).props.accessibilityState?.checked).toBe(false);
      expect(continueDisabled()).toBe(true);
      checkA11y();
    });

    it("shows a stored answer of all three as Anyone", async () => {
      const { server } = fakeApi();
      outdated(server, ["woman", "man", "non_binary"]);
      await atTheStep();
      expect(selected("Anyone")).toBe(true);
    });

    it("starts empty with no answer stored, and Continue waits for one though the consent is there", async () => {
      const { server } = fakeApi();
      allAnswered(server);
      server.seeks = null;
      await atTheStep();
      for (const name of ["Women", "Men", "Non-binary people", "Anyone"]) {
        expect(selected(name)).toBe(false);
      }
      expect(continueDisabled()).toBe(true);
    });

    it("leaves it empty when the last row is taken away: the stored answer never fills it again", async () => {
      const { server, calls } = fakeApi();
      outdated(server, ["man"]);
      await atTheStep();
      await press(row("Men"));
      expect(selected("Men")).toBe(false);
      expect(continueDisabled()).toBe(true);
      // Not when the status is read again either: the answer is still stored there.
      await act(async () => {
        focus();
        await settle();
      });
      expect(screen.getByText(TITLE)).toBeTruthy();
      expect(selected("Men")).toBe(false);
      expect(putsOfPreferences(calls)).toEqual([]);
    });

    it("disables Continue again when the last row goes, whatever the consent says", async () => {
      const { server } = fakeApi();
      allAnswered(server);
      server.seeks = null;
      await atTheStep();
      await press(row("Men"));
      expect(continueDisabled()).toBe(false);
      await press(row("Men"));
      expect(continueDisabled()).toBe(true);
    });

    it("stays until Continue once the consent is given, and goes on with the stored answer", async () => {
      const { server, calls } = fakeApi();
      outdated(server, ["man"]);
      await atTheStep();
      await press(screen.getByLabelText(CONSENT));
      await flush();
      // To the API the consent alone answers the step: nothing but Continue may end it here.
      expect(screen.getByText(TITLE)).toBeTruthy();
      expect(router.replace).not.toHaveBeenCalledWith("/");
      expect(putsOfPreferences(calls)).toEqual([]);
      await press(screen.getByRole("button", { name: "Continue" }));
      await flush();
      await pastReady();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
      expect(server.seeks).toEqual(["man"]);
    });

    it.each([
      ["the change, then the consent", ["rows", "consent"]],
      ["the consent, then the change", ["consent", "rows"]],
    ])("saves a change of a stored answer: %s", async (_what, order) => {
      const { server, calls } = fakeApi();
      outdated(server, ["man"]);
      await atTheStep();
      for (const step of order) {
        if (step === "consent") {
          await press(screen.getByLabelText(CONSENT));
          await flush();
        } else {
          await press(row("Women"));
          await press(row("Men"));
        }
      }
      await press(screen.getByRole("button", { name: "Continue" }));
      await flush();
      expect(putsOfPreferences(calls)).toEqual([
        { method: "PUT", path: "/preferences", body: { seeks: ["woman"] } },
      ]);
      expect(server.seeks).toEqual(["woman"]);
      await pastReady();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    });

    it("keeps the step when that save is refused, and goes on once it lands", async () => {
      const { server } = fakeApi();
      outdated(server, ["man"]);
      await atTheStep();
      await press(screen.getByLabelText(CONSENT));
      await flush();
      server.seeksRefused = true;
      await press(screen.getByRole("button", { name: "Continue" }));
      await flush();
      expect(screen.getByText(TITLE)).toBeTruthy();
      expect(router.replace).not.toHaveBeenCalledWith("/");
      server.seeksRefused = false;
      await press(screen.getByRole("button", { name: "Continue" }));
      await flush();
      await pastReady();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    });

    it("saves what the rows say, not what was stored, when the step is still open at Continue", async () => {
      const { server, calls } = fakeApi();
      outdated(server, ["man"]);
      await atTheStep();
      await press(row("Women"));
      await press(row("Men"));
      // Taken back on another device meanwhile: the answer went, so the consent closes nothing.
      server.seeks = null;
      await press(screen.getByLabelText(CONSENT));
      await flush();
      expect(selected("Women")).toBe(true);
      expect(selected("Men")).toBe(false);
      await press(screen.getByRole("button", { name: "Continue" }));
      await flush();
      expect(putsOfPreferences(calls)).toEqual([
        { method: "PUT", path: "/preferences", body: { seeks: ["woman"] } },
      ]);
      expect(server.seeks).toEqual(["woman"]);
    });
  });

  it("says the status could not be read, and reads it again on request", async () => {
    fakeApi();
    const api = failingUntilOk("/onboarding");
    await show(<OnboardingScreen />);
    await waitFor(() => expect(screen.getByText(FAILED_TO_LOAD)).toBeTruthy());
    expect(
      screen.getByText("There’s a problem with Kumpa’s server. Try again in a moment."),
    ).toBeTruthy();
    api.ok();
    await press(screen.getByRole("button", { name: "Try again" }));
    await flush();
    await waitFor(() => expect(screen.getByText(TERMS_TITLE)).toBeTruthy());
  });

  it("says a step did not go through when the API refuses it for another reason than its cadence", async () => {
    const { server } = fakeApi();
    server.consents.push(consented("terms"), consented("privacy"));
    server.profile = { displayName: "Noa", bio: null, fields: {}, prompts: [] };
    failingUntilOk("/account/gender");
    await begin();
    await waitFor(() => expect(screen.getByText("How do you describe yourself?")).toBeTruthy());
    await press(row("Woman"));
    await press(screen.getByRole("button", { name: "Continue" }));
    await flush();
    await waitFor(() =>
      expect(screen.getByText("Something did not load. Try again.")).toBeTruthy(),
    );
    expect(screen.queryByText(/You changed this recently/)).toBeNull();
    expect(screen.getByText("How do you describe yourself?")).toBeTruthy();
  });

  describe("what a card needs of the person themselves (the maintainer, 28/12/2026)", () => {
    /** Everything answered but one field: its step is the one the walk opens. */
    const lacking = async (field: keyof typeof NEEDED) => {
      const api = fakeApi();
      allAnswered(api.server);
      const { [field]: _lacked, ...fields } = { ...NEEDED, intent: "casual" };
      api.server.profile = profileOf({ fields });
      await show(<OnboardingScreen />);
      return api;
    };

    it("saves the height the wheel stands at, turned or not", async () => {
      const { server } = await lacking("height");
      await page("How tall are you?");
      expect(
        screen.getByRole("adjustable", { name: "Height" }).props.accessibilityValue,
      ).toMatchObject({
        now: 175,
        text: "175\u00a0cm",
      });
      expect(readOnly()).toBe(false);
      await goOn();
      await page("Profile ready!");
      expect(server.profile?.fields).toMatchObject({ height: 175 });
    });

    it("waits for the level of education alone, and says which that is", async () => {
      const { server } = await lacking("education");
      await page("Education");
      expect(
        screen.getByLabelText("Education level, Needed before your card can be shown"),
      ).toBeTruthy();
      expect(readOnly()).toBe(true);
      await press(row("Aalto University"));
      expect(readOnly()).toBe(true);
      await press(row("Doctorate"));
      expect(readOnly()).toBe(false);
      await goOn();
      await page("Profile ready!");
      expect(server.profile?.fields).toMatchObject({
        education: "tohtori",
        university: ["aalto"],
      });
    });

    it("waits for one language", async () => {
      const { server } = await lacking("languages");
      await page("Which languages do you speak?");
      expect(readOnly()).toBe(true);
      await press(row("Finnish"));
      await press(row("Finnish"));
      expect(readOnly()).toBe(true);
      await press(row("Swedish"));
      await goOn();
      await page("Profile ready!");
      expect(server.profile?.fields).toMatchObject({ languages: ["sv"] });
    });

    it.each([
      ["height", "How tall are you?"],
      ["education", "Education"],
      ["languages", "Which languages do you speak?"],
    ] as const)("offers no way past the %s", async (field, title) => {
      await lacking(field);
      await page(title);
      expect(screen.queryByRole("button", { name: /^(Skip|Not now|Ask me later)$/ })).toBeNull();
    });

    it("stays at the step, its answer kept, when the save is refused", async () => {
      const { server } = await lacking("languages");
      await page("Which languages do you speak?");
      await press(row("Finnish"));
      const api = failingUntilOk("/profile");
      await goOn();
      expect(screen.getByText(NOT_SAVED)).toBeTruthy();
      asked("Which languages do you speak?");
      expect(checked("Finnish")).toBe(true);
      api.ok();
      await goOn();
      await page("Profile ready!");
      expect(server.profile?.fields).toMatchObject({ languages: ["fi"] });
    });
  });

  describe("three questions answered, the walk's last step (#891)", () => {
    const atQuestions = async (prompts: PromptAnswer[] = []) => {
      const api = fakeApi();
      allAnswered(api.server);
      api.server.profile = { ...(api.server.profile as Profile), prompts };
      await show(<OnboardingScreen />);
      await page("Questions");
      return api;
    };

    it("opens on ten of them, which another ten take the place of", async () => {
      await atQuestions();
      const shown = () =>
        screen
          .getAllByRole("button")
          .map((b) => nameOf(b as unknown as HostNode))
          .filter((name) => !["Show other questions", "Continue"].includes(name));
      const first = shown();
      expect(first).toHaveLength(10);
      expect(first).toContain("My ideal Sunday");
      expect(readOnly()).toBe(true);
      checkA11y();
      await press(screen.getByRole("button", { name: "Show other questions" }));
      const next = shown();
      expect(next).toHaveLength(10);
      expect(next.filter((name) => first.includes(name))).toEqual([]);
      asked("Questions");
    });

    it("waits for three answers, says how many are in, and saves them", async () => {
      const { server } = await atQuestions();
      await answer("My ideal Sunday", "Sauna, then nothing.");
      expect(screen.getByText("1 of 3 answered")).toBeTruthy();
      await answer("Teach me", "To whistle.");
      expect(readOnly()).toBe(true);
      // A third picked and left empty, or in spaces, is no answer.
      await answer("Overrated", "   ");
      expect(screen.getByText("2 of 3 answered")).toBeTruthy();
      expect(readOnly()).toBe(true);
      await type(screen.getByLabelText("Your answer to: Overrated"), "Brunch.");
      expect(screen.getByText("3 of 3 answered")).toBeTruthy();
      expect(readOnly()).toBe(false);
      await goOn();
      await page("Profile ready!");
      expect(server.profile?.prompts).toEqual(THREE);
    });

    it("goes on with those of the account's that are in already", async () => {
      const { server } = await atQuestions(THREE.slice(0, 2));
      expect(screen.getByDisplayValue("To whistle.")).toBeTruthy();
      expect(screen.getByText("2 of 3 answered")).toBeTruthy();
      await answer("Overrated", "Brunch.");
      await goOn();
      await page("Profile ready!");
      expect(server.profile?.prompts).toEqual(THREE);
    });

    it("puts the list on a page of its own over the answers, which its arrow and Android's back key close", async () => {
      jest.replaceProperty(Platform, "OS", "android");
      const listen = jest.spyOn(BackHandler, "addEventListener").mockReturnValue({
        remove: jest.fn(),
      });
      await atQuestions(THREE.slice(0, 2));
      expect(listen).not.toHaveBeenCalled();
      await press(screen.getByRole("button", { name: "Add a question" }));
      await page("Add a question");
      expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
      checkA11y();
      await press(screen.getByRole("button", { name: "Back" }));
      await page("Questions");
      await press(screen.getByRole("button", { name: "Add a question" }));
      const [event, onBack] = listen.mock.calls.at(-1) ?? [];
      expect(event).toBe("hardwareBackPress");
      await act(async () => expect(onBack?.({} as never)).toBe(true));
      await page("Questions");
      expect(screen.getByDisplayValue("To whistle.")).toBeTruthy();
    });

    it("says contact details under the answer as they are typed, and sends nothing while they stand", async () => {
      const { server } = await atQuestions(THREE.slice(0, 2));
      await answer("Overrated", "Write to me at 040 123 4567");
      expect(screen.getByText("3 of 3 answered")).toBeTruthy();
      expect(screen.getByText(CONTACT_REFUSED)).toBeTruthy();
      expect(readOnly()).toBe(true);
      checkA11y();
      await goOn();
      asked("Questions");
      expect(server.profile?.prompts).toEqual(THREE.slice(0, 2));
      await type(screen.getByLabelText("Your answer to: Overrated"), "Brunch.");
      expect(screen.queryByText(CONTACT_REFUSED)).toBeNull();
      await goOn();
      await page("Profile ready!");
      expect(server.profile?.prompts).toEqual(THREE);
    });

    it("says the API's refusal of an answer the phone let through, in the profile's words, and stays", async () => {
      await atQuestions(THREE.slice(0, 2));
      await answer("Overrated", "Brunch.");
      failingUntilOk("/profile", 400, "text_contact_details");
      await goOn();
      expect(screen.getByText(CONTACT_REFUSED)).toBeTruthy();
      asked("Questions");
      expect(screen.getByDisplayValue("Brunch.")).toBeTruthy();
    });
  });

  describe("the home (#514, ADR-061)", () => {
    const EXPLAIN =
      "Kumpa uses your postal code to work out how far away people live. Others see your town or area by name. Your postal code stays private.";
    const NOT_FOUND = "We can't find that code. Choose the nearest area from the list.";
    const CHOICE = "What should your card show?";
    const homeCalls = (calls: ReturnType<typeof fakeApi>["calls"]) =>
      calls.filter((c) => c.path === "/account/home");
    /** Everything but the home answered, and the photos after it. */
    const atHome = async () => {
      const api = fakeApi();
      allAnswered(api.server);
      api.server.home = null;
      api.server.photos = 0;
      await show(<OnboardingScreen />);
      await page("Where do you live?");
      return api;
    };
    const code = (digits: string) => type(screen.getByLabelText("Postal code"), digits);

    it("is asked with the field its own and nothing focused, and waits for a code", async () => {
      const { calls } = await atHome();
      expect(screen.getByText(EXPLAIN)).toBeTruthy();
      expect(screen.getByLabelText("Postal code").props.autoFocus).toBeUndefined();
      expect(screen.getAllByRole("button")).toEqual([onward()]);
      expect(readOnly()).toBe(true);
      // No list of ponds to read: the areas are on the phone.
      expect(calls.filter((c) => c.path.includes("pond"))).toEqual([]);
      checkA11y();
    });

    it("A half-typed postal code stays on the phone", async () => {
      const { calls } = await atHome();
      const sentBefore = calls.length;
      await code("005");
      expect(screen.getAllByRole("radio").length).toBeGreaterThan(1);
      expect(readOnly()).toBe(true);
      await code("00530");
      await press(row("Kallio"));
      // Nothing at all, on any path, until the step is left.
      expect(calls).toHaveLength(sentBefore);
      await goOn();
      expect(homeCalls(calls)).toEqual([
        { method: "PUT", path: "/account/home", body: { postalCode: "00530", showArea: true } },
      ]);
    });

    it("says how many areas match to a screen reader as the digits come, with no line under the field (#581)", async () => {
      jest.replaceProperty(Platform, "OS", "android");
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockClear();
      await atHome();
      await code("0053");
      expect(announce.mock.calls).toEqual([["1 area matches."]]);
      expect(screen.queryByText("1 area matches.")).toBeNull();
    });

    it("says a code that cannot become one at once, and leaves the nearest areas to choose from", async () => {
      await atHome();
      await code("99999");
      expect(screen.getByText(NOT_FOUND)).toBeTruthy();
      expect(row("9 9 9 9 0, Nuorgam")).toBeTruthy();
      expect(readOnly()).toBe(true);
      checkA11y();
    });

    it("asks on the same page what the card is to show, the town until another is chosen", async () => {
      const { server, calls } = await atHome();
      expect(screen.queryByText(CHOICE)).toBeNull();
      await code("00530");
      // One page, one question at its head: the choice stands under the code it is about.
      asked("Where do you live?");
      expect(screen.getByLabelText(CHOICE).props.accessibilityRole).toBe("radiogroup");
      expect(checked("Helsinki")).toBe(true);
      expect(checked("Kallio")).toBe(false);
      checkA11y();
      await goOn();
      await page("Two photos of you");
      expect(server.home?.showArea).toBe(false);
      expect(homeCalls(calls)).toHaveLength(1);
    });

    it("says the town alone where no area is kept, with nothing to choose", async () => {
      await atHome();
      await code("83960");
      expect(screen.getByText("On your card: Joensuu")).toBeTruthy();
      expect(screen.queryByText(CHOICE)).toBeNull();
      // The code's own row is the one option left.
      expect(screen.getAllByRole("radio")).toEqual([row("8 3 9 6 0, Koli")]);
      checkA11y();
      await goOn();
      await page("Two photos of you");
    });

    it("keeps the code and the choice when the status is read again on the way back", async () => {
      const { calls } = await atHome();
      await code("00530");
      await press(row("Kallio"));
      await act(async () => {
        focus();
        await settle(120);
      });
      asked("Where do you live?");
      expect(checked("Kallio")).toBe(true);
      expect(homeCalls(calls)).toEqual([]);
    });

    it("is not asked on a walk resumed with a home", async () => {
      const { server } = fakeApi();
      allAnswered(server);
      server.photos = 0;
      await show(<OnboardingScreen />);
      await page("Two photos of you");
      expect(screen.queryByText("Where do you live?")).toBeNull();
    });

    it("opens again for somebody active whose kept place left the list, asking nothing else", async () => {
      // Read as no home (ADR-061 §2): the status lists the step, the rest is answered.
      const { server } = fakeApi();
      allAnswered(server);
      server.home = null;
      await show(<OnboardingScreen />);
      await page("Where do you live?");
      await code("00530");
      await goOn();
      await pastReady();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    });

    it("says a code the API lacks in the same words, stays at the step, and takes another", async () => {
      const { server, calls } = await atHome();
      // On the phone's list and not on the fake API's: a build older than the API's list.
      await code("00100");
      await goOn();
      expect(screen.getByText(NOT_FOUND)).toBeTruthy();
      expect(screen.queryByText("Something did not load. Try again.")).toBeNull();
      asked("Where do you live?");
      expect(screen.getByLabelText("Postal code").props.value).toBe("00100");
      // The same code would be refused again: the way on waits for another.
      expect(readOnly()).toBe(true);
      expect(server.home).toBeNull();
      // It is said of the digits in the field and of no others: not of a code half
      // typed, and of the next one nobody knows once again.
      await code("0053");
      expect(screen.queryByText(NOT_FOUND)).toBeNull();
      await code("99999");
      expect(screen.getAllByText(NOT_FOUND)).toHaveLength(1);
      await code("00530");
      expect(screen.queryByText(NOT_FOUND)).toBeNull();
      await goOn();
      await page("Two photos of you");
      expect(homeCalls(calls)).toHaveLength(2);
    });

    it("speaks a refused save on iOS, which has no live regions, and offers the nearest areas", async () => {
      jest.replaceProperty(Platform, "OS", "ios");
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockClear();
      await atHome();
      await code("00100");
      await goOn();
      expect(announce.mock.calls).toEqual([[NOT_FOUND]]);
      expect(screen.getAllByText(NOT_FOUND)).toHaveLength(1);
      expect(screen.queryByRole("radio", { name: /^(✓ )?0 0 1 0 0, / })).toBeNull();
      expect(screen.getAllByRole("radio").length).toBeGreaterThan(0);
    });

    it("says a save that failed for another reason as a step that did not go through", async () => {
      const { server } = await atHome();
      const api = failingUntilOk("/account/home");
      await code("00530");
      await press(row("Kallio"));
      await goOn();
      expect(screen.getByText("Something did not load. Try again.")).toBeTruthy();
      asked("Where do you live?");
      expect(server.home).toBeNull();
      // Pressed again once the API takes it, the code and the choice still there.
      expect(checked("Kallio")).toBe(true);
      api.ok();
      await goOn();
      await page("Two photos of you");
      expect(server.home?.showArea).toBe(true);
    });

    it("sends one save however often its button is pressed", async () => {
      const { calls } = await atHome();
      await code("00530");
      const answers = globalThis.fetch;
      const saving = deferred<void>();
      globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname === "/account/home") await saving.promise;
        return answers(input, init);
      }) as unknown as typeof fetch;
      await press(onward());
      expect(readOnly()).toBe(true);
      await press(onward());
      await act(async () => {
        saving.resolve();
        await settle(120);
      });
      await page("Two photos of you");
      expect(homeCalls(calls)).toHaveLength(1);
    });

    // The page itself makes room for the keyboard (step-frame.test.tsx).
    it("counts a tap on a row with the keyboard up", async () => {
      await atHome();
      const scroll = screen.container.queryAll((node) => node.type === "RCTScrollView")[0];
      expect(scroll?.props.keyboardShouldPersistTaps).toBe("handled");
    });

    it("holds the page at the largest text, before the code and after it", async () => {
      jest.spyOn(PixelRatio, "getFontScale").mockReturnValue(MAX_FONT_SCALE);
      await atHome();
      for (const digits of ["0", "00530"]) {
        await code(digits);
        expect(hasCutText(screen.toJSON() as HostNode)).toBe(false);
        checkA11y();
      }
    });

    it.each([
      ["fi-FI", "Missä asut?", "Postinumero", "Mitä haluat näyttää kortillasi?", "Kallio"],
      ["sv-FI", "Var bor du?", "Postnummer", "Vad ska ditt kort visa?", "Berghäll"],
    ])("speaks %s", async (tag, title, label, choice, area) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        const { server } = fakeApi();
        allAnswered(server);
        server.home = null;
        await show(<OnboardingScreen />);
        await page(title);
        await type(screen.getByLabelText(label), "00530");
        expect(screen.getByText(choice)).toBeTruthy();
        expect(row(area)).toBeTruthy();
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });
  });

  it("takes back a label, and a gender sought, pressed a second time", async () => {
    const { server } = fakeApi();
    server.consents.push(consented("terms"), consented("privacy"));
    server.profile = profileOf();
    server.home = IN_KALLIO;
    await begin();
    await waitFor(() => expect(screen.getByText("How do you describe yourself?")).toBeTruthy());
    await press(row("Non-binary"));
    await press(screen.getByRole("button", { name: "Continue" }));
    await flush();
    await waitFor(() =>
      expect(
        screen.getByText("Would you like to describe your gender in more detail?"),
      ).toBeTruthy(),
    );
    const continueDisabled = () =>
      screen.getByRole("button", { name: "Continue" }).props.accessibilityState?.disabled;
    await press(row("Genderfluid"));
    expect(continueDisabled()).toBe(false);
    await press(row("Genderfluid"));
    expect(continueDisabled()).toBe(true);
    await press(screen.getByRole("button", { name: "Skip" }));
    await waitFor(() => expect(screen.getByText("Who are you looking for?")).toBeTruthy());
    await press(row("Women"));
    expect(checked("Women")).toBe(true);
    await press(row("Women"));
    expect(checked("Women")).toBe(false);
  });

  describe("a text that has changed on the website (#911, ADR-010 §26)", () => {
    const CHANGED = {
      terms: "We’ve updated our Terms of Use. Please read the new version and agree to continue.",
      privacy:
        "We’ve updated our Privacy Notice. Please read the new version and agree to continue.",
      both: "We’ve updated our Terms of Use and Privacy Notice. Please read the new versions and agree to continue.",
    };
    const member = () => {
      const { server, calls } = fakeApi();
      allAnswered(server);
      server.member = true;
      return { server, calls };
    };

    const asksAgain = async (moved: Partial<{ terms: string; privacy: string }>) => {
      const { server, calls } = member();
      Object.assign(server.inForce, moved);
      await show(<OnboardingScreen />);
      await waitFor(() => expect(screen.getByText(TERMS_TITLE)).toBeTruthy());
      return calls;
    };

    it("Somebody who agreed before is told that the texts have changed", async () => {
      const calls = await asksAgain({ privacy: "2099-01-1" });
      expect(screen.getByText(CHANGED.privacy)).toBeTruthy();
      // In the app they have: nothing asks for an update.
      expect(screen.queryByRole("button", { name: "Update the app" })).toBeNull();
      checkA11y();
      await press(screen.getByRole("button", { name: AGREE }));
      await flush();
      // Home at once: agreeing again made no profile, so nothing celebrates one.
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
      expect(screen.queryByRole("heading", { name: "Profile ready!" })).toBeNull();
      expect(calls.filter((c) => c.method !== "GET").map((c) => [c.path, c.body])).toEqual([
        ["/consents", { kind: "terms", locale: "en" }],
        ["/consents", { kind: "privacy", locale: "en" }],
      ]);
    });

    it("names the terms alone, or both texts, when it is they that changed", async () => {
      await asksAgain({ terms: "2099-01-1" });
      expect(screen.getByText(CHANGED.terms)).toBeTruthy();
      await screen.unmount();
      await asksAgain({ terms: "2099-01-1", privacy: "2099-02-1" });
      expect(screen.getByText(CHANGED.both)).toBeTruthy();
    });

    it("says nothing of a change to somebody still registering, who has agreed to none", async () => {
      fakeApi();
      await show(<OnboardingScreen />);
      await waitFor(() => expect(screen.getByText(TERMS_TITLE)).toBeTruthy());
      expect(screen.queryByText(/We’ve updated/)).toBeNull();
    });

    it("Somebody who does not agree can log out, take their data or delete the account", async () => {
      const { server, calls } = member();
      server.inForce.terms = "2099-01-1";
      await show(<OnboardingScreen />);
      await waitFor(() => expect(screen.getByText(TERMS_TITLE)).toBeTruthy());
      await press(screen.getByRole("button", { name: "Other options" }));
      asked("Other options");
      expect(screen.queryByRole("button", { name: AGREE })).toBeNull();
      expect(pressables(screen.toJSON() as HostNode).map(nameOf)).toEqual([
        "Back",
        "Log out",
        "Download my data",
        "Delete my account",
      ]);
      checkA11y();
      // The deletion asks first, and keeping the account changes nothing.
      await press(screen.getByRole("button", { name: "Delete my account" }));
      expect(screen.getByText("Delete your account?")).toBeTruthy();
      await press(screen.getByRole("button", { name: "Keep my account" }));
      expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
      await press(screen.getByRole("button", { name: "Back" }));
      asked(TERMS_TITLE);
      expect(screen.getByRole("button", { name: AGREE })).toBeTruthy();
    });

    it("logs out from the other options, with nothing agreed to", async () => {
      const { server, calls } = member();
      server.inForce.privacy = "2099-01-1";
      await show(<OnboardingScreen />);
      await waitFor(() => expect(screen.getByText(TERMS_TITLE)).toBeTruthy());
      await press(screen.getByRole("button", { name: "Other options" }));
      await press(screen.getByRole("button", { name: "Log out" }));
      await flush();
      expect(currentSession()).toBeNull();
      expect(calls.filter((c) => c.method !== "GET").map((c) => c.path)).toEqual(["/auth/logout"]);
    });

    it("goes back to the terms with Android's own back key, which does not leave the app", async () => {
      const { server } = member();
      server.inForce.terms = "2099-01-1";
      jest.replaceProperty(Platform, "OS", "android");
      const listen = jest.spyOn(BackHandler, "addEventListener");
      await show(<OnboardingScreen />);
      await waitFor(() => expect(screen.getByText(TERMS_TITLE)).toBeTruthy());
      await press(screen.getByRole("button", { name: "Other options" }));
      const key = listen.mock.calls.at(-1)?.[1] as undefined | (() => boolean);
      let taken: boolean | undefined;
      await act(async () => {
        taken = key?.();
      });
      expect(taken).toBe(true);
      asked(TERMS_TITLE);
    });
  });

  it("An app too old for the sensitive answers' wording offers the update and the same ways out", async () => {
    const { server, calls } = fakeApi();
    server.consents.push(consented("terms"), consented("privacy"));
    server.profile = profileOf();
    server.home = IN_KALLIO;
    server.gender = "woman";
    const answers = globalThis.fetch;
    globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
      const response = await answers(input, init);
      const request = input instanceof Request ? input : new Request(input, init);
      if (new URL(request.url).pathname !== "/onboarding") return response;
      const body = await response.json();
      return json({
        ...body,
        currentVersions: { ...body.currentVersions, special_category: "2027-01" },
      });
    }) as unknown as typeof fetch;
    await begin();
    await waitFor(() => expect(screen.getByText("Who are you looking for?")).toBeTruthy());
    expect(screen.getByText(/Update the app to continue/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Update the app" })).toBeTruthy();
    expect(
      screen.queryByLabelText("I agree to Kuutti ry processing these sensitive answers"),
    ).toBeNull();
    checkA11y();
    await press(row("Women"));
    expect(
      screen.getByRole("button", { name: "Continue" }).props.accessibilityState?.disabled,
    ).toBe(true);
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
    await press(screen.getByRole("button", { name: "Other options" }));
    asked("Other options");
    expect(screen.getByRole("button", { name: "Log out" })).toBeTruthy();
    // Back to the step, with what was chosen there still chosen.
    await press(screen.getByRole("button", { name: "Back" }));
    expect(checked("Women")).toBe(true);
    // And on without it, since this app cannot save it (#922).
    await press(screen.getByRole("button", { name: "Continue without this" }));
    await page("What age range?");
  });
});
