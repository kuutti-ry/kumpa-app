import {
  type CompletenessItem,
  PHOTOS_FOR_COMPLETENESS,
  PROFILE_FIELDS,
  PROMPTS_FOR_COMPLETENESS,
  PROMPTS_MAX,
  type ProfileFieldKey,
  type ProfileUpdate,
} from "@kuutti/schema";
import type { SectionItem } from "./sections";

/** How much of one part of the profile is answered (#239); done when every part counted is. */
export type Progress = { answered: number; total: number };

export const isDone = ({ answered, total }: Progress) => answered >= total;

/**
 * Whether a field's answer is one a part of the profile waits for: every
 * choice and number, "Prefer not to say" among them (#958): who would not say
 * has been asked. Not a setting (hide me from my field), which off is a
 * choice and not a gap, and not a free text (the job title, the name of a
 * school abroad), so a student or
 * a retired person is not left short forever. Nor the school and the guild
 * (#677), which not everybody has one of to name. The list's marks and the
 * later screens' walk both read it (#239).
 */
const NEVER_A_GAP: readonly ProfileFieldKey[] = ["university", "guild"];
export const countsAsAnswer = (field: ProfileFieldKey): boolean =>
  PROFILE_FIELDS[field].kind !== "flag" &&
  PROFILE_FIELDS[field].kind !== "text" &&
  !NEVER_A_GAP.includes(field);

/**
 * How many questions are answered, of the three a card needs, and past those of
 * the six it takes (#891). An empty one is none: a save leaves it out.
 */
export function promptsProgress(prompts: ProfileUpdate["prompts"]): Progress {
  const answered = prompts.filter((prompt) => prompt.answer.trim() !== "").length;
  return {
    answered,
    total: answered > PROMPTS_FOR_COMPLETENESS ? PROMPTS_MAX : PROMPTS_FOR_COMPLETENESS,
  };
}

/**
 * What one item of a section adds to its progress: an answer that counts
 * (countsAsAnswer), other nicotine among them (#239).
 */
function itemProgress(item: SectionItem, profile: ProfileUpdate): Progress {
  switch (item) {
    case "displayName":
      return { answered: profile.displayName.trim() === "" ? 0 : 1, total: 1 };
    case "bio":
      return { answered: profile.bio === null ? 0 : 1, total: 1 };
    case "prompts": {
      // Done with the three a card needs, however many more are answered.
      const { answered } = promptsProgress(profile.prompts);
      return {
        answered: Math.min(answered, PROMPTS_FOR_COMPLETENESS),
        total: PROMPTS_FOR_COMPLETENESS,
      };
    }
    default:
      if (!countsAsAnswer(item)) return { answered: 0, total: 0 };
      return { answered: profile.fields[item] === undefined ? 0 : 1, total: 1 };
  }
}

/**
 * A section's progress for its row on the profile list (#239): each field
 * answered counts one, the prompts each answered one of the three a card needs.
 * Most fields are optional (ADR-019), so this is no task list: the row says how
 * far the section is filled, and a check mark once it is.
 */
export function sectionProgress(items: readonly SectionItem[], profile: ProfileUpdate): Progress {
  return items.reduce<Progress>(
    (sum, item) => {
      const one = itemProgress(item, profile);
      return { answered: sum.answered + one.answered, total: sum.total + one.total };
    },
    { answered: 0, total: 0 },
  );
}

/**
 * What you seek's progress (#912): whom, the ages and what one is here for,
 * the three a card needs. The first two are no part of the profile's document,
 * whose answer says what is missing of them.
 */
export const seekProgress = (
  missing: readonly CompletenessItem[],
  fields: ProfileUpdate["fields"],
): Progress => ({
  answered: [
    !missing.includes("seeks"),
    !missing.includes("age_window"),
    fields.intent !== undefined,
  ].filter(Boolean).length,
  total: 3,
});

/** The photos' progress: approved photos of the ones a card needs, done once it has them. */
export const photoProgress = (approved: number): Progress => ({
  answered: Math.min(approved, PHOTOS_FOR_COMPLETENESS),
  total: PHOTOS_FOR_COMPLETENESS,
});
