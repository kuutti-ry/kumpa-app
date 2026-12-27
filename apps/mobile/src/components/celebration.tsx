import { Platform, View } from "react-native";
import { Path } from "react-native-svg";
import { drawn, Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useHardShadow } from "@/theme/shadow";

// The loud pieces of a step's title and of a moment, after Sini's screens of
// 15/11/2026: a headline in a tilted slab, sparks and a blob. Our own
// drawings, each in one token colour, so they follow every set of tokens.css;
// all of it decorative, hidden from screen readers by Icon.

/** Takes a subtree out of what a screen reader walks: the words beside it say it all. */
export const UNSPOKEN = Platform.select({
  web: { "aria-hidden": true },
  default: {
    accessibilityElementsHidden: true,
    importantForAccessibility: "no-hide-descendants" as const,
  },
});

/** The ink of the slab: thicker than a control's 2 points. */
const INK = 3;
/** Its hard shadow, deeper than a dialog's. */
const LOUD_SHADOW = 6;

const filled = (name: string, d: string) =>
  drawn(name, <Path d={d} fill="currentColor" stroke="none" />);

const BLOB =
  "M4.6 9.4C3.2 5.6 6.9 2.1 11.4 2.6c3.5.4 5.3-.7 8.1 1.5 2.9 2.3 3.6 6.4 2 9.7-1.3 2.7-.6 4.9-3.4 6.9-3 2.1-7.2 1.6-10.3-.2-3.2-1.8-5.8-3.9-5.4-6.9.2-1.6 2.8-2.5 2.2-4.2Z";

const BlobShape = filled("Blob", BLOB);
const SparksShape = drawn("Sparks", <Path d="M4 13.5l5 2.5M10.5 4l2 6.5M20 6l-4 5.5" />);

/** A soft shape behind things: `colour` is a text colour class of a token. */
export function Blob({ size, colour }: { size: number; colour: string }) {
  return <Icon as={BlobShape} size={size} className={colour} />;
}

/** Three short strokes, as beside something that just landed; `line` is their width in points. */
export function Sparks({ size, line = 4 }: { size: number; line?: number }) {
  return (
    <Icon as={SparksShape} size={size} strokeWidth={(line * 24) / size} className="text-stroke" />
  );
}

/** The headline's size at its largest, the `display` step of tailwind.config.js. */
const DISPLAY = 54;

/**
 * A headline in a slab of the accent colour, with the ink around it and its
 * hard shadow: the caller tilts it. The words are the screen's first heading.
 * Its size follows `room`, the width
 * it has, so that a word of the length of "Profiili" stays whole on a 320-point
 * phone; and it does not grow with the OS's text size, being drawn larger
 * already than h1 at its largest (HEADING_FONT_SCALE: the larger, the less).
 */
export function Slab({
  children,
  room,
  max = DISPLAY,
}: {
  children: string;
  room: number;
  /** The largest the words are drawn: a step's question is longer than a cheer. */
  max?: number;
}) {
  const shadow = useHardShadow(LOUD_SHADOW);
  const size = Math.min(max, Math.floor(room * 0.158));
  return (
    <View
      className="rounded-xl border-solid border-stroke bg-accent px-5 py-1.5"
      style={[shadow, { borderWidth: INK }]}
    >
      <Text
        variant="h1"
        accessibilityLiveRegion="polite"
        maxFontSizeMultiplier={1}
        className="text-display text-accent-foreground"
        style={{ fontSize: size, lineHeight: Math.round(size * 1.08) }}
      >
        {children}
      </Text>
    </View>
  );
}
