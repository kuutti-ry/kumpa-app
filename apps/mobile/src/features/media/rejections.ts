import type { PlainMessageKey } from "@kuutti/i18n";
import type { PhotoRejectionReason } from "@kuutti/schema";

/** A refused photo says why, in words from a list (#49): a moderator's choice, the check's (#206), before the bank too (ADR-090), or the night's (#376); never a label name. */
export const REJECTED_TEXT: Record<PhotoRejectionReason, PlainMessageKey> = {
  nudity: "photos.rejected.nudity",
  no_person: "photos.rejected.no_person",
  several_people: "photos.rejected.several_people",
  minor: "photos.rejected.minor",
  violence: "photos.rejected.violence",
  contact_details: "photos.rejected.contact_details",
  other: "photos.rejected.other",
  not_reviewed: "photos.rejected.not_reviewed",
};
