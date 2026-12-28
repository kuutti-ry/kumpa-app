import { PHOTOS_FOR_COMPLETENESS, PROMPT_KEYS, type ProfileUpdate } from "@kuutti/schema";
import {
  countsAsAnswer,
  isDone,
  type Progress,
  photoProgress,
  promptsProgress,
  sectionProgress,
} from "./progress";
import { findSection, PROFILE_SECTIONS, type SectionId } from "./sections";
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
const of = (id: SectionId, p: ProfileUpdate): Progress => {
  const section = findSection(id);
  if (!section) throw new Error(id);
  return sectionProgress(section, p);
};

describe("sectionProgress", () => {
  it("counts nothing answered on an empty profile, with each section's total", () => {
    expect(Object.fromEntries(PROFILE_SECTIONS.map(({ id }) => [id, of(id, profile())]))).toEqual({
      basics: { answered: 0, total: 4 },
      prompts: { answered: 0, total: 3 },
      intent: { answered: 0, total: 1 },
      relationship: { answered: 0, total: 3 },
      work: { answered: 0, total: 3 },
      lifestyle: { answered: 0, total: 6 },
      hobbies: { answered: 0, total: 1 },
      beliefs: { answered: 0, total: 3 },
    });
  });

  it("counts the name only when it holds more than blanks, and the few words about oneself", () => {
    expect(of("basics", profile({ displayName: "   " }))).toEqual({ answered: 0, total: 4 });
    expect(of("basics", profile({ displayName: "Aino" }))).toEqual({ answered: 1, total: 4 });
    expect(of("basics", profile({ bio: "Hello" }))).toEqual({ answered: 1, total: 4 });
    expect(
      of(
        "basics",
        profile({ displayName: "Aino", bio: "Hi", fields: { height: 170, languages: ["fi"] } }),
      ),
    ).toEqual({ answered: 4, total: 4 });
  });

  it("leaves the identity label out: shown only once given, it is no gap", () => {
    expect(
      of("basics", profile({ displayName: "Aino", fields: { identityLabel: "agender" } })),
    ).toEqual({ answered: 1, total: 4 });
  });

  it("leaves a setting and a free text out: hiding from one's field and the job title", () => {
    expect(
      of(
        "work",
        profile({ fields: { hideFromField: true, occupationTitle: "Nurse", education: "kandi" } }),
      ),
    ).toEqual({ answered: 1, total: 3 });
    expect(
      of(
        "work",
        profile({ fields: { education: "kandi", field: ["health"], status: ["student"] } }),
      ),
    ).toEqual({ answered: 3, total: 3 });
  });

  it("leaves the school and the guild out: no gap for anybody who studied elsewhere, or nowhere (#677)", () => {
    expect(
      of("work", profile({ fields: { university: ["aalto"], guild: ["aalto_fyysikkokilta"] } })),
    ).toEqual({ answered: 0, total: 3 });
    expect(
      of(
        "work",
        profile({
          fields: {
            education: "maisteri",
            field: ["tech"],
            status: ["student"],
            university: ["aalto"],
          },
        }),
      ),
    ).toEqual({ answered: 3, total: 3 });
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
    expect(of("lifestyle", profile({ fields: { smoking: "vaping", nicotine: ["none"] } }))).toEqual(
      { answered: 2, total: 6 },
    );
  });

  it("counts 'none of them' and a stance as answers like any other", () => {
    expect(
      of("beliefs", profile({ fields: { politics: ["none_of_them"], religion: "atheist" } })),
    ).toEqual({ answered: 2, total: 3 });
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
