import { CONSENT_VERSIONS } from "@kuutti/i18n";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { currentSession, saveSession } from "@/lib/session";
import { noProblems, optionName } from "@/test/a11y";
import { fakeAudio } from "@/test/audio";
import { renderWithTheme } from "@/test/render";
import { FakeXhr } from "@/test/xhr";
import { afterAt, markAfter } from "../after/mark";
import { AFTER_STEPS, type AfterAt } from "../after/steps";
import { type HeldAnswers, keepPhoto } from "../held-answers";
import { OnboardingScreen } from "./OnboardingScreen";
import { saveHeldAnswers } from "./save-held";

// A new account after the bank (#958): what of the walk it has no answer to,
// then the screens nobody has to answer, and the end. What those screens ask
// and save is After.test.tsx's, and everybody else's way OnboardingScreen.test.tsx's.

const { __router: router, __focus: focus } = jest.requireMock("expo-router") as {
  __router: { replace: jest.Mock };
  __focus: () => void;
};
const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};
const { __files: files } = jest.requireMock("expo-file-system") as {
  __files: Map<string, string | Uint8Array>;
};
const { __audio: audio } = fakeAudio();
const MARK = "kuutti.preference.afterBank";
const LET_IN = "kuutti.preference.letIn";
const TERMS = "2026-12-1";
const PRIVACY = "2026-12-3";
const SPECIAL = String(CONSENT_VERSIONS.special_category);
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refusal = (code: string, status: number) =>
  json({ error: { code, message: "x", requestId: "r" } }, status);

const FAMILY = { hasKids: "no", wantsKids: "want" };
const WALKED = {
  height: 172,
  education: "maisteri",
  languages: ["fi"],
  ...FAMILY,
  smoking: "never",
  intent: "long_term",
};
const PROMPTS = [
  { key: "sunday", answer: "Sauna, then nothing." },
  { key: "teach_me", answer: "To whistle." },
  { key: "overrated", answer: "Brunch." },
] satisfies HeldAnswers["prompts"];
const aPhoto = (position: number) => ({
  id: `0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a0${position}`,
  blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
  width: 1600,
  height: 1200,
  state: "pending",
  rejectionReason: null,
  appealable: false,
  position,
  createdAt: "2027-01-01T12:00:00.000Z",
  caption: null,
  hidden: false,
});

/** The API with an account whose walk landed; a test takes away what did not. */
function serve() {
  const server = {
    fields: WALKED as Record<string, unknown>,
    prompts: PROMPTS as unknown[],
    photos: 2,
    terms: TERMS,
    ageWindow: { min: 18, max: 99 },
    /** Lines the API answers with an error. */
    down: new Set<string>(),
  };
  const sent: { line: string; body: Record<string, unknown> }[] = [];
  const status = () => {
    const missing = [
      ...(server.terms === TERMS ? [] : ["terms"]),
      ...["height", "education", "languages", "intent"].filter(
        (field) => server.fields[field] === undefined,
      ),
      ...(server.prompts.length >= 3 ? [] : ["prompts"]),
      ...(server.photos >= 2 ? [] : ["photos"]),
    ];
    return {
      state: "active",
      age: 36,
      gender: "woman",
      home: null,
      preferences: { seeks: ["man"], ageWindow: server.ageWindow },
      consents: { terms: TERMS, privacy: PRIVACY, specialCategory: SPECIAL },
      currentVersions: { terms: server.terms, privacy: PRIVACY, special_category: SPECIAL },
      nextChange: { gender: null },
      missing,
      complete: missing.length === 0,
    };
  };
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const line = `${request.method} ${new URL(request.url).pathname}`;
    const body = request.method === "GET" ? {} : JSON.parse((await request.text()) || "{}");
    if (request.method !== "GET") sent.push({ line, body });
    if (server.down.has(line)) return refusal("internal", 500);
    if (line === "GET /onboarding") return json(status());
    if (line === "GET /voice") return json({ voice: null });
    if (line === "GET /photos")
      return json({
        photos: Array.from({ length: server.photos }, (_, at) => aPhoto(at)),
        maxPhotos: 6,
        tips: [],
      });
    if (line === "PUT /preferences") {
      if (body.ageWindow) server.ageWindow = body.ageWindow;
      return json({ seeks: ["man"], ageWindow: server.ageWindow });
    }
    if (line === "PUT /profile") {
      server.fields = body.fields;
      server.prompts = body.prompts;
    }
    if (line === "GET /profile" || line === "PUT /profile")
      return json({
        profile: {
          displayName: "Aino",
          bio: null,
          fields: server.fields,
          prompts: server.prompts,
          hiddenFields: [],
          specialCategoryConsent: null,
          updatedAt: "2027-01-01T12:00:00.000Z",
        },
        completeness: { complete: false, missing: [] },
        home: null,
      });
    return refusal("not_found", 404);
  }) as unknown as typeof fetch;
  return { server, sent };
}

