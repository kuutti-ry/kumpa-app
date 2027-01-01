import { HOBBY_GROUP_KEYS, PROFILE_FIELD_KEYS } from "@kuutti/schema";
import { screen } from "@testing-library/react-native";
import { renderWithTheme } from "@/test/render";
import { FIELD_ICONS, HOBBY_GROUP_ICONS } from "./fieldIcons";

// An icon for every field (#239), on the card's chips and the deal-breakers'
// rows: placeholders until the designer draws the set.

describe("FIELD_ICONS", () => {
  // The maintainer, 27/12/2026: a religion has no picture. The name of a
  // university abroad is drawn as its university, a typed hobby as a hobby.
  it("gives every field of the registry and the distance an icon but religion and what is part of another answer, and names no other", () => {
    const keys = [...PROFILE_FIELD_KEYS, "distance"] as const;
    expect(Object.keys(FIELD_ICONS).sort()).toEqual([...keys].sort());
    expect(keys.filter((key) => !FIELD_ICONS[key]).sort()).toEqual([
      "hobbyOther",
      "religion",
      "universityAbroad",
    ]);
  });

  it("gives each field an icon of its own", () => {
    const icons = Object.values(FIELD_ICONS).filter((icon) => icon !== null);
    expect(new Set(icons).size).toBe(icons.length);
  });
});

describe("the icon drawn here, a tin of snus", () => {
  it("takes Lucide's defaults, and what it is given instead", async () => {
    const Drawn = FIELD_ICONS.nicotine;
    if (!Drawn) throw new Error("the nicotine field has no icon");
    await renderWithTheme(<Drawn testID="plain" />);
    expect(screen.getByTestId("plain").props).toMatchObject({
      width: 24,
      height: 24,
      stroke: "currentColor",
    });
    expect(JSON.stringify(screen.toJSON())).toContain('"strokeWidth":2');
    await renderWithTheme(<Drawn testID="given" size={32} color="red" strokeWidth={3} />);
    expect(screen.getByTestId("given").props).toMatchObject({
      width: 32,
      height: 32,
      stroke: "red",
    });
    expect(JSON.stringify(screen.toJSON())).toContain('"strokeWidth":3');
  });
});

describe("HOBBY_GROUP_ICONS", () => {
  it("gives every hobby group an icon of its own (#239)", () => {
    expect(Object.keys(HOBBY_GROUP_ICONS)).toEqual([...HOBBY_GROUP_KEYS]);
    expect(new Set(Object.values(HOBBY_GROUP_ICONS)).size).toBe(HOBBY_GROUP_KEYS.length);
  });
});
