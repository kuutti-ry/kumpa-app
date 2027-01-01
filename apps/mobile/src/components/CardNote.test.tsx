import { screen } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import type * as React from "react";
import { Dimensions, StyleSheet } from "react-native";
import { type HostNode, hiddenNodes, markBefore, noProblems, rootsOf, visit } from "@/test/a11y";
import { hasCutText } from "@/test/layout";
import { renderWithTheme } from "@/test/render";
import { MAX_FONT_SCALE } from "@/theme/a11y";
import { CardNote } from "./CardNote";

// What a card does with an answer, said where it is given (#863): each kind in
// its own words, an open eye before what a card shows and a crossed one before
// what none does, the eye never read aloud.

type Kind = React.ComponentProps<typeof CardNote>["kind"];

/** The eye's own drawing: the open one has its pupil, a circle, and the crossed one its stroke. */
const eye = () => {
  let circles = 0;
  let paths = 0;
  for (const root of rootsOf(screen.toJSON() as HostNode)) {
    visit(root, (node) => {
      if (node.type === "RNSVGCircle") circles += 1;
      if (node.type === "RNSVGPath") paths += 1;
    });
  }
  return circles === 1 ? "open" : paths > 1 ? "crossed" : "none";
};

const KINDS = [
  ["always", "open", "Always on your card"],
  ["words", "open", "On your card"],
  ["age", "open", "Your age is always on your card"],
  ["never", "crossed", "Never on your card. Only used for matching."],
  ["nobody", "crossed", "Never shown to anyone. Only used for matching."],
] as const satisfies ReadonlyArray<readonly [Kind, string, string]>;

describe("CardNote", () => {
  it.each(KINDS)("says %s with an %s eye: %s", async (kind, drawn, words) => {
    await renderWithTheme(<CardNote kind={kind} />);
    expect(screen.getAllByText(/./).map((node) => node.props.children)).toEqual([words]);
    expect(eye()).toBe(drawn);
    const tree = screen.toJSON() as HostNode;
    expect(markBefore(tree, words)).toBe(true);
    expect(hiddenNodes(tree)).toHaveLength(1);
  });

  it("is words to read, nothing to press, and wraps rather than being cut", async () => {
    await renderWithTheme(<CardNote kind="nobody" />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(hasCutText(screen.toJSON() as HostNode)).toBe(false);
    noProblems();
  });

  it.each([1, 1.5, MAX_FONT_SCALE, 3])(
    "has the eye in the middle of the first line at a text size of %s",
    async (fontScale) => {
      const { fontSize } = (
        require("../../tailwind.config.js") as {
          theme: { extend: { fontSize: { small: [string, { lineHeight: string }] } } };
        }
      ).theme.extend;
      const window = jest
        .spyOn(Dimensions, "get")
        .mockReturnValue({ width: 393, height: 852, scale: 3, fontScale });
      try {
        await renderWithTheme(<CardNote kind="nobody" />);
        const words = screen.getByText(/^Never shown/);
        const eyes = words.parent?.children[0] as typeof words;
        expect(eyes.props.className).toBe("justify-center");
        // As tall as one line of the words, which stop growing at the app's most.
        const { height } = StyleSheet.flatten(eyes.props.style);
        const line = Number.parseFloat(fontSize.small[1].lineHeight);
        expect(height).toBeCloseTo(line * Math.min(fontScale, MAX_FONT_SCALE), 0);
      } finally {
        window.mockRestore();
      }
    },
  );

  describe.each([
    [
      "fi-FI",
      {
        always: "Aina kortillasi",
        words: "Kortillasi",
        age: "Ikäsi on aina kortillasi",
        never: "Ei koskaan kortillasi. Käytetään vain yhdistämiseen.",
        nobody: "Ei näytetä kenellekään. Käytetään vain yhdistämiseen.",
      },
    ],
    [
      "sv-FI",
      {
        always: "Alltid på ditt kort",
        words: "På ditt kort",
        age: "Din ålder står alltid på ditt kort",
        never: "Visas aldrig på ditt kort. Används bara för matchning.",
        nobody: "Visas aldrig för någon. Används bara för matchning.",
      },
    ],
  ] satisfies [string, Record<Kind, string>][])("in %s", (tag, words) => {
    beforeEach(() => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    });
    afterEach(() => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    });

    it.each(KINDS.map(([kind]) => kind))("says %s", async (kind) => {
      await renderWithTheme(<CardNote kind={kind} />);
      expect(screen.getByText(words[kind])).toBeTruthy();
    });
  });
});
