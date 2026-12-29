import { useEffect, useRef } from "react";
import { BackHandler, Platform } from "react-native";
import { StepFrame } from "@/components/step-frame";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";
import { DeleteAccount, ExportData } from "../AccountActions";
import { useSession } from "../session";

/**
 * For somebody who does not want to agree (#911, ADR-010 §26): logging out, a
 * copy of their data and deleting the account, each as Settings has it, which
 * stands behind the step they were asked on. Back leads to that step.
 */
export function OtherOptions({ onBack }: { onBack: () => void }) {
  const { t } = useT();
  const tap = useHapticTap();
  const session = useSession();
  // Android's back key leads to the step too, and does not close the app; no other platform has
  // the key, and the web warns at a listener.
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const pressed = BackHandler.addEventListener("hardwareBackPress", () => {
      back.current();
      return true;
    });
    return () => pressed.remove();
  }, []);
  return (
    <StepFrame
      back={{ label: t("signIn.stage.back"), onPress: onBack }}
      title={t("onboarding.otherOptions")}
    >
      <Button
        variant="outline"
        accessibilityLabel={t("settings.logout")}
        onPress={() => {
          tap();
          void session.signOut();
        }}
      >
        <Text>{t("settings.logout")}</Text>
      </Button>
      <ExportData />
      <DeleteAccount />
    </StepFrame>
  );
}
