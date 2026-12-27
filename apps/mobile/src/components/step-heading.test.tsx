import { fireEvent, screen } from "@testing-library/react-native";
import { Dimensions, StyleSheet } from "react-native";
import { renderWithTheme, underProviders } from "@/test/render";
import { Slab } from "./celebration";
import { StepProgress, StepTitle } from "./step-heading";

// A step's question and where the walk stands (onboarding, #581, #863): the
// words are what a screen reader reads, and the slab's blob and sparks and the
// bar under the words are never read.

const QUESTION = "Who are you looking for?";

type HostNode = { type?: string; props?: Record<string, unknown>; children?: unknown };

/** Walks the drawn tree, telling each node whether a screen reader is kept out of it. */
const walk = (visit: (node: HostNode, hidden: boolean) => void) => {
  const go = (node: unknown, hidden: boolean): void => {
    if (Array.isArray(node)) {
      for (const each of node) go(each, hidden);
      return;
    }
    if (!node || typeof node !== "object") return;
    const host = node as HostNode;
    const props = host.props ?? {};
    const under =
      hidden ||
      props.accessibilityElementsHidden === true ||
      props.importantForAccessibility === "no-hide-descendants";
    visit(host, under);
    go(host.children, under);
  };
  go(screen.toJSON(), false);
};

/** The drawings on the screen, and those of them a screen reader would reach. */
const drawings = () => {
  const found = { all: 0, spoken: 0 };
  walk((node, hidden) => {
    if (node.type !== "RNSVGSvgView") return;
    found.all += 1;
    if (!hidden) found.spoken += 1;
  });
  return found;
};

/** The bar's segments, by the token each is filled with, and whether any is read. */
const segments = () => {
  const fills: string[] = [];
  let spoken = 0;
  walk((node, hidden) => {
    const className = String(node.props?.className ?? "");
    if (!/\bflex-1 rounded-full\b/.test(className)) return;
    fills.push(className.match(/\bbg-(primary|ring|border)\b/)?.[1] ?? "none");
    if (!hidden) spoken += 1;
  });
  return { fills, spoken };
};

afterEach(() => jest.restoreAllMocks());

describe("A step's heading", () => {
  it("reads the step's question as the screen's one heading, and none of what is drawn round it", async () => {
    await renderWithTheme(<StepTitle>{QUESTION}</StepTitle>);
    expect(screen.getAllByRole("heading").map((each) => each.props.children)).toEqual([QUESTION]);
    // The blob behind and the sparks at the corner.
    expect(drawings()).toEqual({ all: 2, spoken: 0 });
  });

  it("stands in a tilted slab of the accent colour, outlined in the ink", async () => {
    await renderWithTheme(<StepTitle>{QUESTION}</StepTitle>);
    const heading = screen.getByRole("heading");
    expect(String(heading.props.className).split(" ")).toContain("text-accent-foreground");
    const slab = heading.parent;
    expect(String(slab?.props.className).split(" ")).toEqual(
      expect.arrayContaining(["bg-accent", "border-stroke"]),
    );
    expect(StyleSheet.flatten(slab?.parent?.props.style).transform).toEqual([{ rotate: "-3deg" }]);
  });

  it.each([
    [320, 40],
    [240, 30],
    [1024, 40],
  ])("fits the question to a window %s points wide, at %s points at most", async (width, size) => {
    jest.spyOn(Dimensions, "get").mockReturnValue({ width, height: 800, scale: 2, fontScale: 1 });
    await renderWithTheme(<StepTitle>{QUESTION}</StepTitle>);
    expect(StyleSheet.flatten(screen.getByRole("heading").props.style).fontSize).toBe(size);
  });
});