const settle = (ms = 60) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const open = async () => {
  const view = await renderWithTheme(<OnboardingScreen />);
  await settle();
  return view;
};
/** As the sign-in that made the account leaves the phone. */
const openNew = async (at: AfterAt = "start") => {
  await markAfter(at);
  return open();
};
const press = async (name: string) => {
  await fireEvent.press(await screen.findByRole("button", { name }));
  await settle();
};
const answer = (words: string, nth = 0) =>
  fireEvent.press(
    screen.getAllByRole(/^(radio|checkbox)$/, { name: optionName(words) })[nth] as never,
  );
const page = (title: string) => screen.findByRole("heading", { name: title });
const shown = (title: string) => screen.queryByRole("heading", { name: title }) !== null;
const disabled = () =>
  screen.getByRole("button", { name: "Continue" }).props.accessibilityState?.disabled;
/** Through what is left unanswered; the ages open with a range, which is an answer (the maintainer, 01/01/2027). */
const skipAll = async (from: (typeof AFTER_STEPS)[number] = "ages") => {
  for (const step of AFTER_STEPS.slice(AFTER_STEPS.indexOf(from)))
    await press(step === "ages" ? "Continue" : "Skip");
};

const RealXhr = globalThis.XMLHttpRequest;
const RealFormData = globalThis.FormData;
let sessions = 0;
beforeEach(async () => {
  sessions += 1;
  router.replace.mockReset();
  store.delete(MARK);
  store.delete(LET_IN);
  files.clear();
  audio.reset();
  FakeXhr.install();
  await saveHeldAnswers(null);
  await saveSession({
    sessionId: `6f1c1c4e-9a8e-4a0b-9c3b-${String(sessions).padStart(12, "0")}`,
    accessToken: token("access"),
    accessExpiresAt: "2030-01-01T00:15:00.000Z",
    refreshToken: `${token("family")}.${token("refresh")}`,
    refreshExpiresAt: "2030-04-01T00:00:00.000Z",
  });
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => {
  globalThis.XMLHttpRequest = RealXhr;
  globalThis.FormData = RealFormData;
});

describe("a new account after the bank (#958)", () => {
  it("reads that the identity is verified, is asked the extra questions, and ends on Profile ready", async () => {
    const { server, sent } = serve();
    await openNew();
    await page("Identity verified");
    await press("Continue");
    await page("What age range?");
    expect(screen.getByText("Extra questions 1 of 12")).toBeTruthy();
    await press("Continue");
    expect(server.ageWindow).toEqual({ min: 31, max: 41 });
    await page("Relationship structure");
    await skipAll("monogamy");
    await page("Profile ready!");
    expect(sent.map(({ line }) => line)).toEqual(["PUT /preferences"]);
    expect(await afterAt()).toBeNull();
    expect(router.replace).not.toHaveBeenCalled();
    await press("Continue");
    expect(router.replace).toHaveBeenCalledWith("/");
    expect(store.has(LET_IN)).toBe(false);
  }, 20_000);

  it("Each question after the bank can be skipped", async () => {
    const { server, sent } = serve();
    const first = await openNew();
    await page("Identity verified");
    await press("Continue");
    // The ages open with a range and have no Skip: theirs is saved, and nothing of the others.
    await page("What age range?");
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
    await press("Continue");
    for (const place of AFTER_STEPS.keys()) {
      if (place === 0) continue;
      expect(screen.getByText(`Extra questions ${place + 1} of 12`)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
      await press("Skip");
    }
    await page("Profile ready!");
    expect(sent.map(({ line }) => line)).toEqual(["PUT /preferences"]);
    expect(server.fields).toEqual(WALKED);
    await press("Continue");
    expect(router.replace).toHaveBeenCalledWith("/");

    // An account the sign-in found is asked none of them.
    await act(async () => first.unmount());
    router.replace.mockReset();
    await open();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(screen.queryByText(/^Extra questions/)).toBeNull();
  });

  it("The questions after the bank go on where they stopped", async () => {
    const { server } = serve();
    const first = await openNew("drinking");
    await page("Drinking and drugs");
    await answer("Once a month or less");
    await press("Continue");
    await page("Parties you could vote for");
    await act(async () => first.unmount());

    // Opened again: the same screen, with nothing said twice and what was answered before it saved.
    const again = await open();
    await page("Parties you could vote for");
    expect(screen.getByText("Extra questions 7 of 12")).toBeTruthy();
    expect(server.fields).toMatchObject({ drinking: "monthly_or_less" });
    await skipAll("politics");
    await page("Profile ready!");

    // Through once, they do not come back.
    await press("Continue");
    await act(async () => again.unmount());
    router.replace.mockReset();
    await open();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(screen.queryByText(/^Extra questions/)).toBeNull();
  });

  it("keeps the screen, and what is typed on it, while the status is read again or cannot be", async () => {
    const { server } = serve();
    await openNew("bio");
    await fireEvent.changeText(await screen.findByLabelText("About you"), "I own a canoe.");
    for (const down of [false, true]) {
      if (down) server.down.add("GET /onboarding");
      await act(async () => focus());
      await settle();
      expect(screen.getByDisplayValue("I own a canoe.")).toBeTruthy();
    }
  });

  it("keeps a recording that is not saved yet when answers land behind it", async () => {
    serve();
    await openNew("voice");
    await fireEvent.press(await screen.findByRole("radio", { name: "My worst joke" }));
    await press("Record");
    await screen.findByRole("button", { name: "Stop recording" });
    await act(async () => {
      for (let tenth = 0; tenth < 20; tenth += 1) audio.hear(new Array(1600).fill(900));
    });
    await press("Stop recording");
    await waitFor(() => expect(files.size).toBe(1));
    // What tells this screen that the sign-in has handed over, or that a late save got through.
    await act(async () => saveHeldAnswers({ name: "Aino", at: Date.now() }));
    await settle();
    expect(files.size).toBe(1);
    await page("Let them hear you");
  });

  it("is asked them though the screen opened before the sign-in had said that it made the account", async () => {
    const { server } = serve();
    server.terms = "2099-01-1";
    await open();
    await page("Accept terms of use");
    await markAfter("start");
    server.terms = TERMS;
    await act(async () => saveHeldAnswers({ name: "Aino", at: Date.now() }));
    await settle();
    await page("Identity verified");
    await press("Continue");
    await page("What age range?");
  });

  it("is not interrupted by new terms that come meanwhile, and reads them after", async () => {
    const { server } = serve();
    await openNew("zodiac");
    await page("Star sign");
    server.terms = "2099-01-1";
    await act(async () => focus());
    await settle();
    await page("Star sign");
    await skipAll("zodiac");
    await page("Accept terms of use");
  });

  it("reads new terms first where they wait for it", async () => {
    const { server } = serve();
    server.terms = "2099-01-1";
    await openNew("zodiac");
    await page("Accept terms of use");
    expect(shown("Star sign")).toBe(false);
  });
});

describe("what a new account's walk lacked (#958)", () => {
  const past = async () => {
    await page("Identity verified");
    await press("Continue");
  };

  it("has kids and smoking asked before the extra questions, each until it is answered", async () => {
    const { server, sent } = serve();
    const { hasKids: _h, wantsKids: _w, smoking: _s, ...older } = WALKED;
    server.fields = older;
    await openNew();
    await past();

    await page("Kids");
    expect(screen.getByText("0 of 2 answered")).toBeTruthy();
    expect(screen.getByText("Pick the one that is true for you now.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
    noProblems();
    expect(disabled()).toBe(true);
    await answer("Prefer not to say");
    // An answer like any other, with no line of its own under it (the maintainer, 01/01/2027).
    expect(screen.queryByText(/filters/)).toBeNull();
    expect(screen.getByText("1 of 2 answered")).toBeTruthy();
    expect(disabled()).toBe(true);
    await answer("Want kids");
    expect(disabled()).toBe(false);
    await press("Continue");

    await page("Smoking and nicotine");
    noProblems();
    expect(disabled()).toBe(true);
    // Other nicotine may be left: smoking alone is waited for.
    await answer("Never");
    expect(disabled()).toBe(false);
    await press("Continue");

    await page("What age range?");
    expect(sent.map(({ line }) => line)).toEqual(["PUT /profile", "PUT /profile"]);
    expect(server.fields).toEqual({
      ...older,
      hasKids: "prefer_not_to_say",
      wantsKids: "want",
      smoking: "never",
    });
  });

  it.each([
    ["wanting kids alone", { ...WALKED, wantsKids: undefined }, "Kids"],
    ["smoking alone", { ...WALKED, smoking: undefined }, "Smoking and nicotine"],
  ])("asks %s where that is what is missing", async (_what, fields, title) => {
    const { server } = serve();
    server.fields = JSON.parse(JSON.stringify(fields));
    await openNew();
    await past();
    await page(title);
  });

  it("asks nothing of them of anybody else, whose card is shown without", async () => {
    const { server } = serve();
    server.fields = { height: 172, education: "maisteri", languages: ["fi"], intent: "long_term" };
    await open();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(shown("Kids")).toBe(false);
  });

  it("asks them between the languages and what one is here for, as the walk does", async () => {
    const { server } = serve();
    server.fields = { height: 172, education: "maisteri" };
    server.prompts = [];
    await openNew();
    await past();
    await page("Which languages do you speak?");
    await answer("Finnish");
    await press("Continue");
    await page("Kids");
    await answer("No kids");
    await answer("Want kids");
    await press("Continue");
    await page("Smoking and nicotine");
    await answer("Sometimes");
    await press("Continue");
    await page("What are you here for?");
  });

  it("goes on without one that does not save, to the extra questions and then home, which says what is missing", async () => {
    const { server } = serve();
    server.fields = { ...WALKED };
    delete server.fields.height;
    server.down.add("PUT /profile");
    await openNew();
    await past();
    await page("How tall are you?");
    await press("Continue");
    await press("Continue without this");
    await page("What age range?");
    // Said to the phone at once: an app closed from here on asks it no more.
    expect(store.get(LET_IN)).toBe(currentSession()?.sessionId);
    await skipAll();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(shown("Profile ready!")).toBe(false);
  });

  it("is not asked again once the app opens among the extra questions", async () => {
    const { server } = serve();
    server.fields = { ...WALKED };
    delete server.fields.height;
    store.set(LET_IN, String(currentSession()?.sessionId));
    await openNew("pets");
    await page("Pets");
    await skipAll("pets");
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(shown("How tall are you?")).toBe(false);
  });

  it("asks none of it again of somebody who answered before the bank, though the save did not get through", async () => {
    const { server } = serve();
    server.fields = {};
    server.prompts = [];
    server.down.add("PUT /profile");
    await saveHeldAnswers({
      name: "Aino",
      fields: WALKED as HeldAnswers["fields"],
      prompts: PROMPTS,
      at: Date.now(),
    });
    await openNew();
    await past();
    await page("What age range?");
  });

  it.each([
    [
      "fi-FI",
      "Lapset",
      "Henkilöllisyys vahvistettu",
      "Jatka",
      "Valitse se, joka pitää paikkansa juuri nyt.",
    ],
    [
      "sv-FI",
      "Barn",
      "Identiteten är bekräftad",
      "Fortsätt",
      "Välj det som stämmer för dig just nu.",
    ],
  ])("asks in the phone's language: %s", async (languageTag, title, verified, go, caption) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
    try {
      const { server } = serve();
      server.fields = { ...WALKED };
      delete server.fields.hasKids;
      await openNew();
      await page(verified);
      await press(go);
      await page(title);
      expect(screen.getByText(caption)).toBeTruthy();
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });
});

describe("the photos of a new account", () => {
  const heldPhotos = async (count: number, more: Partial<HeldAnswers> = {}) => {
    const photos = await Promise.all(
      Array.from({ length: count }, (_, at) =>
        keepPhoto({
          uri: `file:///picker/${at}.jpg`,
          width: 1600,
          height: 1200,
          mimeType: "image/jpeg",
        }),
      ),
    );
    await saveHeldAnswers({ name: "Aino", photos, ...more, at: Date.now() });
  };
  const taken = (at: number) => ({ status: 201, body: JSON.stringify(aPhoto(at)) });
  const REFUSED = {
    status: 422,
    body: JSON.stringify({ error: { code: "image_unreadable", message: "x", requestId: "r" } }),
  };

  it("go up behind the extra questions, which nobody waits for them to begin", async () => {
    const { server } = serve();
    server.photos = 0;
    const waiting: (() => void)[] = [];
    const send = FakeXhr.prototype.send;
    jest.spyOn(FakeXhr.prototype, "send").mockImplementation(function (this: FakeXhr, body) {
      waiting.push(() => {
        server.photos += 1;
        send.call(this, body);
      });
    });
    FakeXhr.answers = [taken(0), taken(1)];
    await heldPhotos(2);
    await openNew();
    await page("Identity verified");
    await press("Continue");
    await page("What age range?");
    await act(async () => waiting[0]?.());
    await settle();
    await press("Continue");
    await page("Relationship structure");
    await skipAll("monogamy");
    // The second is still on its way at the end, and is waited for there.
    await page("Saving your photos");
    await act(async () => waiting[1]?.());
    await settle(120);
    await page("Profile ready!");
  }, 20_000);

  it("are said before the extra questions where the API did not take them, while they can be sent again", async () => {
    const { server } = serve();
    server.photos = 0;
    FakeXhr.answers = [REFUSED, REFUSED];
    await heldPhotos(2);
    await openNew();
    await press("Continue");
    await page("Saving your photos");
    expect(screen.getByText("2 photos couldn’t be saved.")).toBeTruthy();
    await press("Continue");
    await page("What age range?");
  });

  it("are said after them where that was not known before", async () => {
    const { server } = serve();
    server.photos = 0;
    const waiting: (() => void)[] = [];
    const send = FakeXhr.prototype.send;
    jest.spyOn(FakeXhr.prototype, "send").mockImplementation(function (this: FakeXhr, body) {
      waiting.push(() => send.call(this, body));
    });
    FakeXhr.answers = [REFUSED];
    await heldPhotos(1);
    await openNew();
    await press("Continue");
    await page("What age range?");
    await act(async () => waiting[0]?.());
    await settle();
    await page("What age range?");
    await skipAll();
    await page("Saving your photos");
    expect(screen.getByText("One photo couldn’t be saved.")).toBeTruthy();
    await press("Continue");
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
  }, 20_000);
});
