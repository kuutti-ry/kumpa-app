import { fireEvent, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { type HostNode, noProblems, rootsOf, visit } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { TOUCH_TARGET } from "@/theme/a11y";
import { PhotoButton } from "./PhotoButton";

// The small icons on a photo (#802, #959): a target of the full size round a
// drawing of 28 points, named by its caller, each kind in its own corner.

const corner = () => screen.getByRole("button", { name: "Photo 2" });
const drawn = () => {
  const [circle] = corner().children;
  return String((circle as { props: { className?: unknown } }).props.className).split(" ");
};
/** The icon as it is drawn, a stroke at a time: the eye has one more when it is crossed out. */
const strokes = () => {
  const found: string[] = [];
  for (const root of rootsOf(screen.toJSON() as HostNode)) {
    visit(root, ({ type, props }) => {
      if (/^RNSVG(Path|Circle|Line|Rect)$/.test(type)) found.push(String(props.d ?? type));
    });
  }
  return found;
};
const KINDS = ["remove", "crop", "caption", "hide", "show"] as const;
const draw = (kind: (typeof KINDS)[number], props: { done?: boolean; value?: string } = {}) =>
  renderWithTheme(
    <PhotoButton kind={kind} label="Photo 2" disabled={false} onPress={jest.fn()} {...props} />,
  );

it.each(KINDS)(
  "%s is a button of the full size by its name, whatever is drawn in it",
  async (kind) => {
    const onPress = jest.fn();
    await renderWithTheme(
      <PhotoButton kind={kind} label="Photo 2" disabled={false} onPress={onPress} />,
    );
    noProblems();
    const { minWidth, minHeight } = StyleSheet.flatten(corner().props.style);
    expect([minWidth, minHeight]).toEqual([TOUCH_TARGET, TOUCH_TARGET]);
    expect(corner().props.accessibilityState).toMatchObject({ disabled: false });
    expect(corner().props.accessibilityValue?.text).toBeUndefined();
    // A caption to add has the plus and the fill of an empty place (the maintainer, 01/01/2027).
    expect(drawn()).toEqual(
      expect.arrayContaining([
        kind === "caption" ? "bg-primary" : "bg-card",
        "border-solid",
        "border-stroke",
      ]),
    );
    // No words on the picture (the maintainer, 31/12/2026).
    expect(screen.queryAllByText(/./)).toEqual([]);
    fireEvent.press(corner());
    expect(onPress).toHaveBeenCalledTimes(1);
  },
);

it("puts each kind in a corner of its own, the two eyes in one", async () => {
  const corners = new Map<string, string>();
  for (const kind of KINDS) {
    const view = await draw(kind);
    const names = String(corner().props.className).split(" ");
    corners.set(kind, names.filter((name) => /^(top|bottom|left|right)-0$/.test(name)).join(" "));
    await view.unmount();
  }
  // One photo never has both: one stands where the other did.
  expect(corners.get("show")).toBe(corners.get("hide"));
  expect(new Set(corners.values()).size).toBe(KINDS.length - 1);
});

it("has an open eye while others see the photo and a crossed one while they don't (the maintainer, 01/01/2027)", async () => {
  await draw("hide");
  const open = strokes();
  // The pupil, which the crossed one has lost to the stroke over it.
  expect(open).toContain("RNSVGCircle");
  await draw("show", { value: "Hidden" });
  expect(corner().props.accessibilityValue).toEqual({ text: "Hidden" });
  expect(strokes()).not.toContain("RNSVGCircle");
  expect(strokes().length).toBeGreaterThan(open.length);
  noProblems();
});

it("says what stands there, and draws it with a tick in the plus's place, never by the fill alone", async () => {
  await draw("caption");
  const plus = strokes();
  await draw("caption", { done: true, value: "At work" });
  noProblems();
  expect(corner().props.accessibilityValue).toEqual({ text: "At work" });
  expect(drawn()).toEqual(expect.arrayContaining(["bg-chosen"]));
  expect(plus).toHaveLength(2);
  expect(strokes()).toHaveLength(1);
  expect(plus).not.toContain(strokes()[0]);
});

it.each([
  ["caption", false],
  ["caption", true],
  ["hide", false],
  ["show", false],
] as const)(
  "takes no press while the photo is on its way, and is drawn so: dashed, never faded (%s, done: %s)",
  async (kind, done) => {
    const onPress = jest.fn();
    await renderWithTheme(
      <PhotoButton kind={kind} label="Photo 2" done={done} disabled onPress={onPress} />,
    );
    noProblems();
    expect(corner().props.accessibilityState).toMatchObject({ disabled: true });
    expect(drawn()).toEqual(expect.arrayContaining(["bg-muted", "border-dashed", "border-input"]));
    expect(drawn()).not.toEqual(expect.arrayContaining(["border-solid"]));
    expect(drawn().filter((name) => name.startsWith("opacity"))).toEqual([]);
    fireEvent.press(corner());
    expect(onPress).not.toHaveBeenCalled();
  },
);
