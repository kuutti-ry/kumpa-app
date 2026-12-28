import * as SwitchPrimitives from "@rn-primitives/switch";
import type * as React from "react";
import { Platform } from "react-native";
import { cn } from "@/lib/utils";
import { hitSlopFor } from "@/theme/a11y";

// Drawn size in points; hitSlop extends the touch target to 44 pt (#12).
const TRACK_WIDTH = 48;
const TRACK_HEIGHT = 28;

// From React Native Reusables (#12), adapted; the wireframe's switch: a white
// knob in the ink's outline on a salmon track when on, a beige one when off,
// which the high-contrast sets leave empty. On and off differ by the thumb's
// position, not only by colour, and the label is required: a switch has no text
// of its own. Disabled is drawn as a disabled Button is (#467): no fill,
// a dashed track and a --muted-foreground thumb, still on its side; faded, it
// fell below the high-contrast sets' contrast, and a dashed edge on the on
// track's fill would vanish there (black on navy, white on light blue). Solid is
// said for the same reason as there (#548): on Android the dash outlives its class.
type SwitchProps = Omit<
  React.ComponentProps<typeof SwitchPrimitives.Root>,
  "accessibilityLabel" | "aria-label"
> & { accessibilityLabel: string };

function Switch({ className, accessibilityLabel, ...props }: SwitchProps) {
  return (
    <SwitchPrimitives.Root
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      aria-label={accessibilityLabel}
      accessibilityState={{ checked: props.checked, disabled: props.disabled === true }}
      hitSlop={hitSlopFor(TRACK_WIDTH, TRACK_HEIGHT)}
      style={{ width: TRACK_WIDTH, height: TRACK_HEIGHT }}
      className={cn(
        "shrink-0 flex-row items-center rounded-full border-2 border-solid border-stroke px-[3px]",
        Platform.select({
          web: "outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed",
        }),
        props.checked ? "justify-end bg-primary" : "justify-start bg-chip-3",
        props.disabled && "border-dashed border-input bg-transparent",
        className,
      )}
      {...props}
    >
      <SwitchPrimitives.Thumb
        className={cn(
          "size-[18px] rounded-full border-2 border-solid border-stroke bg-card",
          props.disabled && "border-muted-foreground bg-muted-foreground",
          Platform.select({ web: "pointer-events-none block" }),
        )}
      />
    </SwitchPrimitives.Root>
  );
}

export { Switch, TRACK_HEIGHT, TRACK_WIDTH };
