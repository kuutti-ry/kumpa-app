import { PROMPT_KEYS, type PromptAnswer, type PromptKey } from "@kuutti/schema";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { useState } from "react";
import { AccessibilityInfo, Text } from "react-native";
import { readPreference, writePreference } from "@/lib/preferences";
import { type HostNode, nameOf, noProblems, pressables } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { usePrompts } from "./PromptsEditor";

// The questions a person answers (#891; #47, ADR-009 §4): the list, ten of the
// hundred at a time with a button for ten others, and a card for each picked:
// three stay, and six are the most.

jest.mock("@/lib/preferences", () => ({
  ...jest.requireActual("@/lib/preferences"),
  readPreference: jest.fn(),
  writePreference: jest.fn(async () => undefined),
}));

/** The questions in the list's own order: what a screen shows can be named. */
const DECK = { order: PROMPT_KEYS.map((_, place) => place), at: 0 };
const kept = (deck: { order: readonly number[]; at: number } | null) =>
  jest.mocked(readPreference).mockResolvedValue(deck && JSON.stringify(deck));

let prompts: PromptAnswer[] = [];
/** A page as the walk, onboarding and the profile draw it: the list with its corner, or the cards. */
function Page({ initial }: { initial: PromptAnswer[] }) {
  const [draft, setDraft] = useState(initial);
  prompts = draft;
  const { open, over, title, close, at, corner, choices, cards } = usePrompts(draft, setDraft);
  return (
    <>
      <Text testID="page">{JSON.stringify({ open, over, title, at })}</Text>
      <Text onPress={close}>Back</Text>
      {open && corner}
      {open ? choices : cards}
    </>
  );
}
const show = async (initial: PromptAnswer[] = []) => {
  const page = await renderWithTheme(<Page initial={initial} />);
  // The kept order is read in a moment.
  await act(async () => undefined);
  return page;
};
const page = () => JSON.parse(String(screen.getByTestId("page").props.children));
const answered = (...keys: PromptKey[]): PromptAnswer[] =>
  keys.map((key) => ({ key, answer: `About ${key}` }));

/** The first questions of the list, in its words. */
const FIRST = [
  "sunday",
  "proud_of",
  "argue_about",
  "unpopular_opinion",
  "teach_me",
  "first_date",
  "never_again",
  "overrated",
  "hidden_talent",
  "last_laugh",
] as const satisfies readonly PromptKey[];
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const questions = () =>
  screen
    .getAllByRole("button")
    .map((node) => nameOf(node as unknown as HostNode))
    .filter((name) => name !== "Show other questions");

beforeEach(() => {
  kept(DECK);
  jest.mocked(writePreference).mockClear();
});

describe("the list of questions", () => {
  it("is the page itself while none is picked, with nothing to go back to", async () => {
    await show();
    expect(page()).toMatchObject({ open: true, over: false, title: "Add a question", at: 0 });
    expect(questions()).toHaveLength(10);
    expect(prompts).toEqual([]);
    noProblems();
  });

  it("shows ten others at a press of its corner, says so, and remembers how far it went", async () => {
    const said = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockClear();
    await show();
    const first = questions();
    await fireEvent.press(button("Show other questions"));
    const second = questions();
    expect(second).toHaveLength(10);
    expect(second.filter((one) => first.includes(one))).toEqual([]);
    expect(page().at).toBe(10);
    expect(said.mock.calls).toEqual([["Other questions", { queue: true }]]);
    expect(writePreference).toHaveBeenCalledTimes(1);
    expect(writePreference).toHaveBeenCalledWith("promptDeck", JSON.stringify({ ...DECK, at: 10 }));
  });

  it("goes on where this phone left it, in its order", async () => {
    kept({ ...DECK, at: 90 });
    await show();
    expect(page().at).toBe(90);
    const last = questions();
    await fireEvent.press(button("Show other questions"));
    // After the hundredth it begins again.
    expect(page().at).toBe(0);
    expect(questions().filter((one) => last.includes(one))).toEqual([]);
  });

  it("shuffles once on a phone that kept no order, and keeps it", async () => {
    kept(null);
    await show();
    expect(questions()).toHaveLength(10);
    expect(writePreference).toHaveBeenCalledTimes(1);
    const [name, raw] = jest.mocked(writePreference).mock.calls[0] ?? [];
    expect(name).toBe("promptDeck");
    const { order, at } = JSON.parse(String(raw));
    expect(at).toBe(0);
    expect([...order].sort((a: number, b: number) => a - b)).toEqual(DECK.order);
  });

  it("offers nothing to press until the kept order is read", async () => {
    jest.mocked(readPreference).mockReturnValue(new Promise(() => undefined));
    await show();
    expect(questions()).toEqual([]);
    expect(button("Show other questions").props.accessibilityState).toMatchObject({
      disabled: true,
    });
    await fireEvent.press(button("Show other questions"));
    expect(writePreference).not.toHaveBeenCalled();
  });

  it("does nothing with an order that comes after the page has gone", async () => {
    let arrive: (raw: string | null) => void = () => undefined;
    jest.mocked(readPreference).mockReturnValue(new Promise((resolve) => (arrive = resolve)));
    const { unmount } = await show();
    await unmount();
    await act(async () => arrive(null));
    expect(writePreference).not.toHaveBeenCalled();
  });
});

