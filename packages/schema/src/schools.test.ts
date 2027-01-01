import { describe, expect, it } from "vitest";
import { GUILD_OPTIONS, hasGuilds, UNIVERSITIES, UNIVERSITY_ABROAD } from "./guilds.ts";
import {
  EDUCATION_LEVELS,
  isUnnamedSchool,
  OTHER_VOCATIONAL_SCHOOL,
  SCHOOLS,
  schoolName,
  schoolsFor,
  VOCATIONAL_SCHOOLS,
} from "./schools.ts";

// The schools a person may name (#677, #958): the universities of guilds.ts,
// the vocational schools as Vipunen counted their students in 2025, and which
// of them a level of education puts first.

describe("the schools (#958)", () => {
  it("are the universities, the vocational schools, then another vocational school, each once", () => {
    expect(SCHOOLS).toEqual([...UNIVERSITIES, ...VOCATIONAL_SCHOOLS, OTHER_VOCATIONAL_SCHOOL]);
    expect(SCHOOLS).toHaveLength(36 + 74 + 1);
    expect(new Set(SCHOOLS).size).toBe(SCHOOLS.length);
  });

  it("list the vocational school with the most students first, and end with the smallest", () => {
    expect(VOCATIONAL_SCHOOLS.slice(0, 4).map(schoolName)).toEqual([
      "Stadin ammattiopisto",
      "Tampereen seudun ammattiopisto Tredu",
      "Omnia",
      "Keuda",
    ]);
    expect(VOCATIONAL_SCHOOLS.slice(-2).map(schoolName)).toEqual([
      "Jyväskylän palvelualan opisto",
      "Traffica",
    ]);
  });

  it("have an id a card and a filter's answer can carry, and a name of their own", () => {
    const names = VOCATIONAL_SCHOOLS.map(schoolName);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name).toBe(name?.trim());
    for (const id of [...VOCATIONAL_SCHOOLS, OTHER_VOCATIONAL_SCHOOL]) {
      expect(id, id).toMatch(/^voc(_[a-z0-9]+)+$/);
      expect(id.length, id).toBeLessThanOrEqual(40);
    }
  });

  it("leave the universities, the school abroad and another vocational school to the catalogues' words", () => {
    for (const school of [...UNIVERSITIES, OTHER_VOCATIONAL_SCHOOL] as const) {
      expect(schoolName(school), school).toBeNull();
    }
  });

  it("have no guilds beyond the universities'", () => {
    for (const school of [...VOCATIONAL_SCHOOLS, OTHER_VOCATIONAL_SCHOOL]) {
      expect(hasGuilds(school), school).toBe(false);
      expect(
        GUILD_OPTIONS.some((guild) => guild.startsWith(`${school}_`)),
        school,
      ).toBe(false);
    }
  });

  it("tell apart those that name a school from the two that name none", () => {
    expect(SCHOOLS.filter(isUnnamedSchool)).toEqual([UNIVERSITY_ABROAD, OTHER_VOCATIONAL_SCHOOL]);
  });
});

describe("the schools a level of education leads to (the maintainer, 31/12/2026, #958)", () => {
  it.each([
    ["no level yet", undefined],
    ["comprehensive school", "peruskoulu"],
  ] as const)("are not asked after %s", (_, level) => {
    expect(schoolsFor(level)).toBeNull();
  });

  it("are every school after any other level, each once, some first and the rest under them", () => {
    for (const level of EDUCATION_LEVELS.filter((one) => one !== "peruskoulu")) {
      const choice = schoolsFor(level);
      const all = [...(choice?.first ?? []), ...(choice?.others ?? [])];
      expect(all.length, level).toBe(SCHOOLS.length);
      expect([...all].sort(), level).toEqual([...SCHOOLS].sort());
      expect(choice?.first.length, level).toBeGreaterThan(0);
      expect(choice?.others.length, level).toBeGreaterThan(0);
    }
  });

  it("begin with the vocational schools after an upper secondary or vocational education", () => {
    expect(schoolsFor("toinen_aste")).toEqual({
      first: [...VOCATIONAL_SCHOOLS, OTHER_VOCATIONAL_SCHOOL],
      others: UNIVERSITIES,
    });
  });

  it.each(["kandi", "maisteri"] as const)(
    "begin with the universities of both kinds after %s",
    (level) => {
      expect(schoolsFor(level)).toEqual({
        first: UNIVERSITIES,
        others: [...VOCATIONAL_SCHOOLS, OTHER_VOCATIONAL_SCHOOL],
      });
    },
  );

  it("begin with the universities that give a doctorate after one, the applied ones among the others", () => {
    const choice = schoolsFor("tohtori");
    // Finland's thirteen universities, and abroad.
    expect(choice?.first).toHaveLength(13 + 1);
    expect(choice?.first.at(-1)).toBe(UNIVERSITY_ABROAD);
    for (const applied of ["metropolia", "haaga_helia", "laurea", "novia"] as const) {
      expect(choice?.first, applied).not.toContain(applied);
    }
    expect(
      choice?.others.slice(0, 22).every((school) => UNIVERSITIES.includes(school as never)),
    ).toBe(true);
  });
});
