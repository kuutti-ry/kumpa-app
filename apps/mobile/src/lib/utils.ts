import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// The theme's own spacing, `touch` (tailwind.config.js), made known to the
// merge: otherwise `min-h-touch` and a caller's `min-h-32` both stay, and the
// first wins in the stylesheet, so a multiline field draws one line tall (#511).
// The type scale's sizes likewise (#408): unknown, `text-body` reads as a
// colour and a caller's `text-foreground` would take it away. A weight is a
// family here (src/theme/fonts.ts), so `font-bold` and `font-sans` are one
// kind of class: as two, both would stay and the stylesheet's order decide.
const twMerge = extendTailwindMerge({
  override: { theme: { "font-weight": [] } },
  extend: {
    theme: {
      spacing: ["touch"],
      font: ["sans", "medium", "semibold", "bold", "heading"],
      text: [
        "display",
        "h1",
        "h2",
        "value",
        "title",
        "body",
        "control",
        "field",
        "option",
        "label",
        "small",
        "caption",
        "group",
      ],
    },
  },
});

/** Class names merged the Tailwind way: later utilities win over earlier ones. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
