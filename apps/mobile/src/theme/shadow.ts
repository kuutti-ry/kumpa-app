import { useUnstableNativeVariable } from "nativewind";
import { Platform, type ViewStyle } from "react-native";

type Offset = { readonly x: number; readonly y: number };

/**
 * The wireframe's hard shadow: the shape again, offset down and right, in the
 * ink, with no blur. A button carries it, and a dialog a deeper one over
 * everything; a card and an option lie flat.
 */
export const HARD_SHADOW = {
  control: { x: 3, y: 4 },
  overlay: { x: 5, y: 6 },
} as const satisfies Record<string, Offset>;

// NativeWind turns box-shadow into a colour and a blur and drops the offset, so
// the shadow is React Native's own boxShadow style, in the ink, the --stroke token.
const useChannels: (token: string) => unknown =
  Platform.OS === "web" ? () => undefined : useUnstableNativeVariable;

function hslOf(channels: unknown): string | undefined {
  const text = Array.isArray(channels) ? channels.join(" ") : channels;
  if (typeof text !== "string") return undefined;
  const [hue, saturation, lightness] = text.trim().split(/[\s,]+/);
  if (!hue || !saturation || !lightness) return undefined;
  return `hsl(${hue}, ${saturation}, ${lightness})`;
}

/**
 * A token as a colour, for what takes no class: on a phone read from the set the
 * root view carries (NativeWind keeps only a variable some class uses, so one
 * must), on the web the CSS variable itself, which NativeWind's hook does not
 * read there. Nothing where the token cannot be read.
 */
export function useTokenColour(token: `--${string}`): string | undefined {
  const channels = useChannels(token);
  return Platform.OS === "web" ? `hsl(var(${token}))` : hslOf(channels);
}

/** The hard shadow at an offset, or nothing where the token cannot be read. */
export function useHardShadow({ x, y }: Offset): ViewStyle {
  const colour = useTokenColour("--stroke");
  return colour === undefined ? {} : { boxShadow: `${x}px ${y}px 0px 0px ${colour}` };
}
