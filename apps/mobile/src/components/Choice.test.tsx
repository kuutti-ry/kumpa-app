import { fireEvent, screen } from "@testing-library/react-native";
import type * as React from "react";
import { StyleSheet, type ViewStyle } from "react-native";
import { a11yProblems, type HostNode, hiddenNodes, markBefore, pressables } from "@/test/a11y";
import { hasCutText } from "@/test/layout";
import { renderWithTheme } from "@/test/render";
import { Choice } from "./Choice";

// One option of a group (#511), and on a screen that asks one thing a whole-width
// row (#581): a radio where one answer stands, a checkbox where several can, the
// chosen one marked by its circle or box and in the words a screen reader hears,
// the flag decoration only.

const show = (props: Partial<React.ComponentProps<typeof Choice>> = {}) => {
  const onPress = jest.fn();
  return renderWithTheme(<Choice label="Women" chosen={false} onPress={onPress} {...props} />).then(
    () => onPress,
  );
};

describe("Choice", () => {
  afterEach(() => jest.restoreAllMocks());

  it("is a radio where one answer stands: a screen reader says the others go", async () => {
    await show();
    expect(screen.getByRole("radio", { name: "Women" })).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is a checkbox where several can stand together, so no other answer seems to go", async () => {
    await show({ several: true });
    expect(screen.getByRole("checkbox", { name: "Women" })).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each([
    ["a radio", false, "radio"],
    ["a checkbox", true, "checkbox"],
  ])(
    "says as %s whether it is chosen, in its state and its name, its drawn words the same",
    async (_what, several, role) => {
      await show({ several, chosen: true });
      const chosen = screen.getByRole(role, { name: "✓ Women" });
      expect(chosen.props.accessibilityState).toMatchObject({ checked: true });
      expect(screen.getByText("Women")).toBeTruthy();
      expect(screen.queryByText(/✓/)).toBeNull();
      await show({ several, chosen: false });
      const other = screen.getByRole(role, { name: "Women" });
      expect(other.props.accessibilityState).toMatchObject({ checked: false });
      expect(screen.getByText("Women")).toBeTruthy();
    },
  );

  it("is filled in the ink's outline when chosen, white in a pale one when not: more than the mark tells them apart", async () => {
    const classes = () => String(screen.getByRole("radio").props.className).split(" ");
    await show({ chosen: true });
    expect(classes()).toEqual(expect.arrayContaining(["bg-chosen", "border-stroke"]));
    await show({ chosen: false });
    expect(classes()).toEqual(expect.arrayContaining(["bg-card", "border-border"]));
    expect(classes()).not.toContain("border-stroke");
  });

  it("answers a press", async () => {
    const onPress = await show();
    await fireEvent.press(screen.getByRole("radio", { name: "Women" }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("takes no press while it is held, and says so", async () => {
    const onPress = await show({ disabled: true, chosen: true, several: true });
    const held = screen.getByRole("checkbox", { name: "✓ Women" });
    expect(held.props.accessibilityState).toMatchObject({ checked: true, disabled: true });
    await fireEvent.press(held);
    expect(onPress).not.toHaveBeenCalled();
  });

  it("draws a flag before the text and leaves it out of the name", async () => {
    await show({ label: "Svenska", flag: "🇸🇪", chosen: true });
    expect(screen.getByText("🇸🇪 Svenska")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "✓ Svenska" })).toBeTruthy();
  });

  it("says its spoken words in place of marks, and draws the marks", async () => {
    await show({ label: "✕ and ○", spoken: "Cross and circle", chosen: true });
    expect(screen.getByText("✕ and ○")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "✓ Cross and circle" })).toBeTruthy();
  });

  // The mark says what kind of question it answers (#863), and is never read.
  it.each([
    ["one answer", false, false],
    ["one answer, this one chosen", false, true],
    ["several", true, false],
    ["several, this one among them", true, true],
  ])("draws a mark before its words where %s can stand", async (_what, several, chosen) => {
    await show({ several, chosen });
    const tree = screen.toJSON() as HostNode;
    expect(markBefore(tree, "Women")).toBe(true);
    expect(hiddenNodes(tree)).toHaveLength(1);
  });

  it("draws a tick on the chosen one alone where it is compact, as the first screen's languages are", async () => {
    await show({ compact: true, chosen: true, label: "Suomi", flag: "🇫🇮" });
    expect(screen.getByRole("radio", { name: "✓ Suomi" })).toBeTruthy();
    expect(markBefore(screen.toJSON() as HostNode, "🇫🇮 Suomi")).toBe(true);
    await show({ compact: true, chosen: false, label: "English" });
    expect(screen.getByRole("radio", { name: "English" })).toBeTruthy();
    expect(hiddenNodes(screen.toJSON() as HostNode)).toEqual([]);
  });

  // The maintainer, 27/12/2026: the circles stood after words of any length.
  it.each([false, true])(
    "begins with its mark at one place, a row or a pill (row %s)",
    async (row) => {
      await show({ row });
      expect(String(screen.getByRole("radio").props.className).split(" ")).toContain(
        "justify-start",
      );
    },
  );

  it("never breaks a word of its label in the middle at a large text", async () => {
    await show({ row: true, label: "Muunsukupuolinen" });
    await fireEvent(screen.getByText("Muunsukupuolinen"), "textLayout", {
      nativeEvent: { lines: [{ text: "Muunsukupuoline" }, { text: "n" }] },
    });
    expect(screen.getByText("Muunsukupuolinen").props).toMatchObject({
      numberOfLines: 1,
      adjustsFontSizeToFit: true,
    });
  });

  it("has the 44 pt target, and no line count or fixed height to cut a long line", async () => {
    await show({
      label: "I was too lazy to write anything here, so this placeholder says I am a nice fellow.",
    });
    const tree = screen.toJSON() as HostNode;
    expect(pressables(tree).flatMap((node) => a11yProblems(node))).toEqual([]);
    expect(hasCutText(tree)).toBe(false);
  });
});

describe("Choice: how far one of a row of distances reaches (#960)", () => {
  const line = () => screen.queryByTestId("reach-line", { includeHiddenElements: true });
  const width = () => StyleSheet.flatten(line()?.props.style as ViewStyle)?.width;

  it("draws no line and no words beside an option that reaches nowhere", async () => {
    await show({ row: true });
    expect(line()).toBeNull();
  });

  it.each([
    ["a tenth", 0.1, "10%"],
    ["all of it", 1, "100%"],
    ["more than all", 1.4, "100%"],
    ["less than nothing", -1, "0%"],
  ])("draws %s of the row, never past its ends", async (_what, share, drawn) => {
    await show({ row: true, reach: { words: "under 5 km", share } });
    expect(width()).toBe(drawn);
    // Two points and a line show at any width.
    expect(String(line()?.props.className)).toMatch(/\bmin-w-/);
  });

  it("says the distance in words, which wrap under the name at a large text, the line for the eye alone", async () => {
    await show({
      row: true,
      label: "Near you",
      spoken: "Near you, under 5 km",
      reach: { words: "under 5 km", share: 0.1 },
    });
    const option = screen.getByRole("radio", { name: "Near you, under 5 km" });
    expect(option).toBeTruthy();
    expect(screen.getByText("under 5 km")).toBeTruthy();
    expect(screen.queryByTestId("reach-line")).toBeNull();
    expect(String(screen.getByText("Near you").parent?.props.className)).toMatch(/\bflex-wrap\b/);
    const tree = screen.toJSON() as HostNode;
    expect(hasCutText(tree)).toBe(false);
    expect(pressables(tree).flatMap((node) => a11yProblems(node))).toEqual([]);
  });
});
