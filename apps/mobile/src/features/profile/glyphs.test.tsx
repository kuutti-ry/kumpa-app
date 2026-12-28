import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PARTY_OPTIONS, PROFILE_FIELDS } from "@kuutti/schema";
import { act, screen } from "@testing-library/react-native";
import type React from "react";
import { Choice } from "@/components/Choice";
import { a11yProblems, type HostNode, hiddenNodes, pressables } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { GLYPH_FIELDS, OptionGlyph, optionGlyph } from "./glyphs";

const show = (ui: React.ReactElement) =>
  act(async () => {
    renderWithTheme(ui);
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
  });

describe("the option glyphs (#213)", () => {
  // On Android the image's tint fills every shape that names no colour itself or
  // through its parents, whatever a style sheet in the file says: the Christian
  // Democrats' mark was a filled heart there (28/12/2026).
  it("name each shape's colour on the shape, and in no style sheet", () => {
    const folder = join(__dirname, "../../../assets/glyphs");
    const files = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((file) =>
      file.endsWith(".svg"),
    );
    expect(files).toContain(join("politics", "kd.svg"));
    const styled = files.filter((file) =>
      /<style|\sclass=/.test(readFileSync(join(folder, file), "utf8")),
    );
    expect(styled).toEqual([]);
  });

  it("exist for every party and for every sign, and for nothing else", () => {
    for (const party of PARTY_OPTIONS) expect(optionGlyph("politics", party)).not.toBeNull();
    expect(optionGlyph("politics", "none_of_them")).toBeNull();
    for (const sign of PROFILE_FIELDS.zodiac.options)
      expect(optionGlyph("zodiac", sign)).not.toBeNull();
    // The maintainer, 27/12/2026: a religion is its name alone.
    for (const option of PROFILE_FIELDS.religion.options)
      expect(optionGlyph("religion", option)).toBeNull();
    expect(optionGlyph("intent", "long_term")).toBeNull();
    expect(GLYPH_FIELDS).toEqual(["politics", "zodiac"]);
  });

  it("is decorative in an option: its words are the name and the only thing a screen reader meets", async () => {
    const onPress = jest.fn();
    await show(
      <Choice
        label="Corgi"
        chosen={false}
        onPress={onPress}
        glyph={<OptionGlyph field="zodiac" option="corgi" />}
      />,
    );
    expect(screen.getByRole("radio", { name: "Corgi" })).toBeTruthy();
    expect(screen.queryByRole("image")).toBeNull();
    // The circle before the name, and the drawing.
    expect(hiddenNodes(screen.toJSON() as HostNode)).toHaveLength(2);
    expect(pressables(screen.toJSON() as HostNode).flatMap(a11yProblems)).toEqual([]);
  });

  it("is nothing for an option without one, so its words stand alone", async () => {
    await show(<OptionGlyph field="politics" option="none_of_them" />);
    expect(hiddenNodes(screen.toJSON() as HostNode)).toEqual([]);
  });
});
