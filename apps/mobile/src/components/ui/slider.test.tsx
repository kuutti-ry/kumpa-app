import { act, fireEvent, screen } from "@testing-library/react-native";
import fc from "fast-check";
import { useState } from "react";
import { StyleSheet } from "react-native";
import { a11yProblems, type HostNode } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { TOUCH_TARGET } from "@/theme/a11y";
import { knobFor, moved, Slider, valueAt } from "./slider";

// The slider of the height and of the ages (#861): the arithmetic from a point
// to a number and to a knob, then the control as a screen reader steps it and
// as a finger drags it. A track of 228 pt leaves the 28 pt knob 200 pt to move.

const WIDTH = 228;
/** The point of the track where the knob's middle stands at a share of the scale. */
const at = (share: number) => 14 + share * 200;

describe("valueAt", () => {
  it.each([
    ["the start", at(0), 90],
    ["the end", at(1), 260],
    ["the middle", at(0.5), 175],
    ["left of the track", -50, 90],
    ["the knob's half before the start", 5, 90],
    ["right of the track", 900, 260],
  ])("is the scale's number at %s", (_what, x, value) => {
    expect(valueAt(x, WIDTH, 90, 260)).toBe(value);
  });

  it("rounds to the nearest whole number", () => {
    // Ten steps over 200 pt: 20 pt each, so the change is at 10 pt.
    expect(valueAt(14 + 9, WIDTH, 0, 10)).toBe(0);
    expect(valueAt(14 + 11, WIDTH, 0, 10)).toBe(1);
  });

  it.each([0, 27, 28])("is the scale's start on a track %s pt wide, not laid out yet", (width) => {
    expect(valueAt(100, width, 18, 99)).toBe(18);
  });

  it("is a whole number of the scale for any point, and never falls as the point moves right", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -500, max: 1500 }),
        fc.integer({ min: 0, max: 500 }),
        fc.integer({ min: 0, max: 1200 }),
        (x, further, width) => {
          const value = valueAt(x, width, 18, 99);
          expect(Number.isInteger(value)).toBe(true);
          expect(value).toBeGreaterThanOrEqual(18);
          expect(value).toBeLessThanOrEqual(99);
          expect(valueAt(x + further, width, 18, 99)).toBeGreaterThanOrEqual(value);
        },
      ),
      { seed: 863 },
    );
  });
});

describe("knobFor", () => {
  it.each([
    ["no knob where there is none", [], 30, null],
    ["the only knob, however far", [175], 260, 0],
    ["the lower, nearer", [25, 45], 30, 0],
    ["the upper, nearer", [25, 45], 40, 1],
    ["the lower, halfway between", [25, 45], 35, 0],
    ["the lower, outside on its side", [25, 45], 18, 0],
    ["the upper, outside on its side", [25, 45], 99, 1],
    ["the lower of two on one number, touched below", [30, 30], 29, 0],
    ["the upper of two on one number, touched above", [30, 30], 31, 1],
    ["neither yet of two on one number, touched there", [30, 30], 30, null],
  ])("takes %s", (_what, values, value, knob) => {
    expect(knobFor(values, value)).toBe(knob);
  });
});

describe("moved", () => {
  it.each([
    ["one knob alone", [175], 0, 90, [90]],
    ["the lower, up to the upper", [25, 45], 0, 60, [45, 45]],
    ["the lower, freely below", [25, 45], 0, 18, [18, 45]],
    ["the upper, down to the lower", [25, 45], 1, 20, [25, 25]],
    ["the upper, freely above", [25, 45], 1, 99, [25, 99]],
  ])("moves %s", (_what, values, knob, value, next) => {
    expect(moved(values, knob, value)).toEqual(next);
  });

  it("leaves the values it is given as they were", () => {
    const values = [25, 45];
    moved(values, 0, 30);
    expect(values).toEqual([25, 45]);
  });
});

const asked: number[][] = [];
/** The slider in a caller's hands: what it asks for is what it is given next. */
function Held({
  initial,
  labels,
  unanswered,
}: {
  initial: number[];
  labels: string[];
  unanswered?: string;
}) {
  const [values, setValues] = useState(initial);
  return (
    <Slider
      min={18}
      max={118}
      values={values}
      labels={labels}
      shown={(value) => `${value} years`}
      ends={["from 18", "to 118"]}
      unanswered={unanswered}
      onChange={(next) => {
        asked.push(next);
        setValues(next);
      }}
    />
  );
}
const NAMES = ["Youngest", "Oldest"];
const knob = (name: string) => screen.getByRole("adjustable", { name });
const now = (name: string) => knob(name).props.accessibilityValue.now;
const track = () => {
  const node = knob(screen.getAllByRole("adjustable")[0]?.props.accessibilityLabel).parent;
  if (!node) throw new Error("no track");
  return node;
};
const layOut = (width = WIDTH) =>
  fireEvent(track(), "layout", { nativeEvent: { layout: { x: 0, y: 0, width, height: 44 } } });
