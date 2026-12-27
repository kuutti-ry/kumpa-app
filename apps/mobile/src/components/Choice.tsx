import { View } from "react-native";
import { ChoiceMark } from "@/components/ChoiceMark";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";

/**
 * One option of a group. The chosen one is marked in text too, never by colour
 * alone. A flag, when given, is decoration in front of the text: the accessible
 * name is the text alone, so a screen reader never announces "flag: Åland".
 * In a column it takes the whole width and wraps, as a screen that asks one
 * thing lists its options (#581); in a wrapping row it shares out what the
 * line leaves. Its mark says what kind of question it answers, a circle for
 * one answer and a box for several (`ChoiceMark`, #863), and stands for the
 * tick in the words, which a screen reader still hears; the short names
 * beside the sign-in lock have no room for one and keep the tick.
 */
export function Choice(props: {
  label: string;
  /** What a screen reader says in its place, where the label is marks rather than words. */
  spoken?: string;
  flag?: string;
  /** Keep short language names together beside the sign-in lock. */
  compact?: boolean;
  chosen: boolean;
  /** One of several that can stand together, so a checkbox to a screen reader: a radio says the others go. */
  several?: boolean;
  /** Not pressable for now, as while the group's answer is on its way. */
  disabled?: boolean;
  onPress: () => void;
}) {
  const { t } = useT();
  const marked = (option: string) => (props.chosen ? t("settings.selected", { option }) : option);
  const name = props.compact ? marked(props.label) : props.label;
  const words = props.flag ? `${props.flag} ${name}` : name;
  return (
    <Button
      variant={props.chosen ? "default" : "outline"}
      accessibilityRole={props.several ? "checkbox" : "radio"}
      accessibilityState={{ checked: props.chosen }}
      // react-native-web reads the ARIA prop, not accessibilityState.
      aria-checked={props.chosen}
      accessibilityLabel={marked(props.spoken ?? props.label)}
      className={props.compact ? "grow px-2" : "grow justify-start"}
      disabled={props.disabled}
      onPress={props.onPress}
    >
      {props.compact ? (
        <Text>{words}</Text>
      ) : (
        <View className="shrink flex-row items-center gap-3">
          <ChoiceMark several={props.several ?? false} chosen={props.chosen} />
          <Text className="shrink">{words}</Text>
        </View>
      )}
    </Button>
  );
}
