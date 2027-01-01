import { LOCALE_NAMES, LOCALES, realLocale } from "@kuutti/i18n";
import { View } from "react-native";
import { Choice } from "@/components/Choice";
import {
  LOCALE_FLAGS,
  type LocalePreference,
  OFFERED_LOCALES,
  useLocaleSettings,
  useT,
} from "@/lib/locale";

/** The first screen's: the real languages, Stadi being Settings' alone (the maintainer, 01/01/2027). */
const REAL_LOCALES = LOCALES.filter((locale) => realLocale(locale) === locale);

/** The languages to choose from. Settings also has Stadi, the phone's own, and en-XA in dev builds. */
export function LanguageChoices({ intro = false }: { intro?: boolean }) {
  const { t, locale } = useT();
  const { preference, setPreference } = useLocaleSettings();
  // A made-up language chosen in Settings has no row on the first screen: the
  // one it is made from is ticked there, Finnish for Stadi.
  const selected = intro ? realLocale(locale) : preference;
  const languages: ReadonlyArray<{ value: LocalePreference; label: string; flag?: string }> = intro
    ? REAL_LOCALES.map((value) => ({ value, label: LOCALE_NAMES[value] }))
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
