import { fireEvent, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { noProblems } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { TOUCH_TARGET } from "@/theme/a11y";
import { RemoveCorner } from "./RemoveCorner";

// The small circle over a photo's corner that takes the photo away (#802): a
// target of the full size round a drawing of 28 points, named by its caller.

const corner = () => screen.getByRole("button", { name: "Remove photo 2" });
const drawn = () => {
  const [circle] = corner().children;
  return String((circle as { props: { className?: unknown } }).props.className).split(" ");
};

it("is a button of the full size by its name, whatever is drawn in it", async () => {
  const onPress = jest.fn();
  await renderWithTheme(<RemoveCorner label="Remove photo 2" disabled={false} onPress={onPress} />);
  noProblems();
  const { minWidth, minHeight } = StyleSheet.flatten(corner().props.style);
  expect([minWidth, minHeight]).toEqual([TOUCH_TARGET, TOUCH_TARGET]);
  expect(corner().props.accessibilityState).toMatchObject({ disabled: false });
  expect(drawn()).toEqual(expect.arrayContaining(["bg-card", "border-solid", "border-stroke"]));
  fireEvent.press(corner());
  expect(onPress).toHaveBeenCalledTimes(1);
});

it("takes no press while the photo is on its way, and is drawn so: dashed, never faded", async () => {
  const onPress = jest.fn();
  await renderWithTheme(<RemoveCorner label="Remove photo 2" disabled onPress={onPress} />);
  noProblems();
  expect(corner().props.accessibilityState).toMatchObject({ disabled: true });
  expect(drawn()).toEqual(expect.arrayContaining(["bg-muted", "border-dashed", "border-input"]));
  expect(drawn()).not.toEqual(expect.arrayContaining(["border-solid"]));
  expect(drawn().filter((name) => name.startsWith("opacity"))).toEqual([]);
  fireEvent.press(corner());
  expect(onPress).not.toHaveBeenCalled();
});
