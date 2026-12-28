import { describe, expect, it } from "vitest";
import { ageInYears } from "./card.ts";
import { type CompletenessSnapshot, completeness } from "./completeness.ts";

// No bio: the few words about oneself are no part of the rule (#681, #891), so
// the snapshot does not carry them.
const ready: CompletenessSnapshot = {
  displayName: "Aino",
  fields: { height: 168, education: "kandi", languages: ["fi"] },
  answeredPrompts: 3,
  approvedPhotos: 3,
  seeks: "women",
  ageWindow: [25, 35],
};

describe("the completeness rule", () => {
  it.each([
    ["everything there", ready, []],
    ["no name", { ...ready, displayName: null }, ["display_name"]],
    ["an empty name", { ...ready, displayName: "" }, ["display_name"]],
    ["no height", { ...ready, fields: { ...ready.fields, height: undefined } }, ["height"]],
    [
      "no education",
      { ...ready, fields: { ...ready.fields, education: undefined } },
      ["education"],
    ],
    ["no language", { ...ready, fields: { ...ready.fields, languages: undefined } }, ["languages"]],
    ["no photo", { ...ready, approvedPhotos: 0 }, ["photos"]],
    ["one photo", { ...ready, approvedPhotos: 1 }, ["photos"]],
    ["two photos are enough", { ...ready, approvedPhotos: 2 }, []],
    ["no answered question", { ...ready, answeredPrompts: 0 }, ["prompts"]],
    ["two answered questions", { ...ready, answeredPrompts: 2 }, ["prompts"]],
    ["six answered questions", { ...ready, answeredPrompts: 6 }, []],
    ["whom one seeks not answered", { ...ready, seeks: null }, ["seeks"]],
    ["no age window", { ...ready, ageWindow: null }, ["age_window"]],
    ["onboarding not done", { ...ready, seeks: null, ageWindow: null }, ["seeks", "age_window"]],
    [
      "nothing at all",
      {
        displayName: null,
        fields: {},
        answeredPrompts: 0,
        approvedPhotos: 0,
        seeks: null,
        ageWindow: null,
      },
      [
        "display_name",
        "height",
        "education",
        "languages",
        "seeks",
        "age_window",
        "photos",
        "prompts",
      ],
    ],
  ] as const)("%s", (_name, snapshot, missing) => {
    const verdict = completeness(snapshot);
    expect(verdict.missing).toEqual(missing);
    expect(verdict.complete).toBe(missing.length === 0);
  });
});

describe("the age on the card", () => {
  it("is whole years from the bank-verified year and month, never a day", () => {
    expect(ageInYears(1990, 6, new Date("2026-05-15T00:00:00Z"))).toBe(35);
    expect(ageInYears(1990, 6, new Date("2026-06-01T00:00:00Z"))).toBe(36);
    expect(ageInYears(1990, 6, new Date("2026-12-31T23:59:59Z"))).toBe(36);
    // By the Finnish calendar: 21:30 UTC on 31 May is already 1 June in Helsinki.
    expect(ageInYears(1990, 6, new Date("2026-05-31T21:30:00Z"))).toBe(36);
    expect(ageInYears(1990, 6, new Date("2026-05-31T20:30:00Z"))).toBe(35);
  });
});
