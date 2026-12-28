import {
  type Completeness,
  CompletenessItem,
  fieldAnswered,
  PHOTOS_FOR_COMPLETENESS,
  PROMPTS_FOR_COMPLETENESS,
  type ProfileFields,
} from "@kuutti/schema";

/**
 * What a profile needs before the queue's builder may show it (#47): a name,
 * the height, the education and at least one language, at least two approved
 * photos in sight (an automatic approval requires a face, ADR-006; two since
 * #56, where a third became a tip), three answered prompts, and the two things
 * onboarding sets (#46), seeks and the age window. The answers and the prompts
 * are asked for since 28/12/2026 (the maintainer, after the designers), where
 * #681 had shown a card without words; the bio still is not. Pure: the callers
 * gather the snapshot; the tips of #56 and the queue's builder read the same
 * answer.
 */
export type CompletenessSnapshot = {
  displayName: string | null;
  /** The answers as the registry knows them now: one whose option left the lists reads as none. */
  fields: ProfileFields;
  answeredPrompts: number;
  /** Approved and not hidden: what others see. */
  approvedPhotos: number;
  /** From #46's preferences; null until it lands, so nothing is complete before then. */
  seeks: unknown | null;
  ageWindow: unknown | null;
};

export function completeness(snapshot: CompletenessSnapshot): Completeness {
  const there: Record<CompletenessItem, boolean> = {
    display_name: Boolean(snapshot.displayName),
    height: fieldAnswered(snapshot.fields, "height"),
    education: fieldAnswered(snapshot.fields, "education"),
    languages: fieldAnswered(snapshot.fields, "languages"),
    seeks: snapshot.seeks !== null,
    age_window: snapshot.ageWindow !== null,
    photos: snapshot.approvedPhotos >= PHOTOS_FOR_COMPLETENESS,
    prompts: snapshot.answeredPrompts >= PROMPTS_FOR_COMPLETENESS,
  };
  const missing = CompletenessItem.options.filter((item) => !there[item]);
  return { complete: missing.length === 0, missing };
}
