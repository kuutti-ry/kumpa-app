import { screen } from "@testing-library/react-native";
import { type HostNode, hiddenNodes, rootsOf, visit } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { ChoiceMark } from "./ChoiceMark";

// The mark before an option (#863): a circle where one answer stands, a square
// box where several can, filled or ticked when chosen. The four differ by shape,
// never by colour alone, and none is read aloud.

/** The shapes drawn, in order: what the eye tells the four apart by. */
const shapes = () => {
  const found: string[] = [];
  for (const root of rootsOf(screen.toJSON() as HostNode)) {
    visit(root, (node) => {
      const shape = /^RNSVG(Circle|Rect|Path)$/.exec(node.type)?.[1];
      if (shape) found.push(shape);
    });
  }
  return found;
};

describe("ChoiceMark", () => {
  it.each([
    ["an empty circle for one answer not chosen", false, false, ["Circle"]],
    ["a circle with a dot for the one chosen", false, true, ["Circle", "Circle"]],
    ["an empty box for one of several not chosen", true, false, ["Rect"]],
    ["a box with a tick for one of several chosen", true, true, ["Rect", "Path"]],
  ])("is %s", async (_what, several, chosen, drawn) => {
    await renderWithTheme(<ChoiceMark several={several} chosen={chosen} />);
    expect(shapes()).toEqual(drawn);
  });

  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])("is hidden from a screen reader (several %s, chosen %s)", async (several, chosen) => {
    await renderWithTheme(<ChoiceMark several={several} chosen={chosen} />);
    const [mark, ...others] = hiddenNodes(screen.toJSON() as HostNode);
    expect(mark?.type).toBe("RNSVGSvgView");
    expect(mark?.props.importantForAccessibility).toMatch(/^no/);
    expect(others).toEqual([]);
  });
});
