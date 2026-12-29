import { AGE_MAX, AGE_MIN, type AgeWindow } from "@kuutti/schema";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { AccessibilityInfo } from "react-native";
import { noProblems } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { AgeWindowPicker, defaultAgeWindow } from "./AgeWindowPicker";

// The youngest and the oldest one seeks, as What you seek and onboarding ask them (#581).

const button = (name: string) => screen.getByRole("button", { name });
const off = (name: string) => button(name).props.accessibilityState?.disabled === true;

/** Whether a screen reader runs, as the phone answers. */
const reader = (on: boolean) =>
  (AccessibilityInfo.isScreenReaderEnabled as jest.Mock).mockResolvedValue(on);
beforeEach(() => reader(false));

/** The picker once the phone has said that a screen reader runs. */
const showSteps = async (ages: AgeWindow, onChange = jest.fn()) => {
  await renderWithTheme(<AgeWindowPicker ages={ages} onChange={onChange} />);
  await waitFor(() => expect(button("Youngest, one year older")).toBeTruthy());
  expect(screen.queryByRole("adjustable")).toBeNull();
};

describe("where the ages start", () => {
  it.each([
    [36, { min: 31, max: 41 }],
    [AGE_MIN, { min: AGE_MIN, max: AGE_MIN + 5 }],
    [AGE_MIN + 5, { min: AGE_MIN, max: AGE_MIN + 10 }],
    [AGE_MAX, { min: AGE_MAX - 5, max: AGE_MAX }],
    [AGE_MAX + 6, { min: AGE_MAX, max: AGE_MAX }],
  ])("is five years each way of %i, inside the bounds", (age, ages) => {
    expect(defaultAgeWindow(age)).toEqual(ages);
  });
});

describe("AgeWindowPicker with plain buttons (#861)", () => {
  beforeEach(() => {
    reader(true);
  });

  it("moves the youngest and the oldest a year at a time, one above the other", async () => {
    const onChange = jest.fn();
    await showSteps({ min: 25, max: 35 }, onChange);
    expect(screen.getByText("Youngest")).toBeTruthy();
    expect(screen.getByText("Oldest")).toBeTruthy();
    await fireEvent.press(button("Youngest, one year older"));
    expect(onChange).toHaveBeenLastCalledWith({ min: 26, max: 35 });
    await fireEvent.press(button("Youngest, one year younger"));
    expect(onChange).toHaveBeenLastCalledWith({ min: 24, max: 35 });
    await fireEvent.press(button("Oldest, one year younger"));
    expect(onChange).toHaveBeenLastCalledWith({ min: 25, max: 34 });
    await fireEvent.press(button("Oldest, one year older"));
    expect(onChange).toHaveBeenLastCalledWith({ min: 25, max: 36 });
    noProblems();
  });

  it("never lets the youngest pass the oldest", async () => {
    await showSteps({ min: 30, max: 30 });
    expect(off("Youngest, one year older")).toBe(true);
    expect(off("Oldest, one year younger")).toBe(true);
    expect(off("Youngest, one year younger")).toBe(false);
    expect(off("Oldest, one year older")).toBe(false);
  });

  it("stops at the youngest and the oldest age Kuutti has", async () => {
    await showSteps({ min: AGE_MIN, max: AGE_MAX });
    expect(off("Youngest, one year younger")).toBe(true);
    expect(off("Oldest, one year older")).toBe(true);
    expect(off("Youngest, one year older")).toBe(false);
    expect(off("Oldest, one year younger")).toBe(false);
  });
});

describe("AgeWindowPicker on a slider (#861)", () => {
  const knob = (name: "Youngest" | "Oldest") => screen.getByRole("adjustable", { name });
  const step = (name: "Youngest" | "Oldest", actionName: "increment" | "decrement") =>
    fireEvent(knob(name), "accessibilityAction", { nativeEvent: { actionName } });
  const showSlider = async (ages: AgeWindow) => {
    const onChange = jest.fn();
    await renderWithTheme(<AgeWindowPicker ages={ages} onChange={onChange} />);
    return onChange;
  };

  it("writes the range over one track with two knobs, each saying its age, and no buttons", async () => {
    await showSlider({ min: 25, max: 35 });
    const range = screen.getByText("25 – 35");
    expect(range.props.accessibilityLabel).toBe("25 to 35 years");
    expect(range.props.role).toBe("none");
    expect(knob("Youngest").props.accessibilityValue).toEqual({
      min: AGE_MIN,
      max: AGE_MAX,
      now: 25,
      text: "25",
    });
    expect(knob("Oldest").props.accessibilityValue).toMatchObject({ now: 35, text: "35" });
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(screen.getByText("18")).toBeTruthy();
    expect(screen.getByText("99")).toBeTruthy();
  });

  it("moves each knob a year at a time and leaves the other", async () => {
    const onChange = await showSlider({ min: 25, max: 35 });
    await step("Youngest", "increment");
    await step("Youngest", "decrement");
    await step("Oldest", "increment");
    await step("Oldest", "decrement");
    expect(onChange.mock.calls).toEqual([
      [{ min: 26, max: 35 }],
      [{ min: 24, max: 35 }],
      [{ min: 25, max: 36 }],
      [{ min: 25, max: 34 }],
    ]);
  });

  it("never lets the youngest pass the oldest", async () => {
    const onChange = await showSlider({ min: 30, max: 30 });
    await step("Youngest", "increment");
    await step("Oldest", "decrement");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("stops at the youngest and the oldest age Kuutti has", async () => {
    const onChange = await showSlider({ min: AGE_MIN, max: AGE_MAX });
    await step("Youngest", "decrement");
    await step("Oldest", "increment");
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([
    ["fi-FI", "Nuorin", "Vanhin"],
    ["sv-FI", "Lägsta ålder", "Högsta ålder"],
  ])("names its knobs in %s", async (tag, youngest, oldest) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    try {
      await showSlider({ min: 25, max: 35 });
      expect(
        screen.getAllByRole("adjustable").map((node) => node.props.accessibilityLabel),
      ).toEqual([youngest, oldest]);
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });
});
