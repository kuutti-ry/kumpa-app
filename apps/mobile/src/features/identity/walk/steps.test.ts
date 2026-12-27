import type { HeldAnswers } from "../held-answers";
import {
  counterOf,
  OPTIONAL_STEPS,
  STEP_FIELDS,
  startOf,
  stepAfter,
  stepBefore,
  WALK_DONE,
  type WalkStep,
  walkDone,
} from "./steps";

const NINE = [
  "religion",
  "politics",
  "lifestyle",
  "kids",
  "education",
  "work",
  "languages",
  "hobbies",
  "zodiac",
] as const;
/** The designers' order (#863, ADR-010 §23), written out: the screens' own list is not read here. */
const FIRST = [
  "name",
  "gender",
  "seeks",
  "ages",
  "intent",
  "monogamy",
  "height",
  "home",
  "offer",
] as const;
const WHOLE: WalkStep[] = [...FIRST, ...NINE, "photos", "prompts", "bio"];
const SKIPPED: WalkStep[] = [...FIRST, "photos"];
const withLabel = (steps: WalkStep[]): WalkStep[] =>
  steps.flatMap((step) => (step === "gender" ? [step, "identityLabel" as const] : [step]));

const NOW = 0;
const photo = { uri: "file:///x.jpg", width: 1, height: 1, mimeType: "image/jpeg" };
const HELD: HeldAnswers = {
  name: "Aino",
  gender: "woman",
  seeks: ["man"],
  ageWindow: { min: 18, max: 99 },
  fields: { intent: "casual" },
  postalCode: "00530",
  photos: [photo, photo],
  at: NOW,
};

describe("the walk's order (#863)", () => {
  it.each([
    ["the whole walk", WHOLE, { gender: "woman", skipped: false }],
    ["the whole walk before a gender is chosen", WHOLE, { gender: null, skipped: false }],
    [
      "the label after a non-binary gender",
      withLabel(WHOLE),
      { gender: "non_binary", skipped: false },
    ],
    [
      "the photos right after Not now, and nothing after them",
      SKIPPED,
      { gender: "man", skipped: true },
    ],
    ["Not now with the label", withLabel(SKIPPED), { gender: "non_binary", skipped: true }],
  ] as const)("goes, both ways, through %s", (_, order, way) => {
    const forth: string[] = ["name"];
    for (let at: WalkStep | "done" = "name"; at !== "done"; ) {
      at = stepAfter(at, way);
      forth.push(at);
    }
    expect(forth).toEqual([...order, "done"]);
    const back: string[] = [];
    for (let at: WalkStep | null = order.at(-1) ?? null; at !== null; at = stepBefore(at, way)) {
      back.unshift(at);
    }
    expect(back).toEqual(order);
  });

  it("goes back from an optional screen to what stands before it, though the offer was turned down since", () => {
    expect(stepBefore("politics", { gender: "man", skipped: true })).toBe("offer");
    expect(stepAfter("politics", { gender: "man", skipped: true })).toBe("photos");
  });

  it("lets a person pass every screen but those the app cannot be used without", () => {
    expect(withLabel(WHOLE).filter((step) => !OPTIONAL_STEPS.has(step))).toEqual([
      "name",
      "gender",
      "identityLabel",
      "seeks",
      "ages",
      "intent",
      "home",
      "offer",
      "photos",
    ]);
  });

  it("asks each of the profile's answers on one screen alone", () => {
    const asked = Object.values(STEP_FIELDS).flat();
    expect(new Set(asked).size).toBe(asked.length);
  });
});