const show = async (initial: number[], unanswered?: string) => {
  await renderWithTheme(
    <Held initial={initial} labels={NAMES.slice(0, initial.length)} unanswered={unanswered} />,
  );
  await layOut();
};
const step = (name: string, actionName: string) =>
  fireEvent(knob(name), "accessibilityAction", { nativeEvent: { actionName } });
/**
 * The track's own handler, as the responder system calls it; the page starts
 * 20 pt left of the track, and `down` is how far the finger has gone across it.
 */
const touch = (handler: "Grant" | "Move" | "Release" | "Terminate", x: number, down = 0) =>
  act(async () => {
    track().props[`onResponder${handler}`]({
      nativeEvent: { locationX: x, pageX: x + 20, pageY: 300 + down },
    });
  });
/** A touch let go where it began. */
const tapAt = async (x: number) => {
  await touch("Grant", x);
  await touch("Release", x);
};
/** Whether the track gives the touch up when the page asks for it. */
const yields = () => track().props.onResponderTerminationRequest();
const styleOf = (node: { props: Record<string, unknown> }) =>
  (StyleSheet.flatten(node.props.style as never) ?? {}) as Record<string, number>;

/** The parts of the track drawn as chosen, under the knobs: one, or none before an answer. */
const filledParts = () => {
  const bar = track().children[0];
  if (bar === undefined || typeof bar === "string") throw new Error("no track");
  return bar.children;
};
const filledPart = () => {
  const [part] = filledParts();
  if (part === undefined || typeof part === "string") throw new Error("no filled part");
  return part;
};

beforeEach(() => {
  asked.length = 0;
});

describe("Slider for a screen reader", () => {
  it("has each knob as an adjustable of its own, named, with its scale and its value in words", async () => {
    await show([25, 45]);
    expect(screen.getAllByRole("adjustable")).toHaveLength(2);
    expect(knob("Youngest").props.accessibilityValue).toEqual({
      min: 18,
      max: 118,
      now: 25,
      text: "25 years",
    });
    expect(knob("Oldest").props.accessibilityValue).toMatchObject({ now: 45, text: "45 years" });
    expect(knob("Oldest").props.accessibilityActions).toEqual([
      { name: "increment" },
      { name: "decrement" },
    ]);
  });

  it("steps a knob by one, either way, and leaves the other", async () => {
    await show([25, 45]);
    await step("Youngest", "increment");
    await step("Oldest", "decrement");
    await step("Oldest", "decrement");
    expect(asked).toEqual([
      [26, 45],
      [26, 44],
      [26, 43],
    ]);
  });

  it("asks for nothing past the scale's ends", async () => {
    await show([18, 118]);
    await step("Youngest", "decrement");
    await step("Oldest", "increment");
    expect(asked).toEqual([]);
  });

  it("asks for nothing past the other knob", async () => {
    await show([30, 30]);
    await step("Youngest", "increment");
    await step("Oldest", "decrement");
    expect(asked).toEqual([]);
  });

  it("writes the scale's two ends under the track", async () => {
    await show([25]);
    expect(screen.getAllByText(/./).map((node) => node.props.children)).toEqual([
      "from 18",
      "to 118",
    ]);
  });
});

