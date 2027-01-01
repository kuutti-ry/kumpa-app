import { PROFILE_PARTS } from "@kuutti/schema";
import { AFTER_STEPS, fieldsOf, openAt, wayOf } from "./steps";

// The screens after the bank (#958), in the order of the maintainer's sheet of
// 01/01/2027, the voice answer moved to the end on their word of that day.

const ASKED = { consented: true, voiced: false };

describe("the screens after the bank", () => {
  it("are the twelve of the sheet, the most useful first, the voice answer and the last words at the end", () => {
    expect(AFTER_STEPS).toEqual([
      "ages",
      "monogamy",
      "hobbies",
      "religion",
      "work",
      "drinking",
      "politics",
      "exercise",
      "zodiac",
      "pets",
      "voice",
      "bio",
    ]);
    expect(wayOf(ASKED)).toEqual(AFTER_STEPS);
  });

  it("leave no optional page of the profile unasked", () => {
    for (const page of PROFILE_PARTS.more) expect(AFTER_STEPS).toContain(page);
  });

  it.each([
    ["ages", []],
    ["voice", []],
    ["bio", []],
    ["monogamy", ["monogamy"]],
    // The typed hobby is asked inside the hobbies.
    ["hobbies", ["hobbies"]],
    ["work", ["status", "field", "hideFromField", "occupationTitle"]],
    ["drinking", ["drinking", "drugsAttitude"]],
  ] as const)("draw the questions of %s", (step, fields) => {
    expect(fieldsOf(step)).toEqual(fields);
  });

  it("pass over a religion and the parties without the consent for sensitive answers, and nothing else", () => {
    const way = wayOf({ ...ASKED, consented: false });
    expect(AFTER_STEPS.filter((step) => !way.includes(step))).toEqual(["religion", "politics"]);
  });

  it("pass over the voice answer where the account has one", () => {
    const way = wayOf({ ...ASKED, voiced: true });
    expect(AFTER_STEPS.filter((step) => !way.includes(step))).toEqual(["voice"]);
  });

  it("keep the one the person stands on, whatever changed meanwhile", () => {
    expect(wayOf({ consented: false, voiced: true }, "religion")).toEqual(
      AFTER_STEPS.filter((step) => step !== "voice" && step !== "politics"),
    );
    expect(wayOf({ consented: false, voiced: true }, "voice")).toContain("voice");
  });
});

describe("where they open", () => {
  it.each([
    ["the first, for an account just made", "start", ASKED, "ages"],
    ["the one they stood on", "work", ASKED, "work"],
    ["the last", "bio", ASKED, "bio"],
    ["the next, past a religion", "religion", { ...ASKED, consented: false }, "work"],
    ["the last, past a voice answer there is", "voice", { ...ASKED, voiced: true }, "bio"],
  ] as const)("is %s", (_which, at, asking, step) => {
    expect(openAt(at, asking)).toBe(step);
  });
});
