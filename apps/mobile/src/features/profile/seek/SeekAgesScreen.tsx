import type { AgeWindow } from "@kuutti/schema";
import { useState } from "react";
import { ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LoadFailedScreen, LoadingScreen } from "@/components/LoadFailed";
import { ScreenHeader } from "@/components/ScreenHeader";
import { useT } from "@/lib/locale";
import { ConfirmLeaveDialog } from "../ConfirmLeave";
import { useRefusedDraft, useSaveOnLeave } from "../useSaveOnLeave";
import { AgeWindowPicker } from "./AgeWindowPicker";
import { savedOrHeld, useSeeking } from "./useSeeking";

export const SEEK_AGES_PATH = "/profile/seek/ages" as const;

/**
 * The age window (#542): the bounds of onboarding, from the stored answer,
 * saved on leaving. One track with two knobs, or two steppers stacked for
 * whoever has the photo descriptions shown or a screen reader running
 * (`AgeWindowPicker`, #861).
 */
export function SeekAgesScreen() {
  const { t } = useT();
  const held = useRefusedDraft<AgeWindow>(SEEK_AGES_PATH);
  const seeking = useSeeking();
  const stored = seeking.status === "ready" ? seeking.seeking.ageWindow : null;
  const [draft, setDraft] = useState<AgeWindow | null>(held ?? null);
  const ages = draft ?? stored;
  const leaving = useSaveOnLeave<AgeWindow>({
    screen: SEEK_AGES_PATH,
    path: SEEK_AGES_PATH,
    held: held !== undefined,
    // With no stored answer to compare with (the read failed too), a draft is tried again.
    save: () =>
      !draft || (stored && draft.min === stored.min && draft.max === stored.max)
        ? null
        : savedOrHeld({ ageWindow: draft }, draft),
  });

  // A change brought back outlives a read that failed: see SeekWhomScreen.
  if (seeking.status === "error" && !draft) {
    return <LoadFailedScreen error={seeking.error} onRetry={() => void seeking.reload()} />;
  }
  if (!ages) {
    return <LoadingScreen />;
  }

  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScreenHeader title={t("onboarding.age.title")} backLabel={t("profile.seek.back")} />
      <ScrollView contentContainerClassName="flex-grow gap-6 p-[20px]" alwaysBounceVertical={false}>
        <AgeWindowPicker ages={ages} onChange={setDraft} />
      </ScrollView>
      <ConfirmLeaveDialog {...leaving} reason={t("load.failed.press")} />
    </SafeAreaView>
  );
}
