import { realLocale } from "@kuutti/i18n";
import Eye from "lucide-react-native/icons/eye";
import EyeOff from "lucide-react-native/icons/eye-off";
import { View } from "react-native";
import { UpdateApp } from "@/components/UpdateApp";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";
import { LegalTextLink } from "./LegalTextLink";

/** The three answers, each with what the profile shows of it: one it never shows has the crossed eye. */
const ANSWERS = [
  {
    name: "onboarding.sensitive.seeks",
    shown: "onboarding.sensitive.seeksShown",
    icon: EyeOff,
  },
  {
    name: "profile.field.politics",
    shown: "onboarding.sensitive.politicsShown",
    icon: Eye,
  },
  {
    name: "profile.field.religion",
    shown: "onboarding.sensitive.religionShown",
    icon: Eye,
  },
] as const;

/**
 * What the consent is, in short, as Gaiane draws it (#960, the maintainer,
 * 31/12/2026): the three answers in a tinted box, each name in bold over what
 * the profile shows of it, with an eye that is decoration, as on `CardNote`.
 */
function Explained() {
  const { t } = useT();
  return (
    <>
      <Text>{t("onboarding.sensitive.why")}</Text>
      <View className="gap-[14px] rounded-[12px] border border-solid border-border bg-muted p-[16px]">
        {ANSWERS.map(({ name, shown, icon }) => (
          <View
            key={name}
            accessible
            accessibilityLabel={`${t(name)}: ${t(shown)}`}
            className="gap-[2px]"
          >
            <Text className="font-bold">{t(name)}</Text>
            <View className="flex-row items-start gap-2">
              <Icon as={icon} size={16} className="mt-1 text-muted-foreground" />
              <Text variant="muted" className="shrink">
                {t(shown)}
              </Text>
            </View>
          </View>
        ))}
      </View>
      <Text>{t("onboarding.sensitive.use")}</Text>
      <Text>{t("onboarding.sensitive.withdraw")}</Text>
    </>
  );
}

/**
 * The consent for sensitive answers as a person gives it before the bank
 * (ADR-019 §4, GDPR art. 9): what it is in short, the full text as a link,
 * which has the version and is what is consented to, and one switch, which is
 * the consent. The explanation alone was shortened (the maintainer,
 * 01/01/2027). It is asked in one place, with the terms and the privacy notice
 * (`AgreeScreen`; ADR-010 §23). After the bank, for somebody who has given
 * none, the same card stands on the screen that asks whom one seeks and
 * records it with the account; a wording newer than this build's cannot be
 * agreed to here, and the card says so in the switch's place, over the button
 * that updates the app (`outdated`, ADR-010 §9, §26).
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
        <CardTitle>{t("settings.sensitive.title")}</CardTitle>
      </CardHeader>
      <CardContent className="gap-[12px]">
        <Explained />
        {/* The English binds (#208, ADR-010 §9). */}
        {realLocale(locale) !== "en" && (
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