// The slab sets its own size, so the heading's own rule (#757) does not reach
// it: it keeps its words whole itself. Seen on an iPhone in Finnish, where the
// star sign's title stood as "Horoskooppime" over "rkki" (#863).
describe("A title's word too wide for the slab", () => {
  const LONG = "Horoskooppimerkki";
  /** What the phone reports after laying the text out: each line with the space it ends at. */
  const layout = (...lines: string[]) => ({
    nativeEvent: { lines: lines.map((text) => ({ text })) },
  });
  const size = () => StyleSheet.flatten(screen.getByRole("heading").props.style).fontSize;
  const lineHeight = () => StyleSheet.flatten(screen.getByRole("heading").props.style).lineHeight;
  const laidOut = (event: ReturnType<typeof layout>) =>
    fireEvent(screen.getByRole("heading"), "textLayout", event);

  beforeEach(() => {
    jest
      .spyOn(Dimensions, "get")
      .mockReturnValue({ width: 402, height: 874, scale: 3, fontScale: 1 });
  });

  it("is drawn smaller once a line ends inside the word, and again while one still does", async () => {
    await renderWithTheme(<StepTitle>{LONG}</StepTitle>);
    expect(size()).toBe(40);
    await laidOut(layout("Horoskooppime", "rkki"));
    expect(size()).toBe(36);
    expect(lineHeight()).toBe(39);
    await laidOut(layout("Horoskooppimer", "kki"));
    expect(size()).toBe(32);
    // Whole at last: the size stays.
    await laidOut(layout(LONG));
    expect(size()).toBe(32);
  });

  it.each([
    ["on one line", layout("Who are you looking for?")],
    ["between its words", layout("Who are you ", "looking for?")],
    ["after a hyphen", layout("Ei-", "monogaminen")],
    ["at a line's end", layout("Who are you\n", "looking for?")],
    ["with no lines reported", layout()],
  ])("keeps its size when the lines break %s", async (_where, event) => {
    await renderWithTheme(<StepTitle>{QUESTION}</StepTitle>);
    await laidOut(event);
    expect(size()).toBe(40);
  });

  it("stops at half its size, and leaves the word to break there", async () => {
    await renderWithTheme(<StepTitle>{LONG}</StepTitle>);
    const sizes = [size()];
    for (let pass = 0; pass < 12; pass += 1) {
      await laidOut(layout("Horo", "skooppimerkki"));
      sizes.push(size());
    }
    // 40, then nine tenths each time, rounded down, while that is 20 or more.
    expect(sizes.slice(0, 7)).toEqual([40, 36, 32, 28, 25, 22, 22]);
    expect(Math.min(...sizes)).toBe(22);
  });

  it("starts other words at their full size, and keeps what it found for these", async () => {
    const { rerender } = await renderWithTheme(<StepTitle>{LONG}</StepTitle>);
    await laidOut(layout("Horoskooppime", "rkki"));
    expect(size()).toBe(36);
    // Drawn again as it is, it keeps the size found for it.
    await rerender(underProviders(<StepTitle>{LONG}</StepTitle>));
    expect(size()).toBe(36);
    await rerender(underProviders(<StepTitle>{QUESTION}</StepTitle>));
    expect(size()).toBe(40);
    await rerender(underProviders(<StepTitle>{LONG}</StepTitle>));
    expect(size()).toBe(36);
  });

  it("starts the same words at their full size in another width", async () => {
    const { rerender } = await renderWithTheme(<Slab room={300}>{LONG}</Slab>);
    expect(size()).toBe(47);
    await laidOut(layout("Horoskooppi", "merkki"));
    expect(size()).toBe(42);
    await rerender(underProviders(<Slab room={340}>{LONG}</Slab>));
    expect(size()).toBe(53);
    await rerender(underProviders(<Slab room={300}>{LONG}</Slab>));
    expect(size()).toBe(42);
  });
});

describe("Where the walk stands", () => {
  it.each([
    [undefined, "Step 3 of 8"],
    ["step", "Step 3 of 8"],
    ["about", "About you 3 of 8"],
    ["words", "Your words 3 of 8"],
  ] as const)("says it where it changes, counted as %s", async (kind, words) => {
    await renderWithTheme(<StepProgress step={3} total={8} kind={kind} />);
    expect(screen.getByText(words).props.accessibilityLiveRegion).toBe("polite");
  });

  it.each([
    ["the first", 1, ["ring", "border", "border", "border"]],
    ["one in the middle", 3, ["primary", "primary", "ring", "border"]],
    ["the last", 4, ["primary", "primary", "primary", "ring"]],
  ])(
    "fills the steps done and marks this one apart, unread, at %s",
    async (_which, step, fills) => {
      await renderWithTheme(<StepProgress step={step} total={4} />);
      expect(segments()).toEqual({ fills, spoken: 0 });
    },
  );
});
