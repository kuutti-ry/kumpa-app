import { NOT_TOLD } from "@kuutti/schema";
import type { HeldAnswers } from "../held-answers";
import {
  answeredAll,
  counterOf,
  isBetween,
  neededOf,
  STEP_FIELDS,
  startOf,
  stepAfter,
  stepBefore,
  WALK_DONE,
  type WalkStep,
  walkDone,
} from "./steps";

// The order of the walk before the bank (#958; the maintainer, 01/01/2027),
// written out: the screens' own list is not read here.
const ABOUT: WalkStep[] = [
  "name",
  "gender",
  "height",
  "home",
  "education",
  "languages",
  "kids",
  "smoking",
];
const SEEK: WalkStep[] = ["seeks", "intent"];
const WORDS: WalkStep[] = ["photos", "prompts"];
const WHOLE: WalkStep[] = [...ABOUT, "toSeek", ...SEEK, "toPhotos", ...WORDS, "toBank"];
const withLabel = (steps: WalkStep[]): WalkStep[] =>
  steps.flatMap((step) => (step === "gender" ? [step, "identityLabel" as const] : [step]));

const NOW = 0;
const photo = { uri: "file:///x.jpg", width: 1, height: 1, mimeType: "image/jpeg" };
const words = (["sunday", "teach_me", "forest"] as const).map((key) => ({ key, answer: "x" }));
const FIELDS = {
  height: 170,
  education: "kandi",
  languages: ["fi"],
  hasKids: "no",
  wantsKids: "not_sure",
  smoking: "never",
  intent: "casual",
} satisfies HeldAnswers["fields"];
const HELD: HeldAnswers = {
  name: "Aino",
  gender: "woman",
  postalCode: "00530",
  seeks: ["man"],
  fields: FIELDS,
  photos: [photo, photo],
  prompts: words,
  at: NOW,
};
/** Everything held but one of the profile's answers. */
const lacking = (key: keyof typeof FIELDS): Partial<HeldAnswers> => {
  const { [key]: _gone, ...fields } = FIELDS;
  return { fields };
};

describe("the walk's order (#863, #958)", () => {
  it.each<[string, WalkStep[], HeldAnswers["gender"] | null]>([
    ["the whole walk", WHOLE, "woman"],
    ["the whole walk before a gender is chosen", WHOLE, null],
    ["the gender in more detail after a non-binary one", withLabel(WHOLE), "non_binary"],
  ])("goes, both ways, through %s", (_, order, gender) => {
    const forth: string[] = ["name"];
    for (let at: WalkStep | "done" = "name"; at !== "done"; ) {
      at = stepAfter(at, gender);
      forth.push(at);
    }
    expect(forth).toEqual([...order, "done"]);
    // Back passes the screens between two parts, which ask nothing.
    const back: string[] = [];
    for (let at: WalkStep | null = "toBank"; at !== null; at = stepBefore(at, gender)) {
      back.unshift(at);
    }
    expect(back).toEqual([...order.filter((step) => !isBetween(step)), "toBank"]);
  });

  it("knows the three screens that ask nothing", () => {
    expect(withLabel(WHOLE).filter(isBetween)).toEqual(["toSeek", "toPhotos", "toBank"]);
  });

  it("asks each of the profile's answers on one screen alone", () => {
    const asked = Object.values(STEP_FIELDS).flat();
    expect(new Set(asked).size).toBe(asked.length);
  });

  it("waits for what onboarding needs of a screen's answers, and for nothing it can do without", () => {
    expect(withLabel(WHOLE).flatMap((step) => neededOf(step))).toEqual([
      "identityLabel",
      "height",
      "education",
      "languages",
      "hasKids",
      "wantsKids",
      "smoking",
      "intent",
    ]);
  });
});

/** Each thing the walk waits for, in the order it is asked, and an answer that is none. */
const MISSING: [string, Partial<HeldAnswers>, WalkStep][] = [
  ["the name with a blank one", { name: "  " }, "name"],
  ["the name", { name: undefined }, "name"],
  ["the gender", { gender: undefined }, "gender"],
  ["the height", lacking("height"), "height"],
  ["the height with none of the profile's answers", { fields: undefined }, "height"],
  ["the home", { postalCode: undefined }, "home"],
  ["the education", lacking("education"), "education"],
  ["the languages", lacking("languages"), "languages"],
  ["the kids without whether one has them", lacking("hasKids"), "kids"],
  ["the kids without whether one wants them", lacking("wantsKids"), "kids"],
  ["the smoking", lacking("smoking"), "smoking"],
  ["whom one seeks", { seeks: undefined }, "seeks"],
  ["what one is here for", lacking("intent"), "intent"],
  ["the photos with one of two", { photos: [photo] }, "photos"],
  ["the photos", { photos: undefined }, "photos"],
  ["the questions with two of three", { prompts: words.slice(1) }, "prompts"],
  ["the questions", { prompts: undefined }, "prompts"],
];

