import { DEFAULT_LOCALE, LOCALE_NAMES, LOCALES, PSEUDO_LOCALE } from "@kuutti/i18n";
import { View } from "react-native";
import { Choice } from "@/components/Choice";
import {
  LOCALE_FLAGS,
  type LocalePreference,
  OFFERED_LOCALES,
  useLocaleSettings,
  useT,
} from "@/lib/locale";

/** Every language up front, Stadi too (#960). Settings also has the phone default, and en-XA in dev builds. */
export function LanguageChoices({ intro = false }: { intro?: boolean }) {
  const { t, locale } = useT();
  const { preference, setPreference } = useLocaleSettings();
  // The first screen has no row for en-XA, which is English made longer.
  const spoken = locale === PSEUDO_LOCALE ? DEFAULT_LOCALE : locale;
  const selected = intro ? spoken : preference;
  const languages: ReadonlyArray<{ value: LocalePreference; label: string; flag?: string }> = intro
    ? LOCALES.map((value) => ({ value, label: LOCALE_NAMES[value] }))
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