describe("picking a question", () => {
  it("opens its card with the keyboard in its field, once", async () => {
    await show();
    const [first = ""] = questions();
    await fireEvent.press(button(first));
    expect(prompts).toEqual([{ key: "sunday", answer: "" }]);
    expect(page()).toMatchObject({ open: false, over: false });
    const field = screen.getByLabelText("Your answer to: My ideal Sunday");
    expect(field.props.placeholder).toBe("Your answer");
    expect(field.props.autoFocus).toBe(true);
    await fireEvent(field, "focus");
    expect(screen.getByLabelText("Your answer to: My ideal Sunday").props.autoFocus).toBe(false);
    noProblems();
  });

  it("leaves the keyboard down for a question already there", async () => {
    await show(answered("sunday"));
    expect(screen.getByLabelText("Your answer to: My ideal Sunday").props.autoFocus).toBe(false);
  });

  it("adds a second from the list over the cards, without those picked, and goes back without one", async () => {
    await show(answered("sunday"));
    await fireEvent.press(button("Add a question"));
    expect(page()).toMatchObject({ open: true, over: true, title: "Add a question" });
    expect(questions()).not.toContain("My ideal Sunday");
    expect(questions()).toHaveLength(10);
    await fireEvent.press(screen.getByText("Back"));
    expect(page()).toMatchObject({ open: false, over: false });
    expect(prompts).toEqual(answered("sunday"));
    await fireEvent.press(button("Add a question"));
    await fireEvent.press(button("My hidden talent"));
    expect(prompts).toEqual([...answered("sunday"), { key: "hidden_talent", answer: "" }]);
  });

  it("writes an answer to its own question only, each line break in it a space (the maintainer, 01/01/2027)", async () => {
    await show(answered("sunday", "hidden_talent"));
    await fireEvent.changeText(
      screen.getByLabelText("Your answer to: My ideal Sunday"),
      "A long \n\n breakfast.",
    );
    expect(prompts).toEqual([
      { key: "sunday", answer: "A long breakfast." },
      ...answered("hidden_talent"),
    ]);
  });
});

describe("one more on top (the maintainer, 28/12/2026)", () => {
  /** The button and the answers' fields, from the page's top down. */
  const down = () =>
    pressables(screen.toJSON() as HostNode | HostNode[])
      .map(nameOf)
      .filter((name) => /^(Add a question|Your answer to: )/.test(name));

  it("stands over the answers, the newest of them first, and the card keeps the order they were picked in", async () => {
    await show(answered("sunday", "teach_me"));
    expect(down()).toEqual([
      "Add a question",
      "Your answer to: Teach me",
      "Your answer to: My ideal Sunday",
    ]);
    await fireEvent.press(button("Add a question"));
    await fireEvent.press(button("My hidden talent"));
    expect(down()).toEqual([
      "Add a question",
      "Your answer to: My hidden talent",
      "Your answer to: Teach me",
      "Your answer to: My ideal Sunday",
    ]);
    expect(prompts.map(({ key }) => key)).toEqual(["sunday", "teach_me", "hidden_talent"]);
  });

  it("goes with the sixth, and the answers stay where they were", async () => {
    await show(answered(...FIRST.slice(0, 6)));
    expect(down()).toHaveLength(6);
    expect(down()[0]).toBe("Your answer to: A good first date is");
    expect(down().at(-1)).toBe("Your answer to: My ideal Sunday");
  });

  it("says contact details under the answer that carries them, and under no other", async () => {
    await show(answered("sunday", "teach_me"));
    await fireEvent.changeText(
      screen.getByLabelText("Your answer to: My ideal Sunday"),
      "Call 040 123 4567",
    );
    const said = screen.getByText(/^Remove any e-mail addresses, links/).props.children;
    const hint = (question: string) =>
      screen.getByLabelText(`Your answer to: ${question}`).props.accessibilityHint;
    expect(hint("My ideal Sunday")).toBe(said);
    expect(hint("Teach me")).toBeUndefined();
  });
});

describe("three to six answers (the maintainer, 28/12/2026)", () => {
  it.each([1, 2, 3])(
    "changes a question and takes none away while %i are picked",
    async (count) => {
      await show(answered(...FIRST.slice(0, count)));
      expect(screen.queryByRole("button", { name: /^Remove the question/ })).toBeNull();
      expect(screen.getAllByRole("button", { name: /^Change the question/ })).toHaveLength(count);
      expect(button("Add a question")).toBeTruthy();
    },
  );

  it("puts another question in the place of one, with the answer already written", async () => {
    await show(answered("sunday", "teach_me", "first_date"));
    await fireEvent.press(button("Change the question: My ideal Sunday"));
    expect(page()).toMatchObject({ open: true, over: true, title: "Change question" });
    await fireEvent.press(button("My hidden talent"));
    expect(prompts).toEqual([
      { key: "hidden_talent", answer: "About sunday" },
      ...answered("teach_me", "first_date"),
    ]);
    expect(screen.getByLabelText("Your answer to: My hidden talent").props.autoFocus).toBe(true);
  });

  it("lets a fourth go, and then none", async () => {
    await show(answered("sunday", "teach_me", "first_date", "hidden_talent"));
    expect(screen.queryByRole("button", { name: /^Change the question/ })).toBeNull();
    await fireEvent.press(button("Remove the question: My ideal Sunday"));
    expect(prompts).toEqual(answered("teach_me", "first_date", "hidden_talent"));
    expect(screen.queryByRole("button", { name: /^Remove the question/ })).toBeNull();
  });

  it("offers no seventh", async () => {
    await show(answered(...FIRST.slice(0, 5)));
    expect(button("Add a question")).toBeTruthy();
    await show(answered(...FIRST.slice(0, 6)));
    expect(screen.queryByRole("button", { name: "Add a question" })).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Remove the question/ })).toHaveLength(6);
    noProblems();
  });
});
