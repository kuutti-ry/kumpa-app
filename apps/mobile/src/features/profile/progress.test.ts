import { PHOTOS_FOR_COMPLETENESS, PROMPT_KEYS, type ProfileUpdate } from "@kuutti/schema";
import {
  countsAsAnswer,
  isDone,
  type Progress,
  photoProgress,
  promptsProgress,
  sectionProgress,
  seekProgress,
} from "./progress";
import { SECTION_IDS, type SectionId, sectionItems } from "./sections";
import { EMPTY_PROFILE } from "./useProfile";

// How far each part of the profile is filled, for the marks of the list (#239).

const profile = (patch: Partial<ProfileUpdate> = {}): ProfileUpdate => ({
  ...EMPTY_PROFILE,
  ...patch,
});
/** Questions picked, answered or with blanks alone, each another one. */
const questions = {
  filled: (count: number) => PROMPT_KEYS.slice(0, count).map((key) => ({ key, answer: "x" })),
  blank: (count: number) => PROMPT_KEYS.slice(-count).map((key) => ({ key, answer: " \n" })),
};
const of = (id: SectionId, p: ProfileUpdate): Progress => sectionProgress(sectionItems(id), p);

describe("sectionProgress", () => {
  it("counts nothing answered on an empty profile, with each section's total", () => {
    expect(Object.fromEntries(SECTION_IDS.map((id) => [id, of(id, profile())]))).toEqual({
      name: { answered: 0, total: 1 },
      height: { answered: 0, total: 1 },
      education: { answered: 0, total: 1 },
      languages: { answered: 0, total: 1 },
      intent: { answered: 0, total: 1 },
      monogamy: { answered: 0, total: 1 },
      religion: { answered: 0, total: 1 },
      politics: { answered: 0, total: 1 },
      kids: { answered: 0, total: 2 },
      smoking: { answered: 0, total: 2 },
      drinking: { answered: 0, total: 2 },
      exercise: { answered: 0, total: 1 },
      pets: { answered: 0, total: 1 },
      work: { answered: 0, total: 2 },
      hobbies: { answered: 0, total: 1 },
      zodiac: { answered: 0, total: 1 },
      prompts: { answered: 0, total: 3 },
      bio: { answered: 0, total: 1 },
    });
  });

  it("counts the name only when it holds more than blanks, and the few words about oneself", () => {
    expect(of("name", profile({ displayName: "   " }))).toEqual({ answered: 0, total: 1 });
    expect(of("name", profile({ displayName: "Aino" }))).toEqual({ answered: 1, total: 1 });
    expect(of("bio", profile({ bio: "Hello" }))).toEqual({ answered: 1, total: 1 });
  });

  it("leaves a setting and a free text out: hiding from one's field and the job title", () => {
    expect(
      of("work", profile({ fields: { hideFromField: true, occupationTitle: "Nurse" } })),
    ).toEqual({ answered: 0, total: 2 });
    expect(of("work", profile({ fields: { field: ["health"], status: ["student"] } }))).toEqual({
      answered: 2,
      total: 2,
    });
  });

  it("leaves the school and the guild out: no gap for anybody who studied elsewhere, or nowhere (#677)", () => {
    expect(
      of(
        "education",
        profile({ fields: { university: ["aalto"], guild: ["aalto_fyysikkokilta"] } }),
      ),
    ).toEqual({ answered: 0, total: 1 });
    expect(of("education", profile({ fields: { education: "maisteri" } }))).toEqual({
      answered: 1,
      total: 1,
    });
  });

  it("is done with the three questions a card needs, however many more are answered", () => {
    const { filled, blank } = questions;
    expect(of("prompts", profile({ prompts: [...filled(1), ...blank(1)] }))).toEqual({
      answered: 1,
      total: 3,
    });
    for (const more of [3, 4, 6]) {
      expect(of("prompts", profile({ prompts: filled(more) }))).toEqual({ answered: 3, total: 3 });
    }
  });

  it("counts other nicotine, smoking's companion on the later screens, like any choice (#239)", () => {
    expect(of("smoking", profile({ fields: { smoking: "never" } }))).toEqual({
      answered: 1,
      total: 2,
    });
    expect(of("smoking", profile({ fields: { smoking: "never", nicotine: ["vaping"] } }))).toEqual({
      answered: 2,
      total: 2,
    });
  });

  it("counts a question somebody would not answer: it has been asked (#958)", () => {
    const refused = profile({
      fields: { smoking: "prefer_not_to_say", hasKids: "prefer_not_to_say" },
    });
    expect(of("smoking", refused)).toEqual({ answered: 1, total: 2 });
    expect(of("kids", refused)).toEqual({ answered: 1, total: 2 });
  });

  it("leaves the typed hobby out, which the hobbies' own answer holds (#958)", () => {
    expect(
      of("hobbies", profile({ fields: { hobbies: ["other"], hobbyOther: "Curling" } })),
    ).toEqual({ answered: 1, total: 1 });
  });

  it("counts 'none of them' and a stance as answers like any other", () => {
    expect(of("politics", profile({ fields: { politics: ["none_of_them"] } })).answered).toBe(1);
    expect(of("religion", profile({ fields: { religion: "atheist" } })).answered).toBe(1);
  });
});

