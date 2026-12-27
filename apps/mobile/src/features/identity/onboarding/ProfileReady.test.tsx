import { act, fireEvent, screen } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { Animated, StyleSheet, View } from "react-native";
import { a11yProblems, type HostNode, pressables, visit } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { ProfileReady } from "./ProfileReady";

const show = async (props: Partial<Parameters<typeof ProfileReady>[0]> = {}) => {
  const onContinue = jest.fn();
  await renderWithTheme(<ProfileReady still onContinue={onContinue} {...props} />);
  await act(async () => {
    await new Promise((resolve) => setImmediate(resolve));
  });
  return onContinue;
};

/** Every scale and opacity drawn. */
const drawnAt = () => {
  const scales: number[] = [];
  const opacities: number[] = [];
  visit(screen.toJSON() as HostNode, (node) => {
    const style = StyleSheet.flatten(node.props.style as object) as {
      opacity?: number;
      transform?: { scale?: number }[];
    } | null;
    for (const one of style?.transform ?? []) if (one.scale !== undefined) scales.push(one.scale);
    if (style?.opacity !== undefined) opacities.push(style.opacity);
  });
  return { scales, opacities };
};

afterEach(() => {
  jest.restoreAllMocks();
  (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
});

describe("Profile ready", () => {
  it.each([
    ["en-US", "Profile ready!", "Nicely done. That was the hard part.", "Continue"],
    ["fi-FI", "Profiili valmis!", "Hienoa, nyt työläin osuus on ohi.", "Jatka"],
    ["sv-FI", "Profilen klar!", "Snyggt jobbat. Nu är det svåraste gjort.", "Fortsätt"],
  ])(
    "on a %s phone says it in one heading and one line, with one way on",
    async (languageTag, title, body, go) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
      const onContinue = await show();
      expect(screen.getAllByRole("heading").map((each) => each.props.children)).toEqual([title]);
      expect(screen.getByText(body)).toBeTruthy();
      const found = pressables(screen.toJSON() as HostNode);
      expect(found).toHaveLength(1);
      expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
      expect(onContinue).not.toHaveBeenCalled();
      await act(async () => {
        fireEvent.press(screen.getByRole("button", { name: go }));
      });
      expect(onContinue).toHaveBeenCalledTimes(1);
    },
  );

  it("draws the person's photo and keeps it from the screen reader", async () => {
    await show({ you: <View accessibilityLabel="You" /> });
    expect(screen.getByLabelText("You", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByLabelText("You")).toBeNull();
  });

  it("stands as it ends when it is still, with nothing moving", async () => {
    const spring = jest.spyOn(Animated, "spring");
    await show({ still: true });
    const { scales, opacities } = drawnAt();
    expect(scales).toEqual([1, 1]);
    expect(opacities.every((one) => one === 1)).toBe(true);
    expect(spring).not.toHaveBeenCalled();
  });

  it("grows into place otherwise, from small and unseen", async () => {
    // Held at its start: nothing here waits for a clock.
    const start = jest.fn();
    const stop = jest.fn();
    const parallel = jest
      .spyOn(Animated, "parallel")
      .mockReturnValue({ start, stop, reset: jest.fn() } as unknown as Animated.CompositeAnimation);
    await show({ still: false });
    const { scales, opacities } = drawnAt();
    expect(scales).toEqual([0.6, 0.7]);
    expect(opacities.filter((one) => one === 0)).toHaveLength(2);
    expect(parallel).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
    // The words and the way on are there from the first moment.
    expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();
  });
});
