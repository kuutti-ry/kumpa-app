import type { LucideIcon } from "lucide-react-native";
import Check from "lucide-react-native/icons/check";
import Crop from "lucide-react-native/icons/crop";
import Eye from "lucide-react-native/icons/eye";
import EyeOff from "lucide-react-native/icons/eye-off";
import Plus from "lucide-react-native/icons/plus";
import X from "lucide-react-native/icons/x";
import { Pressable, View } from "react-native";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { MINIMUM_TARGET } from "@/theme/a11y";

/** Where each thing to do with a photo stands on it: always the same corner, wherever a photo is one's own. */
const BUTTONS = {
  remove: { icon: X, corner: "right-0 top-0 items-end justify-start" },
  crop: { icon: Crop, corner: "bottom-0 left-0 items-start justify-end" },
  caption: { icon: Plus, corner: "bottom-0 right-0 items-end justify-end" },
  hide: { icon: Eye, corner: "left-0 top-0 items-start justify-start" },
  show: { icon: EyeOff, corner: "left-0 top-0 items-start justify-start" },
} as const satisfies Record<string, { icon: LucideIcon; corner: string }>;

/**
 * A thing to do with a photo, as a small icon on the picture itself (#959, the
 * maintainer, 31/12/2026: icons, no words): taking it away, cropping it, its
 * caption, and keeping it off the card, where the eye says how it stands now:
 * open while others see the photo, crossed out while they don't (the
 * maintainer, 01/01/2027). A circle in the ink's outline inside a target of the
 * full size. It stands beside the photo and never inside its press, so that a
 * screen reader lands on each. A caption is added as a photo is, so it has the plus of an
 * empty place, smaller (the maintainer, 01/01/2027); `done` says that there is
 * one already: a tick in the plus's place and another fill, never the fill
 * alone.
 */
export function PhotoButton({
  kind,
  label,
  value,
  done = false,
  disabled,
  onPress,
}: {
  kind: keyof typeof BUTTONS;
  label: string;
  /** What stands there now, for a screen reader: the caption, or that there is none. */
  value?: string;
  done?: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { icon, corner } = BUTTONS[kind];
  const adds = kind === "caption" && !done;
  const ink = disabled
    ? "text-muted-foreground"
    : done
      ? "text-chosen-foreground"
      : adds
        ? "text-primary-foreground"
        : undefined;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityValue={value === undefined ? undefined : { text: value }}
      accessibilityState={{ disabled }}
      disabled={disabled}
      className={cn("absolute p-[6px]", corner)}
      style={MINIMUM_TARGET}
      onPress={onPress}
    >
      <View
        className={cn(
          "size-[28px] items-center justify-center rounded-full border-2 border-solid border-stroke",
          done ? "bg-chosen" : adds ? "bg-primary" : "bg-card",
          disabled && "border-dashed border-input bg-muted",
        )}
      >
        <Icon
          as={done ? Check : icon}
          size={14}
          strokeWidth={kind === "remove" || kind === "caption" ? 3 : 2.5}
          className={ink}
        />
      </View>
    </Pressable>
  );
}
