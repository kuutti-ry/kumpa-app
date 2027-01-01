import type { CompletenessItem, Gender, HomeSummary, ProfileFields } from "@kuutti/schema";
import { fetchOwnGender, fetchProfile } from "./client";

/**
 * What a card waits for that the profile's completeness leaves out, since
 * until #922 nobody came to the profile without it: the queue's builder and
 * onboarding ask for it all the same.
 */
export type Lack = CompletenessItem | "gender" | "home" | "intent";

/** Onboarding's order, which the profile's rows have too. */
const ORDER: readonly Lack[] = [
  "display_name",
  "gender",
  "height",
  "home",
  "education",
  "languages",
  "seeks",
  "intent",
  "age_window",
  "photos",
  "prompts",
];

/** Everything the card still waits for; a gender that is not known, undefined, is not said to be missing. */
export function lacksOf({
  missing,
  fields,
  home,
  gender,
}: {
  missing: readonly CompletenessItem[];
  fields: ProfileFields;
  home: HomeSummary | null;
  gender: Gender | null | undefined;
}): Lack[] {
  const lacks = new Set<Lack>(missing);
  if (gender === null) lacks.add("gender");
  if (home === null) lacks.add("home");
  if (fields.intent === undefined) lacks.add("intent");
  return ORDER.filter((item) => lacks.has(item));
}

/** The same, read for a screen that has none of it. */
export async function readLacks(): Promise<Lack[]> {
  const [{ profile, completeness, home }, gender] = await Promise.all([
    fetchProfile(),
    fetchOwnGender().then(
      (own) => own.gender,
      () => undefined,
    ),
  ]);
  return lacksOf({ missing: completeness.missing, fields: profile?.fields ?? {}, home, gender });
}
