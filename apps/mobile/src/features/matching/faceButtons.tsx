import type { LucideIcon } from "lucide-react-native";
import Heart from "lucide-react-native/icons/heart";
import X from "lucide-react-native/icons/x";
import { Circle, Path } from "react-native-svg";
import { drawn } from "@/components/ui/icon";
import type { ButtonStyle } from "@/lib/decision-buttons";

export type DecisionIcons = { like: LucideIcon; pass: LucideIcon };

/**
 * Like's and Pass's icons in each style of the setting (#520), Like on the
 * mark that confirms and Pass on the one that goes back: ✕ and ○ on one
 * console, A and B on two others. The button is the disc, so the mark alone
 * stands in it, in the 2-point line of the other icons and each about the
 * button's middle (the maintainer, 01/01/2027: a disc within the disc, and the
 * B off it). Our own drawings, until #410's set takes them into its line, and
 * never a console's colours, logo or button artwork (.claude/rules/mobile.md).
 *
 * Only the icon changes. Each button keeps its word, place and spoken name,
 * the word carries the meaning, for whom a ✕ reads as no, and the star and
 * Undo keep their own icons, so no more than these two shapes are ever on the
 * screen.
 */
export const DECISION_ICONS: Readonly<Record<ButtonStyle, DecisionIcons>> = {
  kuutti: { like: Heart, pass: X },
  shapes: {
    like: drawn("FaceCross", <Path d="M5 5L19 19M19 5L5 19" />),
    pass: drawn("FaceCircle", <Circle cx={12} cy={12} r={8.5} />),
  },
  letters: {
    like: drawn("FaceA", <Path d="M5.5 20L12 4L18.5 20M8.1 14H15.9" />),
    // The bowls weigh to the right, so the stem stands a little further from the middle than they do.
    pass: drawn(
      "FaceB",
      <Path d="M6.5 4H12.5A4 4 0 0 1 12.5 12H6.5ZM6.5 12H13.25A4 4 0 0 1 13.25 20H6.5Z" />,
    ),
  },
};
