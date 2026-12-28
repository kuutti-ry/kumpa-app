import type { PlainMessageKey } from "@kuutti/i18n";
import {
  groupInvitationCode,
  INVITATION_CODE_INPUT_MAX,
  INVITATION_CODE_PATTERN,
  normaliseInvitationCode,
} from "@kuutti/schema";
import { type ReactNode, useEffect, useState } from "react";
import { View } from "react-native";
import { sayOnIos } from "@/components/Notice";
import type { Way } from "@/components/step-frame";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { codeOf } from "@/lib/api";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";
import { redeemInvitation } from "./client";
import { dropHeldInvitationCode, heldInvitationCode } from "./held-code";

/** The refusals that say a code is no use to this person, now or later: a held one is not offered again. */
const NO_USE = new Set<string | undefined>(["invitation_unknown", "invitation_not_for_you"]);

/** The redeem's refusals in the API's own words (ADR-044 §6); any other failure says it could not be checked. */
const REFUSALS = new Map<string | undefined, PlainMessageKey>([
  ["invitation_unknown", "errors.invitation_unknown"],
  ["invitation_not_for_you", "errors.invitation_not_for_you"],
  ["invitation_tries_exceeded", "errors.enough_today"],
]);

/**
 * A code from a friend (#107, ADR-044 §6): its field, and the way on that
 * redeems it, disabled until what is typed reads as a code the way the API reads
 * it (case, spaces and hyphens away, O as zero, I and L as one), so a slip costs
 * none of the day's tries. A refusal is said in words in a live region and, on iOS,
 * aloud; one code that does not work reads like any other. A code that works
 * is said the same way, and the caller takes the form away.
 *
 * A code that came by a friend's link, or with the install on Android, is
 * already in the field (#184, held-code.ts), in its two groups, unless the
 * person typed first. It is theirs to send, change or leave: nothing is
 * redeemed without the press.
 */
export function useRedeemInvitation(onRedeemed: () => void): { field: ReactNode; onward: Way } {
  const { t } = useT();
  const tap = useHapticTap();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<PlainMessageKey | null>(null);
  // Which answer the refusal is: each a fresh live region, so the same words are said again.
  const [answers, setAnswers] = useState(0);
  const readable = INVITATION_CODE_PATTERN.test(normaliseInvitationCode(typed));

  useEffect(() => {
    void heldInvitationCode().then((code) => {
      if (code !== null) setTyped((now) => (now === "" ? groupInvitationCode(code) : now));
    });
  }, []);

  const send = async () => {
    tap();
    setBusy(true);
    setRefusal(null);
    try {
      await redeemInvitation(typed);
    } catch (error) {
      const code = codeOf(error);
      if (NO_USE.has(code)) void dropHeldInvitationCode(typed);
      const words = REFUSALS.get(code) ?? "load.failed.press";
      setRefusal(words);
      setAnswers((n) => n + 1);
      setBusy(false);
      sayOnIos(t(words));
      return;
    }
    void dropHeldInvitationCode();
    sayOnIos(t("invite.redeem.done"));
    onRedeemed();
  };

  return {
    field: (
      <View className="gap-[8px]">
        <Text variant="muted">{t("invite.redeem.label")}</Text>
        <Input
          accessibilityLabel={t("invite.redeem.label")}
          placeholder={t("invite.step.placeholder")}
          value={typed}
          maxLength={INVITATION_CODE_INPUT_MAX}
          autoCapitalize="characters"
          autoCorrect={false}
          autoComplete="off"
          spellCheck={false}
          onChangeText={(text) => {
            setRefusal(null);
            setTyped(text);
          }}
        />
        {refusal !== null && (
          <Text key={answers} accessibilityLiveRegion="assertive">
            {t(refusal)}
          </Text>
        )}
      </View>
    ),
    onward: {
      label: t("invite.redeem.button"),
      disabled: busy || !readable,
      onPress: () => void send(),
    },
  };
}

/** The code's field with its button under it, where the page is not onboarding's own. */
export function RedeemInvitation({ onRedeemed }: { onRedeemed: () => void }) {
  const { field, onward } = useRedeemInvitation(onRedeemed);
  return (
    <View className="gap-[12px]">
      {field}
      <Button disabled={onward.disabled} onPress={onward.onPress}>
        {onward.label}
      </Button>
    </View>
  );
}
