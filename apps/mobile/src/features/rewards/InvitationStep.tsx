import type { InvitationReward } from "@kuutti/schema";
import { useState } from "react";
import { StepFoot, StepFrame } from "@/components/step-frame";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";
import { useRedeemInvitation } from "./RedeemInvitation";
import { rewardParams } from "./words";

/**
 * Onboarding's optional step right after the welcome (#107, ADR-044 Context
 * 5), for somebody the API says may still type a code: what it earns them
 * (#503), the field and Skip; after a code that worked, that it is in, and
 * Continue. Either way the step is done for this walk, and nothing in it ever
 * holds onboarding up.
 */
export function InvitationStep({
  reward,
  onDone,
}: {
  reward: InvitationReward;
  onDone: () => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  const [redeemed, setRedeemed] = useState(false);
  const leave = () => {
    tap();
    onDone();
  };
  const { field, onward } = useRedeemInvitation(() => setRedeemed(true));
  return (
    <StepFrame
      title={t("invite.step.title")}
      explain={reward.friendFish > 0 ? t("invite.redeem.earns", rewardParams(reward)) : undefined}
      foot={
        redeemed ? (
          <StepFoot wide onward={{ label: t("onboarding.continue"), onPress: leave }} />
        ) : (
          <StepFoot onward={onward} others={[{ label: t("invite.step.skip"), onPress: leave }]} />
        )
      }
    >
      {redeemed ? <Text accessibilityLiveRegion="polite">{t("invite.redeem.done")}</Text> : field}
    </StepFrame>
  );
}
