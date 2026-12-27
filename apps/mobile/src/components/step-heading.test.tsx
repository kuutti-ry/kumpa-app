import { screen } from "@testing-library/react-native";
import { Dimensions, StyleSheet } from "react-native";
import { renderWithTheme } from "@/test/render";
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
