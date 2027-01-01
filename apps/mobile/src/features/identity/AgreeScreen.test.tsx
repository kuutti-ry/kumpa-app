import { CONSENT_VERSIONS } from "@kuutti/i18n";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import * as SecureStore from "expo-secure-store";
import { useState } from "react";
import { AppState } from "react-native";
import { noProblems } from "@/test/a11y";
import { deferred } from "@/test/deferred";
import { renderWithTheme } from "@/test/render";
import { AgreeScreen } from "./AgreeScreen";
import { dropAgreements, heldAgreements, holdAgreements } from "./agreements";
import { dropHeldAnswers, type HeldAnswers, holdAnswers, readHeldAnswers } from "./held-answers";

/**
 * The last screen before the bank (the maintainer, 01/01/2027; ADR-010 §22,
 * §23): the terms and the privacy notice, which the button accepts, and the
 * consent for sensitive answers, a switch of its own that the button waits for.
 * The card itself is SensitiveConsent.test.tsx's, the way to the bank and what
 * is sent there SignInScreen.newcomer.test.tsx's.
 */

const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};
const HELD = "kuutti.heldAnswers";
const ALLOW = "I agree to Kuutti ry processing these sensitive answers";
const AGREE = "Agree and continue";
const SAVE =
  "To save your answers, accept the terms and verify your identity with your bank. This creates your account.";
const GIVEN = { version: String(CONSENT_VERSIONS.special_category), locale: "en" } as const;
const ANSWERS = { name: "Aino", seeks: ["man"] } satisfies Partial<HeldAnswers>;

const button = (name: string) => screen.getByRole("button", { name });
const disabled = (name: string) => button(name).props.accessibilityState?.disabled === true;
const consent = () => screen.getByRole("switch", { name: ALLOW });
const isOn = () => consent().props.accessibilityState?.checked === true;
const stored = () => JSON.parse(store.get(HELD) ?? "null") as HeldAnswers | null;

const onAgreed = jest.fn();
const onHeld = jest.fn();
const onBack = jest.fn();
/** The screen as the sign-in has it: what it holds comes back as what is held. */
function Harness({ start, newcomer }: { start: HeldAnswers | null; newcomer: boolean }) {
  const [held, setHeld] = useState(start);
  return (
    <AgreeScreen
      back={{ label: "Back", onPress: onBack }}
      newcomer={newcomer}
      held={held}
      onHeld={(now) => {
        onHeld(now);
        setHeld(now);
      }}
      onAgreed={onAgreed}
    />
  );
}
/** A newcomer's, with the answers held and the consent among them or not: given just now, with the terms. */
async function opened(specialCategory?: HeldAnswers["specialCategory"]) {
  const start = await holdAnswers({ ...ANSWERS, specialCategory });
  if (specialCategory) holdAgreements({ locale: "en", sensitive: true });
  return renderWithTheme(<Harness start={start} newcomer />);
}
/** The keychain's next write, held until the test lets it go. */
function holdTheWrite() {
  const turn = deferred<void>();
  const write = SecureStore.setItemAsync as jest.Mock;
  const plain = write.getMockImplementation() as (...args: unknown[]) => Promise<void>;
  write.mockClear();
  write.mockImplementationOnce(async (...args: unknown[]) => {
    await turn.promise;
    return plain(...args);
  });
  return { write, letGo: () => act(async () => turn.resolve()) };
}

beforeEach(async () => {
  await dropHeldAnswers();
  dropAgreements();
  for (const mock of [onAgreed, onHeld, onBack]) mock.mockReset();
});
afterEach(() => (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]));

