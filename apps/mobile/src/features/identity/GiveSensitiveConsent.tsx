import { useState } from "react";
import { View } from "react-native";
import { Notice } from "@/components/Notice";
import { useT } from "@/lib/locale";
import { bundledVersion, consentLocale, giveConsent } from "./onboarding/client";
import { SensitiveConsent } from "./SensitiveConsent";

/**
 * The consent for sensitive answers where somebody signed in still owes it
 * (#922): on the profile's screen that asks whom one seeks. It is recorded as
 * soon as the switch is on, as in onboarding, and Settings takes it back.
 * `inForce` is the wording the API has; an app with an older one offers its
 * update instead.
 */
export function GiveSensitiveConsent({ inForce }: { inForce: string }) {
  const { t, locale } = useT();
  const [given, setGiven] = useState(false);
  const [failed, setFailed] = useState(0);
  const version = bundledVersion("special_category");
  const give = async () => {
    setGiven(true);
    try {
      await giveConsent("special_category", version, consentLocale(locale));
      setFailed(0);
    } catch {
      setGiven(false);
      setFailed((times) => times + 1);
    }
  };
  return (
    <View className="gap-3">
      <SensitiveConsent
        checked={given}
        disabled={given}
        outdated={version !== inForce}
        onChange={(on) => {
          if (on) void give();
        }}
      />
      {failed > 0 && <Notice words={t("load.failed.press")} answer={failed} refused />}
    </View>
  );
}
