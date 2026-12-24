import { act, fireEvent, screen } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { AccessibilityInfo, Platform } from "react-native";
import { turnToReview } from "@/lib/review";
import { noProblems } from "@/test/a11y";
import { deferred } from "@/test/deferred";
import { renderWithTheme } from "@/test/render";
import { dropHeldAnswers, holdAnswers, readHeldAnswers } from "../held-answers";
import { ReviewersWayIn } from "./ReviewersWayIn";

// The screen behind the signed-out screens' lock (#560, ADR-081): it says
// whom it is for and what the password does, sends what is typed to the
// build's own API, turns the phone on a yes, and says which no it was.

jest.mock("@/lib/review", () => ({ leaveReview: jest.fn(), turnToReview: jest.fn() }));
const turn = turnToReview as jest.Mock;

const { __store: store, setItemAsync } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
  setItemAsync: jest.Mock;
};

const PASSWORD = "a-review-password-of-forty-characters-0001";
const TITLE = "For app reviewers";
const WHY =
  "Apple's and Google's reviewers have no Finnish bank ID. With the password from the review notes, this phone opens Kumpa's test environment, where every person is invented.";
const NOT_YOU = "Not reviewing the app? Go back. Kumpa is used with your own bank ID.";
const LABEL = "Review password";
const SUBMIT = "Open the test environment";
const WRONG = "That is not the review password. Check the review notes and try again.";
const TOO_MANY = "Too many tries. Wait a minute and try again.";
const UNAVAILABLE = "The test environment cannot be opened right now. Try again in a while.";
const RESTART = "Close the app and open it again.";
/** The screen with nothing typed and nothing said. */
const AT_REST = [TITLE, WHY, NOT_YOU, LABEL, SUBMIT];

/** Every text on the screen, in order. */
const drawn = () => screen.queryAllByText(/./).map((node) => node.props.children as unknown);
const field = (name = LABEL) => screen.getByLabelText(name);
const button = (name = SUBMIT) => screen.getByRole("button", { name });
const dimmed = (name = SUBMIT) => button(name).props.accessibilityState?.disabled === true;
const type = (text: string) => act(async () => fireEvent.changeText(field(), text));
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
const send = async () => {
  await act(async () => fireEvent.press(button()));
  await settle();
};

const refusal = (code: string, status: number) =>
  new Response(JSON.stringify({ error: { code, message: "x", requestId: "r" } }), {
    status,
    headers: { "content-type": "application/json" },
  });
const yes = () => new Response(null, { status: 204 });

type Sent = { method: string; path: string; body: unknown; authorization: string | null };
function api(answer: () => Response | Promise<Response>): Sent[] {
  const seen: Sent[] = [];
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    seen.push({
      method: request.method,
      path: new URL(request.url).pathname,
      body: JSON.parse(await request.text()),
      authorization: request.headers.get("authorization"),
    });
    return answer();
  }) as unknown as typeof fetch;
  return seen;
}

/** What somebody answered on the first screens before any sign-in. */
const ANSWERED = { name: "Aino", postalCode: "00100" };

