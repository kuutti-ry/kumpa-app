import {
  FIELDS_FOR_COMPLETENESS,
  fieldAnswered,
  PROMPTS_FOR_COMPLETENESS,
  ProfileUpdate,
  schoolsFor,
} from "@kuutti/schema";
import { postalMatches } from "@kuutti/schema/postal-areas";
import { ageFromYearMonth } from "@kuutti-ry/tunnistus-oidc/hetu";
import { describe, expect, it } from "vitest";
import { PERSONA_HISTORIES, personaOf } from "./histories.ts";
import { DEMO_PERSONAS, personaBirth } from "./personas.ts";

// The stories of the personas (#73, ADR-014 §12).

// The demo's season, and two years on: a window wide enough for the one holds for the other.
const DAYS = [new Date(Date.UTC(2026, 9, 9)), new Date(Date.UTC(2028, 11, 31))];

describe("the stories of the personas", () => {
  it("seek an age window that holds the persona's own age, by the product's own age rule", () => {
    for (const history of PERSONA_HISTORIES) {
      if (!history.onboarding) continue;
      const { min, max } = history.onboarding.ageWindow;
      for (const at of DAYS) {
        const born = personaBirth(personaOf(history), at);
        const age = ageFromYearMonth(born.year, born.month, at);
        const where = `${history.key}, ${age} on ${at.toISOString().slice(0, 10)}`;
        expect(age, where).toBeGreaterThanOrEqual(min);
        expect(age, where).toBeLessThanOrEqual(max);
      }
    }
  });

  it("type a home the list knows, and only Otto, who left at the bank, has none", () => {
    for (const history of PERSONA_HISTORIES) {
      if (history.key === "otto") {
        expect(history.onboarding).toBeNull();
        continue;
      }
      const home = history.onboarding?.home ?? "";
      expect(
        postalMatches(home, 2).map((area) => area.code),
        history.key,
      ).toEqual([home]);
    }
  });

  it("make a member with a whole profile of every test user of the bed a person can sign in as, but the newcomer (#560)", () => {
    // Mikael's bank returns a code the parser refuses (docs/vendors/telia.md 1.4): nobody reaches him.
    // Aino, Nordea's DEMOUSER2, is the newcomer of the bed (the maintainer, 20/12/2026).
    const reachable = DEMO_PERSONAS.filter(
      (p) => p.bank && p.key !== "mikael" && p.group !== "walkthrough",
    );
    expect(reachable.map((p) => p.key)).toEqual([
      "sanna",
      "onni",
      "noa",
      "kerttu",
      "tapio",
      "ilona",
      "helmi",
    ]);
    for (const persona of reachable) {
      const history = PERSONA_HISTORIES.find((h) => h.key === persona.key);
      // Signed in, never refused: no ban, no deletion, and an onboarding that is done.
      expect(history?.onboarding, persona.key).not.toBeNull();
      expect(["nothing", "older_terms"], persona.key).toContain(history?.afterwards);
      expect(history?.profile?.fields.intent, persona.key).toBeDefined();
    }
    // Everybody with a profile has what a card needs beside the photos, so that
    // an onboarding done opens at home (the maintainer, 28/12/2026).
    for (const history of PERSONA_HISTORIES) {
      if (!history.profile || history.afterwards === "deleted") continue;
      const { fields, prompts } = history.profile;
      for (const key of FIELDS_FOR_COMPLETENESS) {
        expect(fieldAnswered(fields, key), `${history.key}: ${key}`).toBe(true);
      }
      expect(prompts.length, history.key).toBeGreaterThanOrEqual(PROMPTS_FOR_COMPLETENESS);
    }
    // The states a flow needs are on people of the mock bank alone.
    for (const history of PERSONA_HISTORIES) {
      if (history.onboarding === null || ["banned", "deleted"].includes(history.afterwards)) {
        expect(personaOf(history).bank, history.key).toBeUndefined();
      }
    }
  });

  it("answer kids, kids in the future and smoking, which onboarding asks of everybody, but for the six whose silence a flow needs (#958)", () => {
    const silent = PERSONA_HISTORIES.flatMap(({ key, profile, afterwards }) => {
      if (!profile || afterwards === "deleted") return [];
      const without = (["hasKids", "wantsKids", "smoking"] as const).filter(
        (field) => profile.fields[field] === undefined,
      );
      return without.length > 0 ? [[key, without]] : [];
    });
    expect(Object.fromEntries(silent)).toEqual({
      // deal-breakers-own-answer.yaml: a filter on what one has not answered says to share it first.
      noa: ["hasKids", "wantsKids", "smoking"],
      // short-pool.yaml: Riikka's filter on smoking leaves out everybody of her pool.
      iida: ["smoking"],
      henna: ["smoking"],
      katja: ["smoking"],
      minna: ["smoking"],
      riikka: ["smoking"],
    });
  });

  it("send a profile the contract takes, with no school of another level than the education (#958)", () => {
    for (const { key, profile } of PERSONA_HISTORIES) {
      if (!profile) continue;
      expect(ProfileUpdate.safeParse(profile).data, key).toEqual(profile);
      const offered = schoolsFor(profile.fields.education)?.first ?? [];
      for (const school of profile.fields.university ?? []) {
        expect(offered, key).toContain(school);
      }
    }
  });

  it("tell no story of a newcomer or of anybody of the ages, so the bed's DEMOUSER2 begins at the first screen", () => {
    const told = new Set(PERSONA_HISTORIES.map((h) => h.key));
    expect(told.size).toBe(PERSONA_HISTORIES.length);
    expect(DEMO_PERSONAS.filter((p) => !told.has(p.key)).map((p) => p.key)).toEqual([
      "aino",
      "mikael",
      "sofia",
      "eetu",
      "venla",
      "lauri",
      "siiri",
    ]);
    // The stores' forms name these two as members (docs/runbooks/store-review.md): whichever
    // test user is the newcomer, it is neither of them.
    for (const user of ["DEMOUSER4", "DEMOUSER1"]) {
      const named = DEMO_PERSONAS.find((p) => p.bank?.user === user);
      expect(told.has(named?.key ?? ""), user).toBe(true);
    }
    expect(DEMO_PERSONAS.find((p) => p.key === "aino")?.bank).toEqual({
      name: "Nordea",
      user: "DEMOUSER2",
    });
  });
});
