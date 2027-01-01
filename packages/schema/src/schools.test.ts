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
// of them a level of education leads to.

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

describe("the schools a level of education leads to, and no others (the maintainer, 01/01/2027)", () => {
  it.each([
    ["no level yet", undefined],
    ["comprehensive school", "peruskoulu"],
  ] as const)("are not asked after %s", (_, level) => {
    expect(schoolsFor(level)).toBeNull();
  });

  it("are the vocational schools and no university after an upper secondary or vocational education", () => {
    expect(schoolsFor("toinen_aste")).toEqual([...VOCATIONAL_SCHOOLS, OTHER_VOCATIONAL_SCHOOL]);
  });

  it.each(["kandi", "maisteri"] as const)(
    "are the universities of both kinds and no vocational school after %s",
    (level) => {
      expect(schoolsFor(level)).toEqual(UNIVERSITIES);
    },
  );

  it("are the thirteen universities that give a doctorate, and one abroad, after one", () => {
    const schools = schoolsFor("tohtori") ?? [];
    expect(schools).toHaveLength(13 + 1);
    for (const applied of ["metropolia", "haaga_helia", "laurea", "novia"] as const) {
      expect(schools, applied).not.toContain(applied);
    }
    // The ten in sight end with one abroad; the rest stand in the order the other levels have them.
    expect(schools[9]).toBe(UNIVERSITY_ABROAD);
    const named = (list: readonly string[]) =>
      list.filter((school) => school !== UNIVERSITY_ABROAD);
    expect(named(schools)).toEqual(
      named(UNIVERSITIES).filter((school) => (schools as readonly string[]).includes(school)),
    );
  });

  it("have one abroad after every degree, and each school once, all of them on the list", () => {
    for (const level of EDUCATION_LEVELS) {
      const schools = schoolsFor(level);
      if (schools === null) continue;
      expect(new Set(schools).size, level).toBe(schools.length);
      for (const school of schools) expect(SCHOOLS, `${level}: ${school}`).toContain(school);
      expect(schools.includes(UNIVERSITY_ABROAD), level).toBe(level !== "toinen_aste");
    }
  });
});
