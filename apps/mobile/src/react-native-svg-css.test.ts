import { parse, type XmlAST } from "react-native-svg";
import { inlineStyles } from "react-native-svg/css";

// pnpm-workspace.yaml overrides the css-select 5 under react-native-svg across
// two majors, to 7, for the domutils and css-what it brings: the advisories on
// domutils 3 and css-what 6 are fixed in the majors css-select 7 asks for, and
// nowhere else. react-native-svg reaches css-select from react-native-svg/css
// alone, where it applies a document's <style> rules to its elements (SvgCss
// and its kin); nothing in the app imports that, so this file is the one place
// the pairing runs. Each selector below is of a kind the inliner hands
// css-select: it drops a rule with a pseudo-class first, so tags, classes, ids,
// attributes and the four combinators are all of a stylesheet's, and the list
// of attribute tests is its own. The answers are css-select 5.2.2's. Goes with
// the override.

type Props = Record<string, unknown>;

/** The props of each element that has an id, once the document's rules are applied. */
function inlined(xml: string): Record<string, Props> {
  const byId: Record<string, Props> = {};
  const collect = (node: XmlAST | string): void => {
    if (typeof node === "string") {
      return;
    }
    if (typeof node.props.id === "string") {
      byId[node.props.id] = node.props;
    }
    node.children.forEach(collect);
  };
  parse(xml, (document) => {
    const result = inlineStyles(document);
    collect(result);
    return result;
  });
  return byId;
}

const DOCUMENT = `<svg viewBox="0 0 10 10">
  <style>
    rect { fill: red }
    .ring { stroke: blue }
    #dot { opacity: 0.5 }
    g > circle { fill: green }
    g path { fill: black }
    rect + circle { stroke-width: 2 }
    rect ~ path { stroke: white }
    [d="M2 2"] { stroke: orange }
    circle.ring { stroke-dasharray: 4 }
    path#later { fill: none !important }
  </style>
  <rect id="box" width="4" height="4"/>
  <circle id="next" class="ring" r="1"/>
  <path id="later" d="M0 0" style="fill: pink"/>
  <g id="group">
    <circle id="dot" r="1"/>
    <g id="inner"><path id="deep" d="M1 1"/></g>
    <path id="marked" d="M2 2"/>
  </g>
</svg>`;

describe("react-native-svg applies a document's styles through the css-select the override gives it", () => {
  const props = inlined(DOCUMENT);

  it.each([
    ["a tag", "box", { fill: "red" }],
    ["a class, and a tag with a class", "next", { stroke: "blue", strokeDasharray: "4" }],
    ["an id", "dot", { opacity: "0.5" }],
    ["a child", "dot", { fill: "green" }],
    ["a descendant at any depth", "deep", { fill: "black" }],
    ["the next sibling", "next", { strokeWidth: "2" }],
    ["a later sibling", "later", { stroke: "white" }],
    ["an attribute's value", "marked", { stroke: "orange" }],
    ["a tag with an id, over the element's own style", "later", { fill: "none" }],
  ])("%s", (_kind, id, expected) => {
    expect(props[id]?.style).toMatchObject(expected);
  });

  it("gives every element its rules and no others", () => {
    const styles = Object.fromEntries(Object.entries(props).map(([id, own]) => [id, own.style]));

    expect(styles).toEqual({
      box: { fill: "red" },
      next: { stroke: "blue", strokeDasharray: "4", strokeWidth: "2" },
      later: { fill: "none", stroke: "white" },
      // No rule names a g, and a g is nobody's circle or path.
      group: undefined,
      dot: { opacity: "0.5", fill: "green" },
      inner: undefined,
      // A sibling combinator does not look inside a later sibling.
      deep: { fill: "black" },
      marked: { fill: "black", stroke: "orange" },
    });
  });

  // The inliner's own selector: every element with one of six colour
  // attributes, as a list of attribute tests whose names keep their capitals.
  it("resolves a variable wherever an element names a colour", () => {
    const result = inlined(
      `<svg><style>svg { --ink: #123456 }</style>
        <rect id="filled" fill="var(--ink)"/>
        <path id="drawn" stroke="var(--ink)" d="M0 0"/>
        <stop id="stopped" stop-color="var(--ink)"/>
        <circle id="plain" fill="none" r="1"/>
        <g id="bare"/>
      </svg>`,
    );

    expect(result).toEqual({
      filled: { id: "filled", fill: "#123456" },
      drawn: { id: "drawn", stroke: "#123456", d: "M0 0" },
      stopped: { id: "stopped", stopColor: "#123456" },
      plain: { id: "plain", fill: "none", r: 1 },
      bare: { id: "bare" },
    });
  });
});