describe("AgreeScreen", () => {
  it("has the terms, the privacy notice and the consent on one screen, the consent a switch that is off", async () => {
    await opened();
    expect(screen.getByRole("heading", { name: "Accept terms of use" })).toBeTruthy();
    expect(screen.getByText(SAVE)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Read the Terms of Use" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Read the Privacy Notice" })).toBeTruthy();
    // What the button accepts is said, and the consent is not among it (GDPR art. 9).
    expect(
      screen.getByText(
        "By tapping Agree and continue, you accept our Terms of Use and our Privacy Notice.",
      ),
    ).toBeTruthy();
    expect(screen.getAllByRole("switch")).toHaveLength(1);
    expect(isOn()).toBe(false);
    noProblems();
  });

  it("goes nowhere without the consent, and holds nothing of it", async () => {
    await opened();
    const before = store.get(HELD);
    expect(disabled(AGREE)).toBe(true);
    await fireEvent.press(button(AGREE));
    // Turned on and off again, it is no consent either.
    await fireEvent.press(consent());
    expect(disabled(AGREE)).toBe(false);
    await fireEvent.press(consent());
    expect(disabled(AGREE)).toBe(true);
    await fireEvent.press(button(AGREE));
    expect(onAgreed).not.toHaveBeenCalled();
    expect(heldAgreements()).toBeNull();
    expect(store.get(HELD)).toBe(before);
  });

  it.each([
    ["en-US", "en", AGREE],
    ["fi-FI", "fi", "Hyväksy ja jatka"],
    ["sv-FI", "sv", "Godkänn och fortsätt"],
  ])(
    "holds the consent with the answers, and both as read on a %s phone, before it goes on",
    async (languageTag, locale, agree) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
      await opened();
      await fireEvent.press(screen.getByRole("switch"));
      // The button gives it: a switch that is only on is not held.
      expect(stored()).not.toHaveProperty("specialCategory");
      // By the time it goes on, the bank's button finds all of it (`start` in SignInScreen).
      const found = { store: stored(), handed: undefined as unknown, agreed: heldAgreements() };
      onAgreed.mockImplementation(() => {
        found.store = stored();
        found.handed = onHeld.mock.calls.at(-1)?.[0];
        found.agreed = heldAgreements();
      });
      await fireEvent.press(button(agree));
      await waitFor(() => expect(onAgreed).toHaveBeenCalledTimes(1));
      const all = { ...ANSWERS, specialCategory: { ...GIVEN, locale } };
      expect(found.store).toMatchObject(all);
      expect(found.handed).toMatchObject(all);
      expect(found.agreed).toEqual({ locale, sensitive: true });
    },
  );

  // Both outlive the screen: the consent with the answers, for thirty days, and
  // the acceptances for ten minutes, which somebody else can have given since.
  it.each<[string, () => void]>([
    ["the app was closed since", () => dropAgreements()],
    ["the terms were accepted alone since", () => holdAgreements({ locale: "en" })],
    [
      "the terms were accepted by somebody with an account",
      () => holdAgreements({ locale: "en", sensitive: false }),
    ],
  ])("asks for a consent held before again where %s", async (_what, since) => {
    const start = await holdAnswers({ ...ANSWERS, specialCategory: GIVEN });
    holdAgreements({ locale: "en", sensitive: true });
    since();
    await renderWithTheme(<Harness start={start} newcomer />);
    expect(isOn()).toBe(false);
    expect(disabled(AGREE)).toBe(true);
    await fireEvent.press(consent());
    await fireEvent.press(button(AGREE));
    await waitFor(() => expect(onAgreed).toHaveBeenCalledTimes(1));
    expect(heldAgreements()).toEqual({ locale: "en", sensitive: true });
  });

  it("turns the switch off as the app is left, and not as it is only covered", async () => {
    let told: (state: string) => void = () => undefined;
    const remove = jest.fn();
    const listen = AppState.addEventListener as unknown as jest.Mock;
    const plain = listen.getMockImplementation();
    listen.mockImplementation((_event: string, now: typeof told) => {
      told = now;
      return { remove };
    });
    try {
      const view = await opened();
      await fireEvent.press(consent());
      await act(async () => told("inactive"));
      expect(isOn()).toBe(true);
      await act(async () => told("background"));
      await act(async () => told("active"));
      expect(isOn()).toBe(false);
      expect(disabled(AGREE)).toBe(true);
      await view.unmount();
      expect(remove).toHaveBeenCalledTimes(1);
    } finally {
      listen.mockImplementation(plain);
    }
  });

  it("opens with a consent given just now still given, and asks nothing more", async () => {
    await opened(GIVEN);
    expect(isOn()).toBe(true);
    expect(disabled(AGREE)).toBe(false);
    await fireEvent.press(button(AGREE));
    await waitFor(() => expect(onAgreed).toHaveBeenCalledTimes(1));
    expect(stored()?.specialCategory).toEqual(GIVEN);
  });

  it("takes a consent back as its switch goes off, the answers still held, and waits for it again", async () => {
    await opened(GIVEN);
    await fireEvent.press(consent());
    await waitFor(() => expect(stored()).not.toHaveProperty("specialCategory"));
    expect(await readHeldAnswers()).toMatchObject(ANSWERS);
    // The screen above has it from here on, and so does its bank button.
    expect(onHeld.mock.calls.at(-1)?.[0]).not.toHaveProperty("specialCategory");
    expect(isOn()).toBe(false);
    expect(disabled(AGREE)).toBe(true);
    expect(onAgreed).not.toHaveBeenCalled();
    // Given again, it goes on.
    await fireEvent.press(consent());
    await fireEvent.press(button(AGREE));
    await waitFor(() => expect(onAgreed).toHaveBeenCalledTimes(1));
    expect(stored()?.specialCategory).toEqual(GIVEN);
  });

  it.each<[string, HeldAnswers["specialCategory"], () => ReturnType<typeof button>]>([
    ["given", undefined, () => button(AGREE)],
    ["taken back", GIVEN, consent],
  ])("lets nothing be pressed while a consent is %s", async (_what, start, what) => {
    await opened(start);
    if (!start) await fireEvent.press(consent());
    const { write, letGo } = holdTheWrite();
    await fireEvent.press(what());
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect([
      disabled(AGREE),
      disabled("Back"),
      consent().props.accessibilityState?.disabled,
    ]).toEqual([true, true, true]);
    for (const one of [button(AGREE), button("Back"), consent()]) await fireEvent.press(one);
    expect(onBack).not.toHaveBeenCalled();
    expect(onAgreed).not.toHaveBeenCalled();
    await letGo();
    await waitFor(() => expect(disabled("Back")).toBe(false));
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("goes on where the phone's store refuses the consent, which is given for this run then", async () => {
    await opened();
    await fireEvent.press(consent());
    (SecureStore.setItemAsync as jest.Mock).mockRejectedValueOnce(new Error("full"));
    await fireEvent.press(button(AGREE));
    await waitFor(() => expect(onAgreed).toHaveBeenCalledTimes(1));
    expect(onHeld.mock.calls.at(-1)?.[0]).toMatchObject({ ...ANSWERS, specialCategory: GIVEN });
  });

  it("hands nothing on of answers that were removed while the consent waited for the keychain", async () => {
    await opened();
    await fireEvent.press(consent());
    const { write, letGo } = holdTheWrite();
    await fireEvent.press(button(AGREE));
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    const gone = dropHeldAnswers();
    await letGo();
    await gone;
    expect(onHeld).not.toHaveBeenCalled();
  });

  it("asks somebody with an account for the terms alone", async () => {
    // Somebody else's answers can be held on the phone: nothing of them changes.
    const start = await holdAnswers(ANSWERS);
    const before = store.get(HELD);
    await renderWithTheme(<Harness start={start} newcomer={false} />);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByText(SAVE)).toBeNull();
    expect(disabled(AGREE)).toBe(false);
    noProblems();
    await fireEvent.press(button(AGREE));
    await waitFor(() => expect(onAgreed).toHaveBeenCalledTimes(1));
    expect(heldAgreements()).toEqual({ locale: "en", sensitive: false });
    expect(store.get(HELD)).toBe(before);
  });
});
