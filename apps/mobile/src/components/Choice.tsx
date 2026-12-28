import Check from "lucide-react-native/icons/check";
import type { Ref } from "react";
import { View } from "react-native";
import { ChoiceMark } from "@/components/ChoiceMark";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { cn } from "@/lib/utils";

/**
 * One option of a group. The chosen one is marked in text too, never by colour
 * alone. A flag, when given, is decoration in front of the text: the accessible
 * name is the text alone, so a screen reader never announces "flag: Åland".
 * A pill as wide as its words, in a wrapping row, or with `row` a line of its
 * own over the whole width, as a screen that asks one thing lists its options
 * (#581). Its mark says what kind of question it answers, a circle for
 * one answer and a box for several (`ChoiceMark`, #863), and stands for the
 * tick in the words, which a screen reader still hears; the languages of the
 * first screen are drawn with the tick alone, as the wireframe has them. It is
 * never wider than its row: a long name, a guild's (#677), wraps inside it.
 */
export function Choice(props: {
  /** For a screen reader's focus, moved to it as it comes into sight. */
  ref?: Ref<View>;
  label: string;
  /** What a screen reader says in its place, where the label is marks rather than words. */
  spoken?: string;
  flag?: string;
  /** A drawing between the mark and the words, decoration too: a party's own mark, a star sign (#213). */
  glyph?: React.ReactNode;
  /** The tick alone and no mark: the first screen's languages. */
  compact?: boolean;
  /** The whole width, for the options of a screen that asks one thing. */
  row?: boolean;
  chosen: boolean;
  /** One of several that can stand together, so a checkbox to a screen reader: a radio says the others go. */
  several?: boolean;
  /** Not pressable for now, as while the group's answer is on its way or a deal-breaker is paused (#551). */
  disabled?: boolean;
  onPress: () => void;
}) {
  const { t } = useT();
  const marked = (option: string) => (props.chosen ? t("settings.selected", { option }) : option);
  const words = props.flag ? `${props.flag} ${props.label}` : props.label;
  return (
    <Button
      ref={props.ref}
      variant={props.chosen ? "chosen" : "option"}
      size={props.row ? "row" : "pill"}
      accessibilityRole={props.several ? "checkbox" : "radio"}
      accessibilityState={{ checked: props.chosen }}
      // react-native-web reads the ARIA prop, not accessibilityState.
      aria-checked={props.chosen}
      accessibilityLabel={marked(props.spoken ?? props.label)}
      disabled={props.disabled}
      onPress={props.onPress}
    >
      {props.compact ? (
        <View className="shrink flex-row items-center gap-[6px]">
          {props.chosen && <Icon as={Check} size={16} strokeWidth={3} />}
          <Text className="shrink">{words}</Text>
        </View>
      ) : (
        <View
          className={cn("shrink flex-row items-center", props.row ? "gap-[12px]" : "gap-[8px]")}
        >
          <ChoiceMark several={props.several ?? false} chosen={props.chosen} />
          {props.glyph}
          <Text wholeWords className={cn("shrink", props.row && "font-bold text-control")}>
            {words}
          </Text>
        </View>
      )}
    </Button>
  );
}
