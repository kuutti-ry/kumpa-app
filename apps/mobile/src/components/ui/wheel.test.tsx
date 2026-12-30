import { fireEvent, screen } from "@testing-library/react-native";
import * as fc from "fast-check";
import { useState } from "react";
import { Dimensions, Platform, ScrollView, StyleSheet, Text } from "react-native";
import { a11yProblems, type HostNode } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { rowAt, Wheel } from "./wheel";

// The height's wheel (the maintainer, 28/12/2026): which number stands in the
// band, what turning it asks for and what leaves it alone, and the one
// adjustable it is to a screen reader. A row is 48 pt high at the usual text size.

const ROW = 48;
const mockReduceMotion = jest.fn(() => false);
jest.mock("@/theme/useReducedMotion", () => ({
  ...jest.requireActual("@/theme/useReducedMotion"),
  useReducedMotion: () => mockReduceMotion(),
}));
/** Where the app itself turned the wheel to. */
const turns = (ScrollView as unknown as { prototype: { scrollTo: jest.Mock } }).prototype.scrollTo;

const asked: number[] = [];
const shown = (value: number) => `${value} cm`;
/** The wheel in a caller's hands: what it asks for is what it is given next. */
function Held({ initial, answered = true }: { initial: number; answered?: boolean }) {
  const [value, setValue] = useState<number | null>(answered ? initial : null);
  return (
    <Wheel
      min={90}
      max={260}
      value={value ?? initial}
      label="Height"
      shown={shown}
      unanswered={value === null ? "No answer yet" : undefined}
      onChange={(next) => {
        asked.push(next);
        setValue(next);
      }}
    />
  );
}
const show = (initial: number, answered?: boolean) =>
  renderWithTheme(<Held initial={initial} answered={answered} />);
const textSize = (fontScale: number) =>
  jest.spyOn(Dimensions, "get").mockReturnValue({ width: 390, height: 844, scale: 3, fontScale });

const list = () => screen.getByTestId("wheel", { includeHiddenElements: true });
const wheel = () => screen.getByRole("adjustable", { name: "Height" });
const drag = () => fireEvent(list(), "scrollBeginDrag");
const scrollTo = (value: number, row = ROW) =>
  fireEvent.scroll(list(), { nativeEvent: { contentOffset: { x: 0, y: (value - 90) * row } } });
const step = (actionName: string) =>
  fireEvent(wheel(), "accessibilityAction", { nativeEvent: { actionName } });
/** The words' looks, as classes: large in the band, small beyond its neighbours. */
const lookOf = (value: number) => String(screen.getByText(shown(value)).props.className);
const styleOf = (node: { props: Record<string, unknown> }) =>
  (StyleSheet.flatten(node.props.style as never) ?? {}) as Record<string, number>;
/** The band behind the numbers. */
const band = () => wheel().children[0] as { props: Record<string, unknown> };

beforeEach(() => {
  asked.length = 0;
  turns.mockClear();
  mockReduceMotion.mockReturnValue(false);
  textSize(1);
});

describe("rowAt", () => {
  it.each([
    ["at rest on a row", 96, 2],
    ["a little past it", 119, 2],
    ["over halfway to the next", 121, 3],
    ["pulled past its start", -80, 0],
    ["thrown past its end", 9_999, 9],
  ])("is the row nearest the band: %s", (_how, offset, row) => {
    expect(rowAt(offset, 48, 10)).toBe(row);
  });

  it("is a row of the wheel for any turn, and never falls as it turns on", async () => {
    const offset = fc.integer({ min: -2_000, max: 20_000 });
    await fc.assert(
      fc.property(offset, offset, (one, other) => {
        const [less, more] = one < other ? [one, other] : [other, one];
        const [first, second] = [rowAt(less, 48, 171), rowAt(more, 48, 171)];
        expect(first).toBeLessThanOrEqual(second);
        for (const row of [first, second]) {
          expect(Number.isInteger(row) && row >= 0 && row < 171).toBe(true);
        }
      }),
      { seed: 28122026 },
    );
  });
});

