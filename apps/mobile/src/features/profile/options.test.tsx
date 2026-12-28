import { fireEvent, screen } from "@testing-library/react-native";
import type { ReactNode, Ref } from "react";
import { AccessibilityInfo, Text, type View } from "react-native";
import { Choice } from "@/components/Choice";
import { RevealProvider } from "@/lib/reveal";
import { type HostNode, noProblems, pressables } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { BATCH, Folds, inSight, OptionPills } from "./options";

// A long list of answers (the maintainer, 28/12/2026): no search, its most
// common first and a batch more at a press, or rows that open one at a time.

const list = (length: number) => Array.from({ length }, (_, at) => `Option ${at + 1}`);
const draw = (option: string, ref?: Ref<View>) => (
  <Choice
    key={option}
    ref={ref}
    label={option}
    row={false}
    chosen={false}
    several
    onPress={jest.fn()}
  />
);
const show = (options: readonly string[], kept: readonly string[] = [], lead?: ReactNode) =>
  renderWithTheme(<OptionPills options={options} kept={kept} lead={lead} draw={draw} />);
const names = () =>
  screen.getAllByRole("checkbox").map((node) => node.props.accessibilityLabel as string);
const more = () => screen.queryByRole("button", { name: "Show more" });

describe("inSight", () => {
  const thirteen = list(13);
  const fourteen = list(14);

  it("is the whole of a list a screen holds, however few are asked for", () => {
    expect(inSight(thirteen, 1, [])).toEqual(thirteen);
    expect(inSight([], 1, [])).toEqual([]);
  });

  it("is the first ones of a longer list, and those kept where they stand in it", () => {
    expect(inSight(fourteen, 3, [])).toEqual(["Option 1", "Option 2", "Option 3"]);
    expect(inSight(fourteen, 2, ["Option 14", "Option 1", "Option 5"])).toEqual([
      "Option 1",
      "Option 2",
      "Option 5",
      "Option 14",
    ]);
    expect(inSight(fourteen, 14, [])).toEqual(fourteen);
    // One the list has no more is none of it.
    expect(inSight(fourteen, 1, ["Gone"])).toEqual(["Option 1"]);
  });
});

describe("OptionPills", () => {
  it("shows a short list whole, with nothing more to show", async () => {
    await show(list(13));
    expect(names()).toEqual(list(13));
    expect(more()).toBeNull();
    noProblems();
  });

  it("shows a long one ten at a time until it ends", async () => {
    const all = list(23);
    await show(all);
    expect(names()).toEqual(all.slice(0, BATCH));
    noProblems();
    await fireEvent.press(screen.getByRole("button", { name: "Show more" }));
    expect(names()).toEqual(all.slice(0, 2 * BATCH));
    await fireEvent.press(screen.getByRole("button", { name: "Show more" }));
    expect(names()).toEqual(all);
    expect(more()).toBeNull();
  });

  it("brings ten that were not there, past those kept in sight already", async () => {
    const all = list(40);
    await show(all, ["Option 11", "Option 12", "Option 30"]);
    expect(names()).toEqual([...all.slice(0, 12), "Option 30"]);
    await fireEvent.press(screen.getByRole("button", { name: "Show more" }));
    expect(names()).toEqual([...all.slice(0, 22), "Option 30"]);
  });

  it("offers nothing more once what is left is kept in sight", async () => {
    await show(list(14), ["Option 11", "Option 12", "Option 13", "Option 14"]);
    expect(names()).toEqual(list(14));
    expect(more()).toBeNull();
  });

  it("takes a screen reader to the first option it brought, and to none before", async () => {
    const focus = AccessibilityInfo.sendAccessibilityEvent as jest.Mock;
    focus.mockClear();
    await show(list(30), ["Option 11"]);
    expect(focus).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Show more" }));
    expect(focus).toHaveBeenCalledTimes(1);
    const [node, event] = focus.mock.calls[0];
    expect(event).toBe("focus");
    expect(node.props.accessibilityLabel).toBe("Option 12");
  });

  it("puts an option of its own kind before the list's", async () => {
    await show(list(2), [], draw("Any of them"));
    expect(names()).toEqual(["Any of them", "Option 1", "Option 2"]);
  });
});

describe("Folds", () => {
  const row = (name: string) => screen.getByRole("button", { name });
  const state = (name: string) => row(name).props.accessibilityValue?.text;
  const folds = [
    { key: "a", title: "Outdoors", panel: <Text>Hiking</Text> },
    { key: "b", title: "Culture", summary: "Cinema", panel: <Text>Museums</Text> },
  ];

  it("has every row closed at first, saying what is chosen in it", async () => {
    await renderWithTheme(<Folds folds={folds} />);
    expect([state("Outdoors"), state("Culture")]).toEqual(["closed", "closed"]);
    expect(screen.queryByText("Hiking")).toBeNull();
    expect(screen.queryByText("Museums")).toBeNull();
    expect(screen.getByText("Cinema")).toBeTruthy();
    expect(row("Culture").props.accessibilityHint).toBe("Cinema");
    expect(pressables(screen.toJSON() as HostNode)).toHaveLength(2);
    noProblems();
  });

  it("opens one at a time, closing the one that was open, and closes it again", async () => {
    await renderWithTheme(<Folds folds={folds} />);
    await fireEvent.press(row("Outdoors"));
    expect([state("Outdoors"), state("Culture")]).toEqual(["open", "closed"]);
    expect(screen.getByText("Hiking")).toBeTruthy();
    await fireEvent.press(row("Culture"));
    expect([state("Outdoors"), state("Culture")]).toEqual(["closed", "open"]);
    expect(screen.queryByText("Hiking")).toBeNull();
    expect(screen.getByText("Museums")).toBeTruthy();
    await fireEvent.press(row("Culture"));
    expect([state("Outdoors"), state("Culture")]).toEqual(["closed", "closed"]);
  });

  it("has its page bring the row it opened into sight, and no row it closed", async () => {
    const frames: FrameRequestCallback[] = [];
    const frame = jest
      .spyOn(globalThis, "requestAnimationFrame")
      .mockImplementation((run) => frames.push(run));
    const reveal = jest.fn();
    try {
      await renderWithTheme(
        <RevealProvider value={reveal}>
          <Folds folds={folds} />
        </RevealProvider>,
      );
      await fireEvent.press(row("Culture"));
      for (const run of frames.splice(0)) run(0);
      expect(reveal).toHaveBeenCalledTimes(1);
      await fireEvent.press(row("Culture"));
      for (const run of frames.splice(0)) run(0);
      expect(reveal).toHaveBeenCalledTimes(1);
    } finally {
      frame.mockRestore();
    }
  });
});
