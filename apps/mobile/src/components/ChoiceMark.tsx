import Circle from "lucide-react-native/icons/circle";
import CircleDot from "lucide-react-native/icons/circle-dot";
import Square from "lucide-react-native/icons/square";
import SquareCheck from "lucide-react-native/icons/square-check";
import { Icon } from "@/components/ui/icon";

/**
 * The mark in front of an option, which says what kind of question it
 * answers before anything is pressed (the maintainer, 26/12/2026: "how to
 * distinguish between single-choice and multichoice questions?"): a circle
 * where one answer stands, a square box where several can stand together,
 * filled or ticked on the chosen ones. In the colour of the words beside it,
 * and decoration: the control's role and state say the same to a screen reader.
 */
export function ChoiceMark({ several, chosen }: { several: boolean; chosen: boolean }) {
  // Its own size beside words that wrap: a long label would otherwise squeeze it.
  if (several) return <Icon as={chosen ? SquareCheck : Square} size={20} className="shrink-0" />;
  return <Icon as={chosen ? CircleDot : Circle} size={20} className="shrink-0" />;
}
