import { createI18n, typedT } from "@kuutti/i18n";
import { PROFILE_FIELD_KEYS } from "@kuutti/schema";
import {
  isNeeded,
  isSection,
  SECTION_HINTS,
  SECTION_IDS,
  SECTION_TITLES,
  type SectionItem,
  sectionItems,
  sectionOf,
} from "./sections";

describe("the sections", () => {
  it("hold every field of the registry and the document's own parts exactly once, but the word for one's gender", () => {
    const items = SECTION_IDS.flatMap((id) => [...sectionItems(id)]);
    expect([...items].sort()).toEqual(
      [
        ...PROFILE_FIELD_KEYS.filter((field) => field !== "identityLabel"),
        "displayName",
        "bio",
        "prompts",
      ].sort(),
    );
  });

  it("ask what onboarding's page asks, the school and the guild with the education (#912, #677)", () => {
    expect(sectionItems("name")).toEqual(["displayName"]);
    expect(sectionItems("education")).toEqual([
      "education",
      "university",
      "universityAbroad",
      "guild",
    ]);
    expect(sectionItems("kids")).toEqual(["hasKids", "wantsKids"]);
    expect(sectionItems("smoking")).toEqual(["smoking", "nicotine"]);
    expect(sectionItems("drinking")).toEqual(["drinking", "drugsAttitude"]);
    expect(sectionItems("exercise")).toEqual(["exercise"]);
    expect(sectionItems("pets")).toEqual(["pets"]);
    expect(sectionItems("hobbies")).toEqual(["hobbies", "hobbyOther"]);
    expect(sectionItems("work")).toEqual(["status", "field", "hideFromField", "occupationTitle"]);
  });

  it("know their own addresses from the ones that are gone", () => {
    expect(isSection("height")).toBe(true);
    const others = ["basics", "relationship", "beliefs", "lifestyle", "gender", "", "constructor"];
    expect(others.filter(isSection)).toEqual([]);
  });

  it.each(["en", "fi", "sv"] as const)("have words in %s for every title and hint", (locale) => {
    const t = typedT(createI18n({ locale }));
    for (const key of [...Object.values(SECTION_TITLES), ...Object.values(SECTION_HINTS)]) {
      expect(t(key)).not.toBe(key);
    }
  });
});

describe("sectionOf", () => {
  it("names the section that holds an item", () => {
    expect(sectionOf("monogamy")).toBe("monogamy");
    expect(sectionOf("wantsKids")).toBe("kids");
    expect(sectionOf("displayName")).toBe("name");
  });

  it("refuses an item no section holds, the gender screen's word among them", () => {
    expect(() => sectionOf("campus" as SectionItem)).toThrow("no section holds campus");
    expect(() => sectionOf("identityLabel")).toThrow("no section holds identityLabel");
  });
});

describe("isNeeded", () => {
  it("is what everybody has to answer, of what the list has a section for", () => {
    const items = SECTION_IDS.flatMap((id) => [...sectionItems(id)]);
    expect(items.filter(isNeeded).sort()).toEqual([
      "displayName",
      "education",
      "hasKids",
      "height",
      "intent",
      "languages",
      "prompts",
      "smoking",
      "wantsKids",
    ]);
  });
});
