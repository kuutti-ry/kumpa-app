import { screen } from "@testing-library/react-native";
import { Icon } from "@/components/ui/icon";
import { type HostNode, hiddenNodes } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { DECISION_ICONS } from "./faceButtons";

// The marks Like and Pass can carry (#520): one ink, the text's, so that no
// console's colours come in and the four token sets hold; the mark alone, since
// the button is the disc (the maintainer, 01/01/2027); decorative, so the word
// stays the meaning.

const shapes = (node: HostNode | string): HostNode[] => {
  if (typeof node === "string") return [];
  return [
    ...(node.type === "RNSVGPath" || node.type === "RNSVGCircle" ? [node] : []),
    ...(node.children ?? []).flatMap(shapes),
  ];
};

describe("the face buttons (#520)", () => {
  it.each([
    ["✕", DECISION_ICONS.shapes.like],
    ["○", DECISION_ICONS.shapes.pass],
    ["A", DECISION_ICONS.letters.like],
    ["B", DECISION_ICONS.letters.pass],
  ])("draws %s as a line in the text's colour, with no disc under it", async (_mark, icon) => {
    await renderWithTheme(<Icon as={icon} />);
    const icons = hiddenNodes(screen.toJSON() as HostNode);
    expect(icons).toHaveLength(1);
    // The line's colour is the whole icon's, and the one shape in it brings none
    // of its own: react-native-svg lists what a shape sets itself in `propList`.
    expect(icons[0]?.props).toMatchObject({ stroke: "currentColor", fill: "none" });
    const drawn = icons.flatMap(shapes);
    expect(drawn).toHaveLength(1);
    expect(drawn[0]?.props.propList ?? []).toEqual([]);
  });
});
