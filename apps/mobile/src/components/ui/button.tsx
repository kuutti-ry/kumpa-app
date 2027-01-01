import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { Platform, Pressable, type StyleProp, type ViewStyle } from "react-native";
import { Text, TextClassContext } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { TOUCH_TARGET } from "@/theme/a11y";
import { PRESS_FILL } from "@/theme/looks";
import { HARD_SHADOW, useHardShadow } from "@/theme/shadow";
import { useTheme } from "@/theme/ThemeProvider";

// From React Native Reusables (#12, TD-9), adapted to the accessibility
// baseline: heights are minimums so scaled text is never clipped, every size
// is at least the 44 pt target, colours are tokens only, and a button whose
// content is not plain text cannot be written without an accessibilityLabel.
// Every variant has the same border, transparent but where a variant or the
// disabled look draws it: a choice toggles between option and chosen, and a
// busy button between enabled and disabled, and a narrower button re-wrapped a
// row of chips on every tap (#239). Solid is said, not left to the default:
// when a border's style goes away Android keeps the dash it had
// (BorderDrawable.updatePathEffect skips a null style, React Native 0.86), so a
// button enabled again stayed dashed until it remounted (#548).
//
// The look is the designers' wireframe's (the maintainer, 27/12/2026): a button
// is a salmon or a white block in the ink's 2 px outline, raised on the ink's
// hard shadow, its words bold; an option is flat, a pill or a row in a pale
// line, peach in the ink's outline once chosen; a link is its words underlined.
const buttonVariants = cva(
  cn(
    "group shrink-0 flex-row items-center justify-center gap-2 border-2 border-solid border-stroke",
    Platform.select({
      web: "outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none",
    }),
  ),
  {
    variants: {
      variant: {
        default: cn(
          "bg-primary active:bg-primary/85",
          Platform.select({ web: "hover:bg-primary/90" }),
        ),
        destructive: cn(
          "bg-destructive active:bg-destructive/85",
          Platform.select({ web: "hover:bg-destructive/90" }),
        ),
        outline: cn("bg-card", PRESS_FILL),
        secondary: cn(
          "bg-secondary active:bg-secondary/80",
          Platform.select({ web: "hover:bg-secondary/80" }),
        ),
        ghost: cn("border-transparent", PRESS_FILL),
        link: cn("border-transparent", PRESS_FILL),
        // An option not chosen, and the chosen one. The pale line is no
        // boundary to go by, and none is needed: the option's mark and its
        // words, both in the ink, say what it is and whether it stands. In
        // high contrast the chosen one's fill says it at a glance too.
        option: cn("border-border bg-card", PRESS_FILL),
        chosen: "bg-chosen active:bg-chosen/80",
      },
      // Pixels, not Tailwind's rem sizes, which are 14 to a phone's 16.
      size: {
        default: "rounded-[16px] px-[24px] py-[10px]",
        // The way on, at the foot of a screen.
        lg: "rounded-[16px] px-[32px] py-[13px]",
        icon: "rounded-[12px] p-[8px]",
        // Its words from the start, however wide it stands, so an option's mark
        // is at the same place in every one (the maintainer, 27/12/2026).
        pill: "max-w-full justify-start rounded-full px-[15px] py-[8px]",
        // An option over the whole width, where a screen asks one thing.
        row: "justify-start rounded-[12px] px-[16px] py-[12px]",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

// A drawn button centres its words as it centres its content, so a label
// wrapped at the largest text stays in the middle and does not sit to the left
// (#250). A ghost button is a row and an option a line of a list: both read
// from the start; a drawn one laid out from the start says text-left on its
// words, as it says justify-start.
const buttonTextVariants = cva("", {
  variants: {
    variant: {
      default: "text-center font-bold text-control text-primary-foreground",
      destructive: "text-center font-bold text-control text-destructive-foreground",
      outline: "text-center font-bold text-control text-foreground",
      secondary: "text-center font-bold text-control text-secondary-foreground",
      ghost: "font-semibold text-control text-foreground",
      link: "text-center font-semibold text-option text-foreground underline",
      option: "font-semibold text-option text-foreground",
      chosen: "font-semibold text-option text-chosen-foreground",
    },
  },
  defaultVariants: { variant: "default" },
});

/** The variants that stand on the ink's hard shadow; the others lie flat. */
const RAISED: ReadonlySet<ButtonVariant> = new Set<ButtonVariant>([
  "default",
  "destructive",
  "outline",
  "secondary",
]);

// Disabled is drawn, not faded (#467): opacity took the label to about 3:1 in
// the high-contrast sets, which aim at 7:1. What stands on a shadow loses it
// and lies flat in the wireframe's beige (--chip-3, which carries the ink's
// words), still in its ink outline. A link loses its line. Everything else is
// flat already, and takes a dashed --input outline and --muted-foreground, both
// held by check:contrast. The pressed and hover fills go too: on the web a
// disabled button's label still takes the hover, and the variant's fill came
// back behind the label.
const DASHED = cn(
  "border-dashed border-input bg-muted active:bg-muted",
  Platform.select({ web: "hover:bg-muted" }),
);
const FLAT = cn("bg-chip-3 active:bg-chip-3", Platform.select({ web: "hover:bg-chip-3" }));

function disabledLook(variant: ButtonVariant, highContrast: boolean) {
  if (variant === "link") {
    return { box: "active:bg-transparent", words: "text-muted-foreground no-underline" };
  }
  if (!RAISED.has(variant)) return { box: DASHED, words: "text-muted-foreground" };
  // The high-contrast sets have no beige: without its shadow alone a disabled
  // button would pass for an outlined one, so its outline is dashed there.
  return { box: cn(FLAT, highContrast && "border-dashed"), words: "text-foreground" };
}

/**
 * Plain text labels itself. Anything else (an icon, a composed child) has no
 * text a screen reader could fall back on, so the label is required by the
 * type: `<Button><Icon as={X} /></Button>` does not compile.
 */
type ButtonContent =
  | { children: string; accessibilityLabel?: string }
  | { children: Exclude<React.ReactNode, string>; accessibilityLabel: string };

type ButtonVariant = NonNullable<VariantProps<typeof buttonVariants>["variant"]>;
type ButtonSize = NonNullable<VariantProps<typeof buttonVariants>["size"]>;

/**
 * Each size's least height, as the wireframe draws it and never under the
 * touch target. A style, not a class: the guarantee holds wherever the
 * stylesheet does not, and a class of a height would lose to it.
 */
const LEAST_HEIGHT: Readonly<Record<ButtonSize, number>> = {
  default: 48,
  lg: 54,
  icon: TOUCH_TARGET,
  pill: TOUCH_TARGET,
  row: 52,
};

type ButtonProps = Omit<
  React.ComponentProps<typeof Pressable>,
  "children" | "accessibilityLabel" | "accessibilityRole" | "role" | "style"
> & {
  /** A button unless it is one option of a group (the dev settings' theme choice). */
  accessibilityRole?: "button" | "radio" | "checkbox" | "tab" | "link";
} & React.RefAttributes<React.ComponentRef<typeof Pressable>> &
  VariantProps<typeof buttonVariants> &
  ButtonContent & {
    style?: StyleProp<ViewStyle>;
  };

// Pressed, a drawn button moves into its hard shadow, which it then covers:
// at once, so no motion to reduce.
const PRESSED: ViewStyle = {
  transform: [{ translateX: HARD_SHADOW.control.x }, { translateY: HARD_SHADOW.control.y }],
};

function Button({
  className,
  variant,
  size,
  children,
  style,
  accessibilityRole = "button",
  accessibilityState,
  onPressIn,
  onPressOut,
  ...props
}: ButtonProps) {
  const { highContrast } = useTheme();
  const shadow = useHardShadow(HARD_SHADOW.control);
  const raised = RAISED.has(variant ?? "default") && props.disabled !== true;
  const off = props.disabled ? disabledLook(variant ?? "default", highContrast) : undefined;
  // Pressed is state here, not a style function: NativeWind's Pressable drops one.
  const [pressed, setPressed] = React.useState(false);
  return (
    <TextClassContext.Provider value={cn(buttonTextVariants({ variant }), off?.words)}>
      <Pressable
        accessibilityRole={accessibilityRole}
        accessibilityState={{ ...accessibilityState, disabled: props.disabled === true }}
        className={cn(buttonVariants({ variant, size }), off?.box, className)}
        style={[
          { minHeight: LEAST_HEIGHT[size ?? "default"], minWidth: TOUCH_TARGET },
          raised && (pressed ? PRESSED : shadow),
          style,
        ]}
        onPressIn={(event) => {
          setPressed(true);
          onPressIn?.(event);
        }}
        onPressOut={(event) => {
          setPressed(false);
          onPressOut?.(event);
        }}
        {...props}
      >
        {typeof children === "string" ? <Text>{children}</Text> : children}
      </Pressable>
    </TextClassContext.Provider>
  );
}

export type { ButtonProps };
export { Button };
