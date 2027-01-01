import { View } from "react-native";
import Svg, { Circle, Defs, LinearGradient, Stop } from "react-native-svg";
import { DECORATIVE } from "@/theme/a11y";
import { useTokenColour } from "@/theme/shadow";

/** Where the light falls across the disc, corner to corner: bright, grey, a bright band, grey, bright. */
const SHEEN = [
  { at: 0, bright: true },
  { at: 0.3, bright: false },
  { at: 0.48, bright: true },
  { at: 0.78, bright: false },
  { at: 1, bright: true },
] as const;

/**
 * The shooting star's metal (the maintainer, 01/01/2027: "silver-shiny"), laid
 * over the round button's own fill: a sheen across it and a bright rim inside
 * its outline. It stands still, so there is nothing for reduced motion to stop.
 * In the high-contrast sets its two colours are one, and the button is plain.
 */
export function Silver() {
  const silver = useTokenColour("--silver");
  const shine = useTokenColour("--silver-shine");
  return (
    <View pointerEvents="none" className="absolute inset-0" {...DECORATIVE}>
      {silver && shine && (
        <Svg width="100%" height="100%">
          <Defs>
            <LinearGradient id="silver" x1="0" y1="0" x2="1" y2="1">
              {SHEEN.map(({ at, bright }) => (
                <Stop key={at} offset={at} stopColor={bright ? shine : silver} />
              ))}
            </LinearGradient>
          </Defs>
          <Circle cx="50%" cy="50%" r="50%" fill="url(#silver)" />
        </Svg>
      )}
      <View className="absolute inset-0 rounded-full border-2 border-silver-shine" />
    </View>
  );
}
