import Minus from "lucide-react-native/icons/minus";
import Plus from "lucide-react-native/icons/plus";
import { useEffect, useRef } from "react";
import { AccessibilityInfo, Platform, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useHapticTap } from "@/theme/haptics";

/**
 * A number between a minus and a plus, which stand well clear of it (the
 * maintainer, 04/11/2026): every answer a button (ADR-010 §9), each with its
 * own spoken label, the number announced as it changes: from its live region,
 * and aloud on iOS, which has none, queued behind the button's own name (#542).
 * The age window of onboarding and of What you seek, and the height of the
 * profile (#146, #148).
 * The label is left out where the field above already names the number: the
 * height said "Height" twice (#238).
 * It takes no flex of its own: as `flex-1` in a column it could shrink to
 * nothing while its buttons still drew over the hint below (#238). It takes the
 * width of a line, with what it shows wrapping before its buttons do, so two
 * stand one above the other, never side by side: there they overflow a small phone.
 *
 * Drawn as a pill with its label a tab on its top edge, the number large and
 * slanted between a plain minus and plus (Kumpa, the HS design of 20/11/2026).
 */
export function Stepper({
  label,
  value,
  shown,
  downLabel,
  upLabel,
  canDown,
  canUp,
  onChange,
}: {
  label?: string;
  value: number;
  /** The number as text, with its unit where it has one. */
  shown: string;
  downLabel: string;
  upLabel: string;
  canDown: boolean;
  canUp: boolean;
  onChange: (next: number) => void;
}) {
  const tap = useHapticTap();
  // Said when it changes, not when the screen opens.
  const before = useRef(shown);
  useEffect(() => {
    if (before.current === shown) return;
    before.current = shown;
    if (Platform.OS === "ios") {
      AccessibilityInfo.announceForAccessibilityWithOptions(shown, { queue: true });
    }
  }, [shown]);
  return (
    <View>
      {label !== undefined && (
        <View className="self-start rounded-t-2xl bg-card px-4 pb-0.5 pt-2">
          <Text variant="small" className="font-medium text-card-foreground">
            {label}
          </Text>
        </View>
      )}
      <View
        className={cn(
          "flex-row items-center justify-between gap-3 rounded-[32px] bg-card px-2 py-2 shadow-lg shadow-primary/15",
          label !== undefined && "rounded-tl-none",
        )}
      >
        <Button
          variant="ghost"
          size="icon"
          className="rounded-full"
          accessibilityLabel={downLabel}
          disabled={!canDown}
          onPress={() => {
            tap();
            onChange(value - 1);
          }}
        >
          <Icon as={Minus} size={24} />
        </Button>
        {/* A value, not a heading; already larger than h1 at its largest, so it keeps its size. */}
        <Text
          role="none"
          maxFontSizeMultiplier={1}
          className="shrink text-center font-sans font-extrabold text-card-foreground"
          style={{ fontSize: 44, lineHeight: 52, transform: [{ skewX: "-9deg" }] }}
          accessibilityLiveRegion="polite"
        >
          {shown}
        </Text>
        <Button
          variant="ghost"
          size="icon"
          className="rounded-full"
          accessibilityLabel={upLabel}
          disabled={!canUp}
          onPress={() => {
            tap();
            onChange(value + 1);
          }}
        >
          <Icon as={Plus} size={24} />
        </Button>
      </View>
    </View>
  );
}