beforeEach(async () => {
  turn.mockReset().mockResolvedValue(true);
  await dropHeldAnswers();
  setItemAsync.mockClear();
});
afterEach(() => {
  jest.restoreAllMocks();
  (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
});

describe("ReviewersWayIn", () => {
  it("says whom it is for and what the password does, with the way back, one field and its button, and no accessibility problems", async () => {
    const seen = api(yes);
    await renderWithTheme(<ReviewersWayIn onBack={jest.fn()} />);
    expect(drawn()).toEqual(AT_REST);
    expect(screen.getByRole("heading", { name: TITLE })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(2);
    noProblems();
    // Nothing is asked of the API by looking.
    expect(seen).toEqual([]);
  });

  it("takes the password as a long, exact text: shown as typed, never corrected, capitalised or offered to a password manager", async () => {
    await renderWithTheme(<ReviewersWayIn onBack={jest.fn()} />);
    const props = field().props;
    // Shown, not dotted: it is nobody's own secret, it is long, and it is copied from a note.
    expect(props.secureTextEntry).toBeFalsy();
    // Whole, in a field that wraps, whose return key still sends.
    expect(props.multiline).toBe(true);
    expect(props.submitBehavior).toBe("blurAndSubmit");
    expect(props.returnKeyType).toBe("go");
    expect(props.autoCapitalize).toBe("none");
    expect(props.autoCorrect).toBe(false);
    expect(props.spellCheck).toBe(false);
    expect(props.autoComplete).toBe("off");
    expect(props.importantForAutofill).toBe("no");
    // The contract's longest, so the phone never sends what the API would refuse for its length.
    expect(props.maxLength).toBe(200);
    expect(props.editable).toBe(true);
  });

  it.each([
    [
      "fi-FI",
      [
        "Sovelluksen tarkastajille",
        "Applen ja Googlen tarkastajilla ei ole suomalaisia pankkitunnuksia. Tarkastusohjeiden salasanalla tämä puhelin avaa Kumpa-sovelluksen testiympäristön, jossa jokainen henkilö on keksitty.",
        "Etkö ole tarkastamassa sovellusta? Palaa takaisin. Kumpa toimii omilla pankkitunnuksillasi.",
        "Tarkastussalasana",
        "Avaa testiympäristö",
      ],
      "Takaisin",
    ],
    [
      "sv-FI",
      [
        "För appgranskare",
        "Apples och Googles granskare har inget finskt bank-ID. Med lösenordet från granskningsanteckningarna öppnar den här telefonen Kumpas testmiljö, där alla personer är påhittade.",
        "Granskar du inte appen? Gå tillbaka. Kumpa används med ditt eget bank-ID.",
        "Granskningslösenord",
        "Öppna testmiljön",
      ],
      "Tillbaka",
    ],
  ])("says it in the language of a %s phone", async (languageTag, words, back) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
    await renderWithTheme(<ReviewersWayIn onBack={jest.fn()} />);
    expect(drawn()).toEqual(words);
    expect(screen.getByLabelText(words[3] as string)).toBeTruthy();
    expect(screen.getByRole("button", { name: back })).toBeTruthy();
  });

  it("goes back by the arrow, and asks the API nothing", async () => {
    const seen = api(yes);
    const onBack = jest.fn();
    await renderWithTheme(<ReviewersWayIn onBack={onBack} />);
    await type(PASSWORD);
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([]);
    expect(turn).not.toHaveBeenCalled();
  });

  it.each([
    ["nothing", ""],
    ["a space", " "],
    ["spaces, a tab and a line break", "  \t\n "],
  ])("keeps the button dimmed, and sends nothing, with %s typed", async (_what, text) => {
    const seen = api(yes);
    await renderWithTheme(<ReviewersWayIn onBack={jest.fn()} />);
    if (text !== "") await type(text);
    expect(dimmed()).toBe(true);
    await send();
    // The keyboard's own key sends nothing either.
    await act(async () => fireEvent(field(), "submitEditing"));
    await settle();
    expect(seen).toEqual([]);
    expect(turn).not.toHaveBeenCalled();
  });

  it.each([
    ["as typed", PASSWORD, PASSWORD],
    ["without the spaces a copy brought along", `  ${PASSWORD}\n`, PASSWORD],
    [
      "without the spaces and the line break a copy put inside it, which a field that wraps would not show",
      `${PASSWORD.slice(0, 9)} \n${PASSWORD.slice(9, 20)}\t ${PASSWORD.slice(20)}`,
      PASSWORD,
    ],
    ["of one character, which the API refuses for itself", "x", "x"],
    ["at the contract's longest", "p".repeat(200), "p".repeat(200)],
  ])(
    "sends the password %s, once, with no session, and turns the phone on a yes",
    async (_what, typed, sent) => {
      const seen = api(yes);
      await renderWithTheme(<ReviewersWayIn onBack={jest.fn()} />);
      await type(typed);
      expect(dimmed()).toBe(false);
      await send();
      expect(seen).toEqual([
        { method: "POST", path: "/review/unlock", body: { password: sent }, authorization: null },
      ]);
      expect(turn).toHaveBeenCalledTimes(1);
      expect(turn).toHaveBeenCalledWith();
      // Opening: nothing is said, and nothing can be pressed or typed in the moment before the app starts again.
      expect(drawn()).toEqual(AT_REST);
      expect(dimmed()).toBe(true);
      expect(field().props.editable).toBe(false);
    },
  );

  it("sends by the keyboard's own key as by the button", async () => {
    const seen = api(yes);
    await renderWithTheme(<ReviewersWayIn onBack={jest.fn()} />);
    await type(PASSWORD);
    await act(async () => fireEvent(field(), "submitEditing"));
    await settle();
    expect(seen.map((request) => request.body)).toEqual([{ password: PASSWORD }]);
    expect(turn).toHaveBeenCalledTimes(1);
  });

  it("forgets the answers given before a sign-in, before the phone turns: no bank login saves them in the test environment", async () => {
    await holdAnswers(ANSWERED);
    let heldAtTheTurn: unknown = "never asked";
    turn.mockImplementation(async () => {
      heldAtTheTurn = await readHeldAnswers();
      return true;
    });
    api(yes);
    await renderWithTheme(<ReviewersWayIn onBack={jest.fn()} />);
    await type(PASSWORD);
    await send();
    expect(turn).toHaveBeenCalledTimes(1);
    expect(heldAtTheTurn).toBeNull();
    expect(await readHeldAnswers()).toBeNull();
  });

  it.each([
    ["a wrong password", () => refusal("review_refused", 403)],
    ["too many tries", () => refusal("rate_limited", 429)],
    ["an API that holds no password", () => refusal("not_found", 404)],
    ["no answer", () => Promise.reject(new TypeError("Network request failed"))],
  ])(
    "keeps the answers given before a sign-in at %s: nothing was turned",
    async (_what, answer) => {
      await holdAnswers(ANSWERED);
      api(answer);
      await renderWithTheme(<ReviewersWayIn onBack={jest.fn()} />);
      await type(PASSWORD);
      await send();
      expect(turn).not.toHaveBeenCalled();
      expect(await readHeldAnswers()).toMatchObject(ANSWERED);
    },
  );

  it("is dimmed while the API is asked, and a second press sends nothing more", async () => {
    const answer = deferred<Response>();
    const seen = api(() => answer.promise);
    await renderWithTheme(<ReviewersWayIn onBack={jest.fn()} />);
    await type(PASSWORD);
    await act(async () => fireEvent.press(button()));
    expect(dimmed()).toBe(true);
    expect(field().props.editable).toBe(false);
    await act(async () => fireEvent.press(button()));
    await act(async () => fireEvent(field(), "submitEditing"));
    expect(seen).toHaveLength(1);
    // The phone is not turned before the API has said yes.
    expect(turn).not.toHaveBeenCalled();
    await act(async () => answer.resolve(yes()));
    await settle();
    expect(turn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the API refuses the password", () => refusal("review_refused", 403), WRONG],
    ["the tries ran past the limit", () => refusal("rate_limited", 429), TOO_MANY],
    ["the API holds no such password", () => refusal("not_found", 404), UNAVAILABLE],
    ["the API refuses what was sent", () => refusal("validation_failed", 400), UNAVAILABLE],
    ["the API fails", () => refusal("internal_error", 500), UNAVAILABLE],
    ["something else answers", () => new Response("<html></html>", { status: 502 }), UNAVAILABLE],
    ["a code no refusal of this route has", () => refusal("toString", 403), UNAVAILABLE],
    ["nothing answers", () => Promise.reject(new TypeError("Network request failed")), UNAVAILABLE],
  ])("says so when %s, in a live region, and turns nothing", async (_what, answer, words) => {
    api(answer);
    await renderWithTheme(<ReviewersWayIn onBack={jest.fn()} />);
    await type(PASSWORD);
    await send();
    const said = screen.getByText(words);
    expect(said.props.accessibilityLiveRegion).toBe("assertive");
    expect(drawn()).toEqual([...AT_REST, words]);
    expect(turn).not.toHaveBeenCalled();
    // What was typed stays, to be corrected, and the button is there again.
    expect(field().props.value).toBe(PASSWORD);
    expect(field().props.editable).toBe(true);
    expect(dimmed()).toBe(false);
    noProblems();
  });

  it.each([
    [
      "fi-FI",
      "Avaa testiympäristö",
      "Tarkastussalasana",
      [
        [
          "review_refused",
          403,
          "Tämä ei ole tarkastussalasana. Tarkista se tarkastusohjeista ja yritä uudelleen.",
        ],
        ["rate_limited", 429, "Liian monta yritystä. Odota minuutti ja yritä uudelleen."],
        [
          "not_found",
          404,
          "Testiympäristöä ei voi avata juuri nyt. Yritä hetken päästä uudelleen.",
        ],
      ],
    ],
    [
      "sv-FI",
      "Öppna testmiljön",
      "Granskningslösenord",
      [
        [
          "review_refused",
          403,
          "Det där är inte granskningslösenordet. Kontrollera granskningsanteckningarna och försök igen.",
        ],
        ["rate_limited", 429, "För många försök. Vänta en minut och försök igen."],
        ["not_found", 404, "Testmiljön kan inte öppnas just nu. Försök igen om en stund."],
      ],
    ],
  ] as const)(
    "says each refusal in the language of a %s phone",
    async (languageTag, submit, label, refusals) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
      for (const [code, status, words] of refusals) {
        api(() => refusal(code, status));
        const view = await renderWithTheme(<ReviewersWayIn onBack={jest.fn()} />);
        await act(async () => fireEvent.changeText(field(label), PASSWORD));
        await act(async () => fireEvent.press(button(submit)));
        await settle();
        expect(screen.getByText(words)).toBeTruthy();
        await view.unmount();
      }
    },
  );

  it("says a refusal aloud on an iPhone, and the same words again for the next one", async () => {
    jest.replaceProperty(Platform, "OS", "ios");
    const said = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions");
    api(() => refusal("review_refused", 403));
    await renderWithTheme(<ReviewersWayIn onBack={jest.fn()} />);
    await type(PASSWORD);
    said.mockClear();
    await send();
    expect(said.mock.calls).toEqual([[WRONG, { queue: true }]]);
    await send();
    expect(said.mock.calls).toEqual([
      [WRONG, { queue: true }],
      [WRONG, { queue: true }],
    ]);
  });

  it("takes the words away as soon as the password is typed again, and while the next try is asked", async () => {
    api(() => refusal("review_refused", 403));
    await renderWithTheme(<ReviewersWayIn onBack={jest.fn()} />);
    await type(PASSWORD);
    await send();
    expect(screen.getByText(WRONG)).toBeTruthy();
    await type(`${PASSWORD}2`);
    expect(drawn()).toEqual(AT_REST);

    await send();
    expect(screen.getByText(WRONG)).toBeTruthy();
    const answer = deferred<Response>();
    api(() => answer.promise);
    await act(async () => fireEvent.press(button()));
    expect(drawn()).toEqual(AT_REST);
    await act(async () => answer.resolve(refusal("rate_limited", 429)));
    await settle();
    expect(drawn()).toEqual([...AT_REST, TOO_MANY]);
  });

  it("asks the person to start the app again when the phone was turned and would not restart", async () => {
    api(yes);
    turn.mockResolvedValue(false);
    await renderWithTheme(<ReviewersWayIn onBack={jest.fn()} />);
    await type(PASSWORD);
    await send();
    expect(screen.getByText(RESTART).props.accessibilityLiveRegion).toBe("assertive");
    expect(drawn()).toEqual([...AT_REST, RESTART]);
    expect(dimmed()).toBe(false);
  });

  it("says the test environment cannot be opened when the phone would not keep the mark", async () => {
    api(yes);
    turn.mockRejectedValue(new Error("the keychain is locked"));
    await renderWithTheme(<ReviewersWayIn onBack={jest.fn()} />);
    await type(PASSWORD);
    await send();
    expect(drawn()).toEqual([...AT_REST, UNAVAILABLE]);
    expect(dimmed()).toBe(false);
  });

  it("keeps nothing of the password on the phone, accepted or refused", async () => {
    const answers = [() => refusal("review_refused", 403), yes];
    api(() => (answers.shift() as () => Response)());
    await renderWithTheme(<ReviewersWayIn onBack={jest.fn()} />);
    await type(PASSWORD);
    await send();
    await send();
    expect(turn).toHaveBeenCalledTimes(1);
    expect(setItemAsync.mock.calls.flat().join("\n")).not.toContain(PASSWORD);
    expect([...store.entries()].flat().join("\n")).not.toContain(PASSWORD);
  });
});
