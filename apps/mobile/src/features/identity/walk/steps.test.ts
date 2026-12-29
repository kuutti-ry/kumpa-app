import type { HeldAnswers } from "../held-answers";
import {
  answeredAll,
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

// The order of the walk before the bank (the maintainer, 28/12/2026), written
// out: the screens' own list is not read here.
const ABOUT = ["name", "gender", "height", "home", "education", "languages"] as const;
const SEEK = ["seeks", "ages", "intent", "monogamy"] as const;
const MORE = ["religion", "politics", "lifestyle", "kids", "work", "hobbies", "zodiac"] as const;
const WHOLE: WalkStep[] = [
  ...ABOUT,
  ...SEEK,
  "offer",
  ...MORE,
  "photos",
  "prompts",
  "voice",
  "bio",
];
const SKIPPED: WalkStep[] = [...ABOUT, ...SEEK, "offer", "photos", "prompts"];
const withLabel = (steps: WalkStep[]): WalkStep[] =>
  steps.flatMap((step) => (step === "gender" ? [step, "identityLabel" as const] : [step]));

const NOW = 0;
const photo = { uri: "file:///x.jpg", width: 1, height: 1, mimeType: "image/jpeg" };
const words = (["sunday", "teach_me", "forest"] as const).map((key) => ({ key, answer: "x" }));
const HELD: HeldAnswers = {
  name: "Aino",
  gender: "woman",
  postalCode: "00530",
  seeks: ["man"],
  ageWindow: { min: 18, max: 99 },
  fields: { height: 170, education: "kandi", languages: ["fi"], intent: "casual" },
  photos: [photo, photo],
  prompts: words,
  at: NOW,
};
/** Everything held but one of the profile's answers. */
const lacking = (key: "height" | "education" | "languages" | "intent"): Partial<HeldAnswers> => {
  const { [key]: _gone, ...fields } = HELD.fields ?? {};
  return { fields };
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
      "the photos and the questions right after Not now, and nothing after them",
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

  it("goes from the voice answer to the terms where the offer was turned down since (ADR-086)", () => {
    expect(stepAfter("voice", { gender: "man", skipped: true })).toBe("done");
    expect(stepBefore("voice", { gender: "man", skipped: true })).toBe("prompts");
  });

  it("lets a person pass every screen but those a card is not shown without", () => {
    expect(withLabel(WHOLE).filter((step) => !OPTIONAL_STEPS.has(step))).toEqual([
      "name",
      "gender",
      "identityLabel",
      "height",
      "home",
      "education",
      "languages",
      "seeks",
      "ages",
      "intent",
      "offer",
      "photos",
      "prompts",
    ]);
  });

  it("asks each of the profile's answers on one screen alone", () => {
    const asked = Object.values(STEP_FIELDS).flat();
    expect(new Set(asked).size).toBe(asked.length);
  });
});

/** Each thing a card is not shown without, in the order it is asked, and an answer that is none. */
const MISSING: [string, Partial<HeldAnswers>, WalkStep][] = [
  ["the name with a blank one", { name: "  " }, "name"],
  ["the name", { name: undefined }, "name"],
  ["the gender", { gender: undefined }, "gender"],
  ["the height", lacking("height"), "height"],
  ["the height with none of the profile's answers", { fields: undefined }, "height"],
  ["the home", { postalCode: undefined }, "home"],
  ["the education", lacking("education"), "education"],
  ["the languages", lacking("languages"), "languages"],
  ["whom one seeks", { seeks: undefined }, "seeks"],
  ["the ages", { ageWindow: undefined }, "ages"],
  ["what one is here for", lacking("intent"), "intent"],
  ["the photos with one of two", { photos: [photo] }, "photos"],
  ["the photos", { photos: undefined }, "photos"],
  ["the questions with two of three", { prompts: words.slice(1) }, "prompts"],
  ["the questions", { prompts: undefined }, "prompts"],
];

describe("everything a card needs", () => {
  it("is answered with all of it held, and with what one is asked for nowhere left out", () => {
    expect(answeredAll(HELD)).toBe(true);
    expect(answeredAll(null)).toBe(false);
    expect(answeredAll({ at: NOW })).toBe(false);
  });

  it("is answered without photos the phone could not open, where the walk was let past them (#922)", () => {
    expect(answeredAll({ ...HELD, photos: undefined, withoutPhotos: true })).toBe(true);
    expect(answeredAll({ ...HELD, photos: [photo], withoutPhotos: true })).toBe(true);
    // Only the photos: the questions are asked all the same.
    expect(answeredAll({ ...HELD, prompts: undefined, withoutPhotos: true })).toBe(false);
  });

  it.each(MISSING)("is not without %s", (_, missing) => {
    expect(answeredAll({ ...HELD, ...missing })).toBe(false);
  });
});