describe("where a walk picks up again", () => {
  it.each<[string, Partial<HeldAnswers>, WalkStep]>([
    ["the name with a blank one", { name: "  " }, "name"],
    ["the name", { name: undefined }, "name"],
    ["the gender", { gender: undefined }, "gender"],
    ["whom one seeks", { seeks: undefined }, "seeks"],
    ["the ages", { ageWindow: undefined }, "ages"],
    ["what one is here for", { fields: { height: 170 } }, "intent"],
    ["what one is here for with none of the profile's answers", { fields: undefined }, "intent"],
    ["the home", { postalCode: undefined }, "home"],
  ])("is at %s when that is the first missing, wherever it stood after", (_, missing, step) => {
    expect(startOf({ ...HELD, ...missing })).toBe(step);
    expect(startOf({ ...HELD, ...missing, step: "bio" })).toBe(step);
    expect(startOf({ ...HELD, ...missing, step: "no-such-screen" })).toBe(step);
  });

  it("is at the first question with nothing held", () => {
    expect(startOf(null)).toBe("name");
    expect(startOf({ at: NOW })).toBe("name");
  });

  it.each(withLabel(WHOLE))("is at %s when it stood there with everything held", (step) => {
    expect(startOf({ ...HELD, step })).toBe(step);
  });

  it("is at the screen it stood on when that comes before the first without an answer", () => {
    expect(startOf({ ...HELD, postalCode: undefined, step: "monogamy" })).toBe("monogamy");
    expect(startOf({ ...HELD, postalCode: undefined, step: "home" })).toBe("home");
  });

  it("is at the offer with everything held and no screen this build knows", () => {
    expect(startOf(HELD)).toBe("offer");
    expect(startOf({ ...HELD, step: "voice" })).toBe("offer");
  });

  it("sends nobody back for the consent, which the terms ask again", () => {
    expect(startOf({ ...HELD, step: "photos" })).toBe("photos");
  });

  it.each<[string, Partial<HeldAnswers>, WalkStep]>([
    ["one's own words, the walk's last screen", {}, "bio"],
    ['the photos after "Not now" at the offer, which passes the words', { passed: true }, "photos"],
    ["the photos with one photo left", { photos: [photo] }, "photos"],
    ["the photos with none left", { photos: undefined }, "photos"],
    ["the first question without an answer", { postalCode: undefined }, "home"],
  ])("is, for a walk walked to its end, at %s", (_, more, step) => {
    expect(startOf({ ...HELD, ...more, step: WALK_DONE })).toBe(step);
  });

  it.each([
    ["with the offer taken", false],
    ['after "Not now"', true],
  ])("is, for a walk walked to its end %s, at the screen the terms come after", (_, skipped) => {
    const last = startOf({ ...HELD, passed: skipped || undefined, step: WALK_DONE });
    expect(stepAfter(last, { gender: "woman", skipped })).toBe("done");
  });

  it.each<[WalkStep, number, WalkStep]>([
    ["prompts", 1, "photos"],
    ["bio", 0, "photos"],
    ["bio", 2, "bio"],
    ["prompts", 6, "prompts"],
    // The photos' own screen and those before it are where they stood, whatever is held.
    ["photos", 0, "photos"],
    ["zodiac", 0, "zodiac"],
    ["offer", 1, "offer"],
  ])("is, for a walk that stood at %s with %i photos, at %s", (stood, photos, step) => {
    const held = { ...HELD, photos: Array.from({ length: photos }, () => photo), step: stood };
    expect(startOf(held.photos.length > 0 ? held : { ...held, photos: undefined })).toBe(step);
  });
});

describe("a walk walked to its end", () => {
  it("is known by the screen it holds to go on from, the terms, and by nothing else", () => {
    expect(walkDone({ ...HELD, step: WALK_DONE })).toBe(true);
    expect(WALK_DONE).toBe("terms");
    // Two photos and every answer say nothing of it: the walk may stand on any screen.
    for (const step of [undefined, "photos", "prompts", "bio", "no-such-screen"]) {
      expect(walkDone({ ...HELD, step })).toBe(false);
    }
    expect(walkDone(null)).toBe(false);
  });
});

describe("the counter over a screen", () => {
  it.each<[WalkStep, ReturnType<typeof counterOf>]>([
    ["name", { kind: "step", step: 1, total: 8 }],
    ["gender", { kind: "step", step: 2, total: 8 }],
    // The label is part of the gender's question.
    ["identityLabel", { kind: "step", step: 2, total: 8 }],
    ["seeks", { kind: "step", step: 3, total: 8 }],
    ["ages", { kind: "step", step: 4, total: 8 }],
    ["intent", { kind: "step", step: 5, total: 8 }],
    ["monogamy", { kind: "step", step: 6, total: 8 }],
    ["height", { kind: "step", step: 7, total: 8 }],
    ["home", { kind: "step", step: 8, total: 8 }],
    ["offer", null],
    ...NINE.map(
      (step, at) =>
        [step, { kind: "about", step: at + 1, total: 9 }] as [
          WalkStep,
          ReturnType<typeof counterOf>,
        ],
    ),
    ["photos", null],
    ["prompts", { kind: "words", step: 1, total: 2 }],
    ["bio", { kind: "words", step: 2, total: 2 }],
  ])("of %s", (step, counter) => {
    expect(counterOf(step)).toEqual(counter);
  });
});