describe("everything the walk waits for", () => {
  it("is answered with all of it held, and with what one is asked for nowhere left out", () => {
    expect(answeredAll(HELD)).toBe(true);
    expect(answeredAll(null)).toBe(false);
    expect(answeredAll({ at: NOW })).toBe(false);
  });

  it("is answered where one would rather not say about kids and smoking (#958)", () => {
    const fields = { ...FIELDS, hasKids: NOT_TOLD, smoking: NOT_TOLD };
    expect(answeredAll({ ...HELD, fields })).toBe(true);
  });

  it("is answered by a non-binary person who passed the gender in more detail", () => {
    expect(answeredAll({ ...HELD, gender: "non_binary" })).toBe(true);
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
      for (const stood of ["toBank", WALK_DONE, "bio", "no-such-screen", undefined]) {
        expect(startOf({ ...HELD, ...missing, step: stood })).toBe(step);
      }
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
    // Between two parts the walk has asked what stands before it.
    expect(startOf({ ...HELD, ...lacking("intent"), step: "toSeek" })).toBe("toSeek");
  });

  it("sends nobody back for the consent, which the terms ask again", () => {
    expect(startOf({ ...HELD, step: "photos" })).toBe("photos");
  });

  it("is, for a walk walked to its end, at the last question, where Back from the terms leads", () => {
    expect(startOf({ ...HELD, step: WALK_DONE })).toBe("prompts");
  });

  it.each<WalkStep>(["prompts", "toBank"])(
    "is at %s though no photo is held, where the walk was let past them (#922)",
    (step) => {
      expect(startOf({ ...HELD, photos: undefined, withoutPhotos: true, step })).toBe(step);
    },
  );

  // An app from before #958 had not asked these, or asked them as what may be
  // passed: everything else it held up to its screen.
  const { hasKids: _has, wantsKids: _wants, smoking: _smoking, ...older } = FIELDS;
  it.each<[string, WalkStep]>([
    ["name", "name"],
    ["gender", "gender"],
    ["identityLabel", "identityLabel"],
    ["height", "height"],
    ["home", "home"],
    ["education", "education"],
    ["languages", "languages"],
    // Past the languages, the kids come first of what it had not asked.
    ["seeks", "kids"],
    ["ages", "kids"],
    ["intent", "kids"],
    ["monogamy", "kids"],
    ["offer", "kids"],
    ["religion", "kids"],
    ["politics", "kids"],
    ["lifestyle", "kids"],
    ["kids", "kids"],
    ["work", "kids"],
    ["hobbies", "kids"],
    ["zodiac", "kids"],
    ["photos", "kids"],
    ["prompts", "kids"],
    ["voice", "kids"],
    ["bio", "kids"],
    ["terms", "kids"],
  ])("is, for a walk an app from before #958 left at %s, at %s", (stood, step) => {
    expect(startOf({ ...HELD, fields: older, step: stood })).toBe(step);
  });

  it.each(["ages", "monogamy", "offer", "religion", "work", "voice", "bio"])(
    "is at the last question for one left at %s with everything asked here answered",
    (stood) => {
      expect(startOf({ ...HELD, step: stood })).toBe("prompts");
    },
  );

  it("never passes an answer the walk waits for, whatever is held and wherever it stood", () => {
    // Every set of the answers, held or not, at every screen: no seed, all of them.
    const parts: Partial<HeldAnswers>[] = [
      { gender: undefined },
      lacking("height"),
      { postalCode: undefined },
      { seeks: undefined },
      { photos: undefined },
      { prompts: undefined },
    ];
    const steps: WalkStep[] = ["gender", "height", "home", "seeks", "photos", "prompts"];
    for (let set = 0; set < 2 ** parts.length; set += 1) {
      const gone = parts.filter((_, at) => set & (1 << at));
      const first = steps.find((_, at) => set & (1 << at));
      for (const stood of [...WHOLE, WALK_DONE, "offer"]) {
        const at = WHOLE.indexOf(startOf(Object.assign({ ...HELD, step: stood }, ...gone)));
        expect(at).toBeGreaterThanOrEqual(0);
        if (first) expect(at).toBeLessThanOrEqual(WHOLE.indexOf(first));
      }
    }
  });
});

describe("a walk walked to its end", () => {
  it("is known by the screen it holds to go on from, the terms, and by nothing else", () => {
    expect(walkDone({ ...HELD, step: WALK_DONE })).toBe(true);
    expect(WALK_DONE).toBe("terms");
    // Every answer held says nothing of it: the walk may stand on any screen.
    for (const step of [undefined, "photos", "prompts", "toBank", "no-such-screen"]) {
      expect(walkDone({ ...HELD, step })).toBe(false);
    }
    expect(walkDone(null)).toBe(false);
  });
});

describe("the counter over a screen", () => {
  type Counter = ReturnType<typeof counterOf>;
  const counted = (kind: "about" | "seek" | "words", steps: readonly WalkStep[]) =>
    steps.map((step, at): [WalkStep, Counter] => [
      step,
      { kind, step: at + 1, total: steps.length },
    ]);

  it.each<[WalkStep, Counter]>([
    ...counted("about", ABOUT),
    ["toSeek", null],
    ...counted("seek", SEEK),
    ["toPhotos", null],
    ...counted("words", WORDS),
    ["toBank", null],
  ])("of %s counts it among the screens of its part", (step, counter) => {
    expect(counterOf(step, "woman")).toEqual(counter);
    expect(counterOf(step, null)).toEqual(counter);
  });

  it.each(counted("about", withLabel(ABOUT)))(
    "of %s counts the gender in more detail where it is asked",
    (step, counter) => {
      expect(counterOf(step, "non_binary")).toEqual(counter);
    },
  );
});
