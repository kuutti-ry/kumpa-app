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

/** Whether a card can ever show each line of the consent's list, in its order: whom one seeks, the parties, the religion. */
const CAN_BE_SHOWN: readonly boolean[] = [false, true, true];

/**
 * The consent's wording as Gaiane draws it (#960, the maintainer,
 * 31/12/2026): its paragraphs, and its list in a tinted box, each answer's name
 * in bold over what the profile shows of it, with an open or a crossed eye.
 * The wording is one text, the website's own, whose lines say which is which
 * (`legal.special_category.summary`); the eye is decoration, as on `CardNote`.
 */
function Wording({ text }: { text: string }) {
  return text.split("\n\n").map((part) =>
    part.startsWith("- ") ? (
      <View
        key={part}
        className="gap-[14px] rounded-[12px] border border-solid border-border bg-muted p-[16px]"
      >
        {part.split("\n").map((line, at) => {
          const words = line.slice(2);
          const colon = words.indexOf(": ");
          return (
            <View key={line} accessible accessibilityLabel={words} className="gap-[2px]">
              <Text className="font-bold">{words.slice(0, colon)}</Text>
              <View className="flex-row items-start gap-2">
                <Icon
                  as={CAN_BE_SHOWN[at] ? Eye : EyeOff}
                  size={16}
                  className="mt-1 text-muted-foreground"
                />
                <Text variant="muted" className="shrink">
                  {words.slice(colon + 2)}
                </Text>
              </View>
            </View>
          );
        })}
      </View>
    ) : (
      <Text key={part}>{part}</Text>
    ),
  );
}

/**
 * The consent for sensitive answers as a person gives it before the bank
 * (ADR-019 §4, GDPR art. 9): its wording, the full text as a link, and one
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
      <CardContent className="gap-[12px]">
        <Wording text={t("legal.special_category.summary")} />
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
