import type { PlainMessageKey } from "@kuutti/i18n";
import { useT } from "@kuutti/i18n/react";
import { ModeratorVoiceReason } from "@kuutti/schema";

const LABELS: Record<ModeratorVoiceReason, PlainMessageKey> = {
  contact_details: "admin.voices.reason.contact_details",
  hateful: "admin.voices.reason.hateful",
  sexual: "admin.voices.reason.sexual",
  threatening: "admin.voices.reason.threatening",
  someone_else: "admin.voices.reason.someone_else",
  nothing_heard: "admin.voices.reason.nothing_heard",
  other: "admin.voices.reason.other",
};

/** The reasons a person refuses a voice answer for (ADR-086 §4), none chosen first, as a photo's are. */
export function VoiceReasonOptions() {
  const { t } = useT();
  return (
    <>
      <option value="" disabled>
        {t("admin.queue.reason.choose")}
      </option>
      {ModeratorVoiceReason.options.map((reason) => (
        <option key={reason} value={reason}>
          {t(LABELS[reason])}
        </option>
      ))}
    </>
  );
}
