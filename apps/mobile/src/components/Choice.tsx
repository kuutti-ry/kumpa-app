import Check from "lucide-react-native/icons/check";
import type { Ref } from "react";
import { View } from "react-native";
import { ChoiceMark } from "@/components/ChoiceMark";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { DECORATIVE } from "@/theme/a11y";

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
  /**
   * How far the option goes, said at the end of its row, and as the share of
   * the farthest one drawn under them: a line between two points, to scale
   * (#960). The line is decoration; `spoken` carries the words.
   */
  reach?: { words: string; share: number };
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
  const name = (
    <Text wholeWords className={cn("shrink", props.row && "font-bold text-control")}>
      {words}
    </Text>
  );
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
          className={cn(
            "flex-row items-center",
            props.reach ? "flex-1" : "shrink",
            props.row ? "gap-[12px]" : "gap-[8px]",
          )}
        >
          <ChoiceMark several={props.several ?? false} chosen={props.chosen} />
          {props.glyph}
          {props.reach ? (
            <View className="flex-1 gap-[6px]">
              {/* At the largest text the distance goes under the word, and the button grows. */}
              <View className="flex-row flex-wrap items-baseline justify-between gap-x-[8px]">
                {name}
                <Text className="shrink font-sans text-label">{props.reach.words}</Text>
              </View>
              <ReachLine share={props.reach.share} chosen={props.chosen} />
            </View>
          ) : (
            name
          )}
        </View>
      )}
    </Button>
  );
}

/** Two points and the line between them, as long as its share of the widest; short ones keep the points apart. */
function ReachLine({ share, chosen }: { share: number; chosen: boolean }) {
  const ink = chosen ? "bg-chosen-foreground" : "bg-foreground";
  return (
    <View
      {...DECORATIVE}
      testID="reach-line"
      className="min-w-[18px] flex-row items-center"
      style={{ width: `${Math.min(1, Math.max(0, share)) * 100}%` }}
    >
      <View className={cn("size-[7px] rounded-full", ink)} />
      <View className={cn("h-[2px] flex-1", ink)} />
      <View className={cn("size-[7px] rounded-full", ink)} />
    </View>
  );
}
