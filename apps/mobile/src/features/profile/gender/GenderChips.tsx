import { GENDERS, type Gender } from "@kuutti/schema";
import { View } from "react-native";
import { Choice } from "@/components/Choice";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";
import { genderKey } from "../keys";

/** The three genders as whole-width rows (#581): the gender step's and the gender screen's (#146, #552). */
export function GenderChips({
  chosen,
  onChoose,
}: {
  chosen: Gender | null;
  onChoose: (gender: Gender) => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={t("profile.gender.title")}
      className="gap-[10px]"
    >
      {GENDERS.map((option) => (
        <Choice
          key={option}
          row
          label={t(genderKey(option))}
          chosen={chosen === option}
          onPress={() => {
            tap();
            onChoose(option);
          }}
        />
      ))}
    </View>
  );
}
