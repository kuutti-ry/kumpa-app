import Pause from "lucide-react-native/icons/pause";
import Play from "lucide-react-native/icons/play";
import type { Ref } from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";

/** What the button does, by its shape: a dot records, a square stops, a triangle plays, two bars pause. */
type Sign = "record" | "stop" | "play" | "pause";

/** The round button, larger than a control's least, as the designers draw it. */
const ROUND = { minWidth: 56, minHeight: 56 };

/** Seconds as a clock's minutes and seconds, the same in every language. */
const clock = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

function Shape({ sign }: { sign: Sign }) {
  switch (sign) {
    case "record":
      return <View className="size-[18px] rounded-full bg-primary-foreground" />;
    case "stop":
      return <View className="size-[18px] rounded-[4px] bg-primary-foreground" />;
    case "play":
      // A triangle's middle is left of its box's.
      return <Icon as={Play} size={24} fill="currentColor" className="ml-[3px]" />;
    case "pause":
      return <Icon as={Pause} size={24} fill="currentColor" />;
  }
}

/**
 * The recorder and the player as the designers draw them ("Let them hear
 * you"): one round button and, beside it, the clock over what a press does.
 * The recorder's page puts it in a panel, a card under its question.
 */
export function SoundRow({
  ref,
  sign,
  label,
  disabled = false,
  at,
  total,
  words,
  onPress,
}: {
  ref?: Ref<View>;
  sign: Sign;
  /** What a screen reader calls the button; the words beside it are for the eye. */
  label: string;
  disabled?: boolean;
  /** Whole seconds: how far it is, and how long it is or can get. */
  at: number;
  total: number;
  words?: string;
  onPress: () => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  return (
    <View className="flex-row items-center gap-[14px]">
      <Button
        ref={ref}
        size="icon"
        className="rounded-full"
        style={ROUND}
        accessibilityLabel={label}
        disabled={disabled}
        onPress={() => {
          tap();
          onPress();
        }}
      >
        <Shape sign={sign} />
      </Button>
      <View className="shrink gap-[2px]">
        <Text
          className="font-bold text-control"
          accessibilityLabel={t("voice.timeHeard", { at, total })}
        >
          {t("voice.time", { at: clock(at), total: clock(total) })}
        </Text>
        {words !== undefined && (
          <Text variant="muted" className="text-option">
            {words}
          </Text>
        )}
      </View>
    </View>
  );
}
