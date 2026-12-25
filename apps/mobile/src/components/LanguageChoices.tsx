import { LOCALE_NAMES, RELEASED_LOCALES, realLocale } from "@kuutti/i18n";
import { View } from "react-native";
import { Choice } from "@/components/Choice";
import {
  LOCALE_FLAGS,
  type LocalePreference,
  OFFERED_LOCALES,
  useLocaleSettings,
  useT,
} from "@/lib/locale";

/** Offer the three app languages up front. Settings also has the phone default and preview options. */
export function LanguageChoices({ intro = false }: { intro?: boolean }) {
  const { t, locale } = useT();
  const { preference, setPreference } = useLocaleSettings();
  const selected = intro ? realLocale(locale) : preference;
  const languages: ReadonlyArray<{ value: LocalePreference; label: string; flag?: string }> = intro
    ? RELEASED_LOCALES.map((value) => ({ value, label: LOCALE_NAMES[value] }))
    : [
        { value: "system", label: t("settings.language.system") },
        ...OFFERED_LOCALES.map((value) => ({
          value,
          label: LOCALE_NAMES[value],
          flag: LOCALE_FLAGS[value],
        })),
      ];
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={t("settings.language.label")}
      className="flex-row flex-wrap gap-2"
    >
      {languages.map(({ value, label, flag }) => (
        <Choice
          key={value}
          compact={intro}
          label={label}
          flag={flag}
          chosen={selected === value}
          onPress={() => setPreference(value)}
        />
      ))}
    </View>
  );
}
