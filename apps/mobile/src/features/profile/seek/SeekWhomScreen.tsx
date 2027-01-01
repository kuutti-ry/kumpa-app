import type { Gender } from "@kuutti/schema";
import { type ReactNode, useState } from "react";
import { ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LoadFailedScreen, LoadingScreen } from "@/components/LoadFailed";
import { Notice } from "@/components/Notice";
import { ScreenHeader } from "@/components/ScreenHeader";
import { useT } from "@/lib/locale";
import { Caption } from "../Caption";
import { ConfirmLeaveDialog } from "../ConfirmLeave";
import { useRefusedDraft, useSaveOnLeave } from "../useSaveOnLeave";
import { SeeksChips } from "./SeeksChips";
import { savedOrHeld, useSeeking } from "./useSeeking";

export const SEEK_WHOM_PATH = "/profile/seek/whom" as const;

/** A refused choice, held to bring its screen back, and why. */
type HeldSeeks = { seeks: Gender[]; code: string | undefined };

const sameSet = (a: readonly Gender[], b: readonly Gender[]) =>
  a.length === b.length && a.every((gender) => b.includes(gender));

/**
 * Whom one seeks (#542): the seeks step's rows from the stored answer, saved
 * on leaving, as often as one wishes (ADR-060 §9). One to three, so the only
 * row chosen stays chosen and says why. With no answer stored nothing is
 * chosen, and without the consent it counts only with, that is asked under the
 * rows, as onboarding asks it (#922): `askConsent` draws it for the wording in
 * force, the identity slice's. An answer left without it comes back and says so.
 */
export function SeekWhomScreen({ askConsent }: { askConsent: (inForce: string) => ReactNode }) {
  const { t } = useT();
  const held = useRefusedDraft<HeldSeeks>(SEEK_WHOM_PATH);
  const seeking = useSeeking();
  const stored = seeking.status === "ready" ? seeking.seeking.seeks : null;
  const open = seeking.status === "ready" ? seeking.seeking.open : null;
  const [draft, setDraft] = useState<Gender[] | null>(held?.seeks ?? null);
  // How many times the only row chosen was pressed: each is said, and a new choice ends them.
  const [refused, setRefused] = useState(0);
  const chosen = draft ?? stored ?? [];
  const leaving = useSaveOnLeave<HeldSeeks>({
    screen: SEEK_WHOM_PATH,
    path: SEEK_WHOM_PATH,
    held: held !== undefined,
    // With no stored answer to compare with (the read failed too), a draft is tried again.
    save: () =>
      !draft || (stored && sameSet(draft, stored))
        ? null
        : savedOrHeld({ seeks: draft }, (code) => ({ seeks: draft, code })),
  });

  // A change brought back outlives a read that failed: the network that lost
  // the save usually loses the read too, and it must not vanish behind this.
  if (seeking.status === "error" && !draft) {
    return <LoadFailedScreen error={seeking.error} onRetry={() => void seeking.reload()} />;
  }
  if (seeking.status === "loading" && !draft) {
    return <LoadingScreen />;
  }

  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScreenHeader title={t("onboarding.seeks.title")} backLabel={t("profile.seek.back")} />
      <ScrollView contentContainerClassName="flex-grow gap-6 p-[20px]" alwaysBounceVertical={false}>
        <Caption asked="seeks" />
        <SeeksChips
          chosen={chosen}
          onChange={(next) => {
            if (next.length === 0) {
              setRefused((times) => times + 1);
              return;
            }
            setRefused(0);
            setDraft(next);
          }}
        />
        {refused > 0 && <Notice words={t("profile.seek.whom.keepOne")} answer={refused} refused />}
        {open && !open.consented && askConsent(open.inForce)}
      </ScrollView>
      <ConfirmLeaveDialog
        {...leaving}
        reason={t(
          held?.code === "consent_required"
            ? "errors.special_category_locked"
            : "load.failed.press",
        )}
      />
    </SafeAreaView>
  );
}
