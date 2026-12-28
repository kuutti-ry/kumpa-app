import { useMemo } from "react";
import { Modal, Platform, SectionList, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ChoiceMark } from "@/components/ChoiceMark";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { useReducedMotion } from "@/theme/useReducedMotion";
import { type Country, countries, NEAR_REGIONS, type Region } from "./phone";

/**
 * The list of countries a number's code is chosen from (#511): Finland and
 * its neighbours first, then every country in the app's language and order,
 * each with its flag (silent), its name and its code, the chosen one ticked
 * and heard as selected. No list has a search (the maintainer, 28/12/2026).
 * React Native's own Modal, not the app's dialog: it is a window of its own
 * on Android, so TalkBack does not wander into the list behind it, the
 * number's field stays where it was, and two hundred countries have the whole
 * screen. Android's back key closes it; it slides in, or not under reduce
 * motion.
 */
export function CountryPicker({
  open,
  region,
  onChoose,
  onClose,
}: {
  open: boolean;
  region: Region;
  onChoose: (region: Region) => void;
  onClose: () => void;
}) {
  const { t, locale } = useT();
  const reduced = useReducedMotion();
  const all = useMemo(() => countries(locale), [locale]);
  const near = useMemo(
    () => NEAR_REGIONS.flatMap((code) => all.filter((country) => country.region === code)),
    [all],
  );
  const sections = [
    { key: "near", title: t("settings.country.near"), data: near },
    { key: "all", title: t("settings.country.all"), data: all },
  ];

  return (
    <Modal
      visible={open}
      animationType={reduced ? "none" : "slide"}
      presentationStyle={Platform.OS === "ios" ? "pageSheet" : undefined}
      onRequestClose={onClose}
    >
      <SafeAreaView className="flex-1 bg-background">
        <View className="flex-row items-center justify-between gap-2 px-[20px] py-2">
          <Text variant="h4" className="flex-1">
            {t("settings.contacts.country")}
          </Text>
          <Button variant="ghost" onPress={onClose}>
            {t("settings.country.close")}
          </Button>
        </View>
        <SectionList
          sections={sections}
          keyExtractor={(country, index) => `${country.region}-${index}`}
          alwaysBounceVertical={false}
          renderSectionHeader={({ section }) => (
            <Text variant="title" className="bg-background px-[20px] pb-1 pt-4">
              {section.title}
            </Text>
          )}
          renderItem={({ item }) => (
            <CountryRow
              country={item}
              chosen={item.region === region}
              onPress={() => onChoose(item.region)}
            />
          )}
        />
      </SafeAreaView>
    </Modal>
  );
}

function CountryRow({
  country,
  chosen,
  onPress,
}: {
  country: Country;
  chosen: boolean;
  onPress: () => void;
}) {
  const { t } = useT();
  return (
    <Button
      variant="ghost"
      accessibilityRole="radio"
      accessibilityState={{ checked: chosen }}
      // react-native-web reads the ARIA prop, not accessibilityState.
      aria-checked={chosen}
      accessibilityLabel={t("settings.contacts.countryValue", {
        country: country.name,
        code: country.code,
      })}
      className="justify-start gap-3 rounded-none px-[20px]"
      onPress={onPress}
    >
      <ChoiceMark several={false} chosen={chosen} />
      <Text accessibilityElementsHidden importantForAccessibility="no">
        {country.flag}
      </Text>
      <Text wholeWords className="flex-1 font-sans">
        {country.name}
      </Text>
      <Text className="font-sans text-muted-foreground">{country.code}</Text>
    </Button>
  );
}