describe("countsAsAnswer", () => {
  it.each([
    ["education", true],
    ["nicotine", true],
    ["hobbies", true],
    ["height", true],
    ["hideFromField", false],
    ["occupationTitle", false],
    ["hobbyOther", false],
    ["university", false],
    ["guild", false],
  ] as const)("says whether %s is a gap when unanswered: %s", (field, counts) => {
    expect(countsAsAnswer(field)).toBe(counts);
  });
});

describe("promptsProgress", () => {
  const { filled, blank } = questions;
  it.each([
    ["none", [], 0, 3],
    ["questions picked and not answered", blank(2), 0, 3],
    ["two, one of them blanks alone", [...filled(1), ...blank(1)], 1, 3],
    ["the three a card needs", filled(3), 3, 3],
    ["three, and a fourth picked", [...filled(3), ...blank(1)], 3, 3],
    ["one more than a card needs", filled(4), 4, 6],
    ["as many as it takes", filled(6), 6, 6],
  ])(
    "counts the answers of the three needed, and past them of six: %s",
    (_what, prompts, answered, total) => {
      expect(promptsProgress(prompts)).toEqual({ answered, total });
    },
  );
});

describe("seekProgress", () => {
  it.each([
    ["nothing", ["seeks", "age_window"], {}, 0],
    ["whom alone", ["age_window"], {}, 1],
    ["the ages alone", ["seeks"], {}, 1],
    ["what one is here for alone", ["seeks", "age_window"], { intent: "casual" }, 1],
    ["all three, whatever else is missing", ["photos"], { intent: "casual" }, 3],
  ] as const)(
    "counts whom, the ages and what one is here for: %s",
    (_what, missing, fields, answered) => {
      expect(seekProgress(missing, fields)).toEqual({ answered, total: 3 });
    },
  );
});

describe("photoProgress", () => {
  it("counts approved photos up to what a card needs, and is done there", () => {
    expect(photoProgress(0)).toEqual({ answered: 0, total: PHOTOS_FOR_COMPLETENESS });
    expect(photoProgress(1)).toEqual({ answered: 1, total: PHOTOS_FOR_COMPLETENESS });
    expect(isDone(photoProgress(PHOTOS_FOR_COMPLETENESS - 1))).toBe(false);
    expect(isDone(photoProgress(PHOTOS_FOR_COMPLETENESS))).toBe(true);
    expect(photoProgress(6)).toEqual({
      answered: PHOTOS_FOR_COMPLETENESS,
      total: PHOTOS_FOR_COMPLETENESS,
    });
  });
});

describe("isDone", () => {
  it("is done when everything counted is answered", () => {
    expect(isDone({ answered: 0, total: 1 })).toBe(false);
    expect(isDone({ answered: 1, total: 1 })).toBe(true);
    expect(isDone({ answered: 0, total: 0 })).toBe(true);
  });
});
