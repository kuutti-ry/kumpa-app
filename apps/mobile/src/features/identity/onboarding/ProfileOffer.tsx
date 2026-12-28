import { StepFoot, StepFrame } from "@/components/step-frame";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";

/**
 * The rest of the profile as an offer (#681, ADR-010 §22): after the bank and
 * what a card needs, once on this phone, the reason a fuller profile is worth
 * it in the maintainer's words, and the two ways on, the profile or home as
 * the profile is. It never comes back: no push, no badge, no prompt that
 * returns, since a reminder to finish a profile is engagement push (CLAUDE.md,
 * Product constraints); the profile's own screen carries the rest.
 */
export function ProfileOffer({ onFinish, onLater }: { onFinish: () => void; onLater: () => void }) {
  const { t } = useT();
  const tap = useHapticTap();
  const press = (then: () => void) => () => {
    tap();
    then();
  };
  return (
    <StepFrame
      title={t("onboarding.offer.title")}
      explain={t("onboarding.offer.body")}
      foot={
        <StepFoot
          onward={{ label: t("onboarding.offer.finish"), onPress: press(onFinish) }}
          others={[{ label: t("onboarding.offer.later"), onPress: press(onLater) }]}
        />
      }
    />
  );
}
