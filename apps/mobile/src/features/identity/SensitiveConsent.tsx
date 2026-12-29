import { realLocale } from "@kuutti/i18n";
import { View } from "react-native";
import { UpdateApp } from "@/components/UpdateApp";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";
import { LegalTextLink } from "./LegalTextLink";

/**
 * The consent for sensitive answers as a person gives it before the bank
 * (ADR-019 §4, GDPR art. 9): its summary, the full text as a link, and one
 * switch, which is the consent. On the screen that asks whom one seeks, and
 * again with the terms where the run no longer has it (#863, ADR-010 §23): a
 * walk this long leaves the app in between, and a consent is not kept on a
 * phone for whoever picks it up next. After the bank the same card records
 * it with the account; a wording newer than this build's cannot be agreed to
 * here, and the card says so in the switch's place, over the button that
 * updates the app (`outdated`, ADR-010 §9, §26).
 */
export function SensitiveConsent({
  checked,
  disabled,
  outdated = false,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  outdated?: boolean;
  onChange: (on: boolean) => void;
}) {
  const { t, locale } = useT();
  const tap = useHapticTap();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("legal.special_category.title")}</CardTitle>
      </CardHeader>
      <CardContent className="gap-2">
        <Text>{t("legal.special_category.summary")}</Text>
        {/* The English binds, and only the Finnish is a translation of it (#208, ADR-010 §9). */}
        {realLocale(locale) === "fi" && (
          <Text variant="muted">{t("onboarding.consents.binding")}</Text>
        )}
        <LegalTextLink kind="special_category" />
        {outdated ? (
          <>
            <Text accessibilityLiveRegion="polite">{t("onboarding.consents.outdatedApp")}</Text>
            <UpdateApp />
          </>
        ) : (
          <View className="flex-row items-center justify-between gap-3">
            <Text variant="small" className="flex-1">
              {t("onboarding.seeks.allow")}
            </Text>
            <Switch
              accessibilityLabel={t("onboarding.seeks.allow")}
              checked={checked}
              disabled={disabled}
              onCheckedChange={(on) => {
                tap();
                onChange(on);
              }}
            />
          </View>
        )}
      </CardContent>
    </Card>
  );
}
