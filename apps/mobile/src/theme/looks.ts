import { Platform } from "react-native";
import { cn } from "@/lib/utils";

/**
 * Kumpa, the HS design of 20/11/2026, is the app's one look: the four styles
 * tried in November and the picker that chose between them went (#861, the
 * maintainer, 24/12/2026). Its token sets of tokens.css, light and dark, are
 * laid over the base sets. Whole class names, never built from parts: Tailwind
 * keeps a rule of tokens.css only for a class it finds written out in the
 * source.
 */
export const LOOK_CLASS = { light: "look-kumpa", dark: "look-kumpa-dark" } as const;

/**
 * The fill of a pressed row, ghost or outlined control, and of a hovered one
 * on the web: a tenth of the ink, the words keeping their colour. Never
 * `--accent`, a loud colour those words are not paired with (`looks.test.ts`
 * holds them on the tint).
 */
export const PRESS_FILL = cn(
  "active:bg-foreground/10",
  Platform.select({ web: "hover:bg-foreground/5" }),
);
