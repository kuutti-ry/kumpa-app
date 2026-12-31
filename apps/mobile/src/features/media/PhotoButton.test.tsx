import { fireEvent, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { noProblems } from "@/test/a11y";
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
const KINDS = ["remove", "crop", "caption"] as const;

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
    expect(drawn()).toEqual(expect.arrayContaining(["bg-card", "border-solid", "border-stroke"]));
    // No words on the picture (the maintainer, 31/12/2026).
    expect(screen.queryAllByText(/./)).toEqual([]);
    fireEvent.press(corner());
    expect(onPress).toHaveBeenCalledTimes(1);
  },
);

it("puts each kind in a corner of its own", async () => {
  const corners = new Set<string>();
  for (const kind of KINDS) {
    const view = await renderWithTheme(
      <PhotoButton kind={kind} label="Photo 2" disabled={false} onPress={jest.fn()} />,
    );
    const names = String(corner().props.className).split(" ");
    corners.add(names.filter((name) => /^(top|bottom|left|right)-0$/.test(name)).join(" "));
    await view.unmount();
  }
  expect(corners.size).toBe(KINDS.length);
});

it("says what stands there, and draws it with a tick, never by the fill alone", async () => {
  await renderWithTheme(
    <PhotoButton
      kind="caption"
      label="Photo 2"
      value="At work"
      done
      disabled={false}
      onPress={jest.fn()}
    />,
  );
  noProblems();
  expect(corner().props.accessibilityValue).toEqual({ text: "At work" });
  expect(drawn()).toEqual(expect.arrayContaining(["bg-chosen"]));
  const [circle] = corner().children;
  expect((circle as { children: unknown[] }).children).toHaveLength(2);
});

it.each([false, true])(
  "takes no press while the photo is on its way, and is drawn so: dashed, never faded (done: %s)",
  async (done) => {
    const onPress = jest.fn();
    await renderWithTheme(
      <PhotoButton kind="caption" label="Photo 2" done={done} disabled onPress={onPress} />,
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
