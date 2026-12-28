import { PROMPT_KEYS, PROMPTS_MAX, type PromptAnswer } from "@kuutti/schema";
import { fireEvent, screen } from "@testing-library/react-native";
import { useState } from "react";
import { noProblems } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { PromptChoices, PromptsEditor } from "./PromptsEditor";

// The prompts (#47, ADR-009 §4): the picked ones with their text and a way to
// remove each, the way to the rest while fewer than three are taken, and the
// rest, a page of their own.

let prompts: PromptAnswer[] = [];
const onAdd = jest.fn();
beforeEach(() => onAdd.mockReset());
function Harness({ initial }: { initial: PromptAnswer[] }) {
  const [draft, setDraft] = useState({ prompts: initial });
  prompts = draft.prompts;
  return <PromptsEditor draft={draft} update={(patch) => setDraft(patch)} onAdd={onAdd} />;
}
const show = (initial: PromptAnswer[] = []) => renderWithTheme(<Harness initial={initial} />);

describe("PromptsEditor", () => {
  it("has the way to the questions alone while none is taken, and picks none by itself", async () => {
    await show();
    // No heading of its own: the screen's names the prompts (#239).
    expect(screen.queryByText("Questions")).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    noProblems();
    await fireEvent.press(screen.getByRole("button", { name: "Add a question" }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(prompts).toEqual([]);
  });

  it("writes the answer to its own prompt only", async () => {
    await show([
      { key: "sunday", answer: "" },
      { key: "hidden_talent", answer: "Whistling." },
    ]);
    const answer = screen.getByLabelText("Your answer to: My ideal Sunday");
    expect(answer.props.placeholder).toBe("Your answer");
    await fireEvent.changeText(answer, "A long breakfast.");
    expect(prompts).toEqual([
      { key: "sunday", answer: "A long breakfast." },
      { key: "hidden_talent", answer: "Whistling." },
    ]);
    noProblems();
  });

  it("removes a prompt with its answer", async () => {
    await show([
      { key: "sunday", answer: "A long breakfast." },
      { key: "hidden_talent", answer: "Whistling." },
    ]);
    await fireEvent.press(
      screen.getByRole("button", { name: "Remove the question: My hidden talent" }),
    );
    expect(prompts).toEqual([{ key: "sunday", answer: "A long breakfast." }]);
    expect(screen.queryByLabelText("Your answer to: My hidden talent")).toBeNull();
  });

  it("offers nothing more to pick once three are taken", async () => {
    const three = PROMPT_KEYS.slice(0, PROMPTS_MAX).map((key) => ({ key, answer: "x" }));
    await show(three);
    expect(screen.queryByText("Add a question")).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Remove the question/ })).toHaveLength(
      PROMPTS_MAX,
    );
  });
});

describe("PromptChoices", () => {
  it("lists every question not taken yet, and picks the one pressed", async () => {
    const onPick = jest.fn();
    await renderWithTheme(
      <PromptChoices
        draft={{ prompts: [{ key: "hidden_talent", answer: "Whistling." }] }}
        onPick={onPick}
      />,
    );
    expect(screen.getAllByRole("button")).toHaveLength(PROMPT_KEYS.length - 1);
    expect(screen.queryByRole("button", { name: "My hidden talent" })).toBeNull();
    noProblems();
    await fireEvent.press(screen.getByRole("button", { name: "My ideal Sunday" }));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith("sunday");
  });
});