describe("Slider under a finger", () => {
  it("is 44 pt high to touch, each knob's own height with it", async () => {
    await show([25, 45]);
    expect(styleOf(track()).minHeight).toBe(TOUCH_TARGET);
    for (const name of NAMES) {
      expect(styleOf(knob(name)).height).toBe(TOUCH_TARGET);
      expect(
        a11yProblems(knob(name) as unknown as HostNode).filter((p) => !/target/.test(p)),
      ).toEqual([]);
    }
  });

  it("stands each knob and the filled part where the values are", async () => {
    await show([38, 68]);
    expect(styleOf(knob("Youngest")).left).toBeCloseTo(40);
    expect(styleOf(knob("Oldest")).left).toBeCloseTo(100);
    const filled = styleOf(filledPart());
    expect(filled.marginLeft).toBeCloseTo(54);
    expect(filled.width).toBeCloseTo(60);
  });

  it("fills from the start to the only knob", async () => {
    await show([68]);
    const filled = styleOf(filledPart());
    expect(filled.marginLeft).toBe(0);
    expect(filled.width).toBeCloseTo(114);
    expect(filledParts()).toHaveLength(1);
  });

  it("draws no part as chosen, and names no number, while nothing is answered", async () => {
    await show([68], "No answer yet");
    expect(filledParts()).toEqual([]);
    expect(knob("Youngest").props.accessibilityValue).toEqual({
      min: 18,
      max: 118,
      now: 68,
      text: "No answer yet",
    });
  });

  it("takes every touch, and keeps it from the page only while a knob is dragged", async () => {
    await show([25]);
    expect(track().props.onStartShouldSetResponder()).toBe(true);
    expect(yields()).toBe(true);
    await touch("Grant", at(0.5));
    expect(yields()).toBe(true);
    await touch("Move", at(0.6));
    expect(yields()).toBe(false);
    await touch("Release", at(0.6));
    expect(yields()).toBe(true);
  });

  it("holds the page still from the first touch only with a knob under the finger", async () => {
    await show([38, 68]);
    const grant = (x: number) =>
      track().props.onResponderGrant({ nativeEvent: { locationX: x, pageX: x, pageY: 0 } });
    expect(grant(at(0.2))).toBe(true);
    expect(grant(at(0.5) + TOUCH_TARGET / 2)).toBe(true);
    expect(grant(at(0.5) + TOUCH_TARGET / 2 + 1)).toBe(false);
    expect(grant(at(0.9))).toBe(false);
  });

  it("is no pressable of its own to a screen reader, which lands on the knobs", async () => {
    await show([25, 45]);
    expect(track().props.accessible).toBe(false);
  });

  it("brings the nearer knob to where it is tapped, with no drag", async () => {
    await show([25, 45]);
    await touch("Grant", at(0.5));
    expect(asked).toEqual([]);
    await touch("Release", at(0.5));
    expect(asked).toEqual([[25, 68]]);
    await tapAt(at(0));
    expect(asked.at(-1)).toEqual([18, 68]);
  });

  it("takes a finger that trembles for a tap, and one let go elsewhere for none", async () => {
    await show([25]);
    await touch("Grant", at(0.5));
    await touch("Move", at(0.5) + 3, 3);
    await touch("Release", at(0.5) + 5, 5);
    expect(asked).toEqual([[68]]);
    await touch("Grant", at(0.9));
    await touch("Release", at(0.9) + 6);
    await touch("Grant", at(0.9));
    await touch("Release", at(0.9), 6);
    expect(asked).toEqual([[68]]);
  });

  it("moves nothing for a tap on two knobs that stand on one number", async () => {
    await show([68, 68]);
    await tapAt(at(0.5));
    expect(asked).toEqual([]);
  });

  it("moves nothing for a finger that goes across the track, which is the page's scroll", async () => {
    await show([25, 45]);
    await touch("Grant", at(0.5));
    await touch("Move", at(0.5) + 2, 6);
    // Once across, the touch is a scroll whatever it does after.
    await touch("Move", at(0.9), 6);
    expect(yields()).toBe(true);
    await touch("Release", at(0.9), 6);
    await touch("Grant", at(0.5));
    await touch("Move", at(0.5), 40);
    await touch("Terminate", at(0.5), 40);
    expect(asked).toEqual([]);
    expect([now("Youngest"), now("Oldest")]).toEqual([25, 45]);
  });

  it("starts a drag only once the finger has gone further along the track than across it", async () => {
    await show([25]);
    await touch("Grant", at(0.5));
    await touch("Move", at(0.5) + 5);
    expect(asked).toEqual([]);
    await touch("Move", at(0.5) + 6, 6);
    expect(asked).toEqual([]);
    await touch("Move", at(0.6), 6);
    expect(asked).toEqual([[78]]);
  });

  it("follows the finger with the knob it took, past the scale's ends and the other knob no further", async () => {
    await show([28, 68]);
    await touch("Grant", at(0.1));
    expect(asked).toEqual([]);
    await touch("Move", at(0.3));
    expect(asked.at(-1)).toEqual([48, 68]);
    await touch("Move", at(0.9));
    expect(asked.at(-1)).toEqual([68, 68]);
    await touch("Move", -300);
    expect(asked.at(-1)).toEqual([18, 68]);
  });

  it("asks for nothing while the finger stays on one number", async () => {
    await show([68]);
    await touch("Grant", at(0.5));
    await touch("Move", at(0.5) + 0.2);
    await touch("Release", at(0.5) + 0.2);
    expect(asked).toEqual([]);
  });

  it.each([
    ["left takes the lower", 0.4, [58, 68]],
    ["right takes the upper", 0.6, [68, 78]],
  ])("parts two knobs on one number by the way the finger goes: %s", async (_what, to, next) => {
    await show([68, 68]);
    await touch("Grant", at(0.5));
    await touch("Move", at(0.5));
    expect(asked).toEqual([]);
    await touch("Move", at(to));
    expect(asked).toEqual([next]);
  });

  it.each(["Release", "Terminate"] as const)("lets the knob go on %s", async (end) => {
    await show([25]);
    await touch("Grant", at(0.5));
    await touch("Move", at(0.6));
    await touch(end, at(0.6));
    asked.length = 0;
    await touch("Move", at(0.9));
    expect(asked).toEqual([]);
    expect(now("Youngest")).toBe(78);
  });
});