describe("Wheel", () => {
  it("is one adjustable, named, with its scale and its answer in words", async () => {
    await show(173);
    expect(screen.getAllByRole("adjustable")).toHaveLength(1);
    expect(wheel().props.accessibilityValue).toEqual({
      min: 90,
      max: 260,
      now: 173,
      text: "173 cm",
    });
    expect(wheel().props.accessibilityActions).toEqual([
      { name: "increment" },
      { name: "decrement" },
    ]);
    // Its height is asserted below; the page gives it its width.
    expect(a11yProblems(wheel() as unknown as HostNode).filter((p) => !/target/.test(p))).toEqual(
      [],
    );
  });

  it("has the answer large in the band and its neighbours smaller, and every number of the scale", async () => {
    await show(173);
    expect(list().props.contentOffset).toEqual({ x: 0, y: 83 * ROW });
    expect(lookOf(173)).toMatch(/text-h1/);
    expect(lookOf(172)).toMatch(/text-title/);
    expect(lookOf(174)).toMatch(/text-title/);
    expect(lookOf(171)).toMatch(/text-body/);
    expect(lookOf(90)).toMatch(/text-body/);
    expect(screen.getAllByText(/ cm$/)).toHaveLength(171);
    expect(String(band().props.className)).toMatch(/bg-chosen/);
  });

  it("waits at its start with an empty band while nothing is answered, and says so", async () => {
    await show(175, false);
    expect(wheel().props.accessibilityValue).toMatchObject({ now: 175, text: "No answer yet" });
    expect(String(band().props.className)).not.toMatch(/bg-chosen/);
    // No number looks chosen, the one in the band least of all.
    expect(lookOf(175)).toMatch(/text-title/);
    expect(asked).toEqual([]);
  });

  it("says each number a drag brings into the band, once", async () => {
    await show(173);
    await drag();
    await scrollTo(173.3);
    await scrollTo(174);
    await scrollTo(174.2);
    await scrollTo(176);
    expect(asked).toEqual([174, 176]);
    expect(wheel().props.accessibilityValue).toMatchObject({ now: 176, text: "176 cm" });
    // Its own answer never turns it: it would fight the finger.
    expect(turns).not.toHaveBeenCalled();
  });

  it("takes no answer from a scroll nobody made, as when a phone lays it out", async () => {
    await show(175, false);
    await scrollTo(90);
    expect(asked).toEqual([]);
    // Laid out, it is brought back to where it stands.
    await fireEvent(list(), "contentSizeChange", 100, 9_000);
    expect(turns).toHaveBeenCalledWith({ y: 85 * ROW, animated: false });
    // Once a person turns it, it stays with them.
    turns.mockClear();
    await drag();
    await fireEvent(list(), "contentSizeChange", 100, 9_000);
    expect(turns).not.toHaveBeenCalled();
  });

  it.each([
    ["one beside the band turns to it", 175, 2, true],
    ["one beside the band is there at once with reduced motion", 175, 2, false],
  ])("answers with a tap alone: %s", async (_how, start, further, moves) => {
    mockReduceMotion.mockReturnValue(!moves);
    await show(start);
    const row = start - 90 + further;
    await fireEvent.press(screen.getByText(shown(start)), {
      nativeEvent: { locationY: row * ROW + 10 },
    });
    expect(turns).toHaveBeenCalledWith({ y: row * ROW, animated: moves });
    // A wheel that turns says the numbers on its way itself.
    expect(asked).toEqual(moves ? [] : [start + further]);
  });

  it("answers with what stands in the band when that is tapped", async () => {
    await show(175, false);
    await fireEvent.press(screen.getByText(shown(175)), {
      nativeEvent: { locationY: 85 * ROW + 20 },
    });
    expect(asked).toEqual([175]);
    expect(wheel().props.accessibilityValue).toMatchObject({ now: 175, text: "175 cm" });
  });

  it("moves a step at a time for a screen reader, turning with it, and stops at the scale's ends", async () => {
    await show(259);
    await step("increment");
    expect(asked).toEqual([260]);
    expect(turns).toHaveBeenLastCalledWith({ y: 170 * ROW, animated: false });
    await step("increment");
    expect(asked).toEqual([260, 260]);
    await step("decrement");
    expect(asked.at(-1)).toBe(259);
    expect(turns).toHaveBeenLastCalledWith({ y: 169 * ROW, animated: false });
  });

  it.each([
    ["the usual text", 1, 5, ROW],
    ["small text, whose rows a finger still has to hit", 0.8, 5, ROW],
    ["large text, with fewer numbers in sight", 1.5, 3, 72],
    ["the largest text there is", 3.1, 3, 96],
  ])("is as high as its rows with %s", async (_what, size, rows, row) => {
    textSize(size);
    await show(173);
    expect(styleOf(wheel()).height).toBe(rows * row);
    expect(list().props.snapToInterval).toBe(row);
    expect(list().props.contentOffset).toEqual({ x: 0, y: 83 * row });
    expect(styleOf(band()).top).toBe(((rows - 1) / 2) * row);
  });

  it("takes any scroll for a person's on the web, which tells no drag apart", async () => {
    /** Mounts the wheel once the providers, a phone's, stand. */
    function Later() {
      const [there, setThere] = useState(false);
      return there ? <Held initial={173} /> : <Text onPress={() => setThere(true)}>Now</Text>;
    }
    await renderWithTheme(<Later />);
    const os = jest.replaceProperty(Platform, "OS", "web");
    try {
      await fireEvent.press(screen.getByText("Now"));
      await scrollTo(180);
      expect(asked).toEqual([180]);
    } finally {
      os.restore();
    }
  });
});
