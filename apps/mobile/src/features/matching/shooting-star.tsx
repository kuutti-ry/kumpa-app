import { Path } from "react-native-svg";
import { drawn } from "@/components/ui/icon";

/** The star's middle and its two radii, in Lucide's 24-point grid. */
const CX = 14.6;
const CY = 9.4;
const OUTER = 7.4;
const INNER = 3.3;

/** Five points from the top, each with the notch after it. */
const STAR = Array.from({ length: 10 }, (_, at) => {
  const r = at % 2 === 0 ? OUTER : INNER;
  const angle = (-90 + 36 * at) * (Math.PI / 180);
  return `${(CX + r * Math.cos(angle)).toFixed(2)} ${(CY + r * Math.sin(angle)).toFixed(2)}`;
});

/**
 * The like with a mark, a shooting star (the maintainer, 01/01/2027: "shoot a
 * star", in place of the dandelion of #681): a star on its way up with three
 * lines of its tail behind it, in Lucide's line and the text's colour, as
 * every icon. Our own drawing, until the designers' set takes it into its line
 * (#410).
 */
export const ShootingStar = drawn(
  "ShootingStar",
  <Path d={`M${STAR.join("L")}ZM7.2 16.8L2.5 21.5M4.9 12.1L2.5 14.5M11.9 19.1L9.5 21.5`} />,
);