describe("where a walk picks up again", () => {
  it.each(MISSING)(
    "is at %s when that is the first missing, wherever it stood after",
    (_, missing, step) => {
      expect(startOf({ ...HELD, ...missing, step: "bio" })).toBe(step);
      expect(startOf({ ...HELD, ...missing, step: WALK_DONE })).toBe(step);
      // One that names no screen of the walk goes on from the offer, once the parts before it are answered.
      const known = WHOLE.indexOf(step) < WHOLE.indexOf("offer") ? step : "offer";
      expect(startOf({ ...HELD, ...missing })).toBe(known);
      expect(startOf({ ...HELD, ...missing, step: "no-such-screen" })).toBe(known);
    },
  );

  it.each<WalkStep>(["prompts", "voice", "bio"])(
    "is at %s though no photo is held, where the walk was let past them (#922)",
    (step) => {
      expect(startOf({ ...HELD, photos: undefined, withoutPhotos: true, step })).toBe(step);
    },
  );

  it("is at the first question with nothing held", () => {
    expect(startOf(null)).toBe("name");
    expect(startOf({ at: NOW })).toBe("name");
  });

  it.each(withLabel(WHOLE))("is at %s when it stood there with everything held", (step) => {
    expect(startOf({ ...HELD, step })).toBe(step);
  });

  it("is at the screen it stood on when that comes before the first without an answer", () => {
    expect(startOf({ ...HELD, ...lacking("education"), step: "gender" })).toBe("gender");
    expect(startOf({ ...HELD, ...lacking("education"), step: "education" })).toBe("education");
  });

  it("is at the offer with everything held and no screen this build knows", () => {
    expect(startOf(HELD)).toBe("offer");
    expect(startOf({ ...HELD, step: "no-such-screen" })).toBe("offer");
  });

  it("sends nobody back for the consent, which the terms ask again", () => {
    expect(startOf({ ...HELD, step: "photos" })).toBe("photos");
  });

  it.each([
    ["the few words about oneself, the walk's last screen", undefined, "bio"],
    ['the questions after "Not now" at the offer, which passes the words', true, "prompts"],
  ] as const)("is, for a walk walked to its end, at %s", (_, passed, step) => {
    const last = startOf({ ...HELD, passed, step: WALK_DONE });
    expect(last).toBe(step);
    // The terms come after it.
    expect(stepAfter(last, { gender: "woman", skipped: passed === true })).toBe("done");
  });

  it.each<[WalkStep, number, WalkStep]>([
    ["prompts", 1, "photos"],
    ["bio", 0, "photos"],
    ["bio", 2, "bio"],
    ["voice", 1, "photos"],
    ["voice", 2, "voice"],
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
    // Every answer held says nothing of it: the walk may stand on any screen.
    for (const step of [undefined, "photos", "prompts", "bio", "no-such-screen"]) {
      expect(walkDone({ ...HELD, step })).toBe(false);
    }
    expect(walkDone(null)).toBe(false);
  });
});

describe("the counter over a screen", () => {
  type Counter = ReturnType<typeof counterOf>;
  const counted = (kind: "about" | "seek" | "more" | "words", steps: readonly WalkStep[]) =>
    steps.map((step, at): [WalkStep, Counter] => [
      step,
      { kind, step: at + 1, total: steps.length },
    ]);

  it.each<[WalkStep, Counter]>([
    ...counted("about", ABOUT),
    // The label is part of the gender's question.
    ["identityLabel", { kind: "about", step: 2, total: 6 }],
    ...counted("seek", SEEK),
    ["offer", null],
    ...counted("more", MORE),
    ...counted("words", ["photos", "prompts", "voice", "bio"]),
  ])("of %s counts it among the screens of its part", (step, counter) => {
    expect(counterOf(step, false)).toEqual(counter);
  });

  it('leaves out the voice answer and the few words about oneself after "Not now", which passes them', () => {
    expect(counterOf("photos", true)).toEqual({ kind: "words", step: 1, total: 2 });
    expect(counterOf("prompts", true)).toEqual({ kind: "words", step: 2, total: 2 });
    // The parts before the offer count the same.
    expect(counterOf("languages", true)).toEqual({ kind: "about", step: 6, total: 6 });
    expect(counterOf("monogamy", true)).toEqual({ kind: "seek", step: 4, total: 4 });
  });
});
