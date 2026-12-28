import X from "lucide-react-native/icons/x";
import { Pressable, View } from "react-native";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { MINIMUM_TARGET } from "@/theme/a11y";

/**
 * The way a photo goes, over its top right corner: a small circle in the ink's
 * outline inside a target of the full size. It stands beside the photo and
 * never inside its press, so that a screen reader lands on each.
 */
export function RemoveCorner({
  label,
  disabled,
  onPress,
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      className="absolute right-0 top-0 items-end p-[6px]"
      style={MINIMUM_TARGET}
      onPress={onPress}
    >
      <View
        className={cn(
          "size-[28px] items-center justify-center rounded-full border-2 border-solid border-stroke bg-card",
          disabled && "border-dashed border-input bg-muted",
        )}
      >
        <Icon
          as={X}
          size={14}
          strokeWidth={3}
          className={disabled ? "text-muted-foreground" : undefined}
        />
      </View>
    </Pressable>
  );
}
