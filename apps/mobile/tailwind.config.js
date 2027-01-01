// Tailwind names mapped to the design tokens in src/theme/tokens.css (#12,
// TD-9). Colours exist only as token references here: a literal colour in a
// component is a review failure (rules/mobile.md).
const token = (name) => `hsl(var(--${name}) / <alpha-value>)`;

// A line height, a hair under its whole number of points. React Native takes a
// paragraph's box from two rounded positions, and on an iPhone the box can come
// out 0.0001 pt lower than lines of whole points need: the last line is then
// not drawn, and the one before it is cut at the edge (the consent for
// sensitive answers, at the largest text, #960). The hair leaves the box more
// room than that, since a measured height is rounded up to the pixel.
const line = (points) => `${points - 0.01}px`;

// For a browser before a face is in, and for a character it lacks (✓).
const FALLBACK = ["system-ui", "-apple-system", "'Segoe UI'", "Roboto", "sans-serif"];

/** @type {import('tailwindcss').Config} */
module.exports = {
  // "class": NativeWind drives .dark from the system colour scheme, and the
  // dev settings sheet can override it (src/theme/ThemeProvider.tsx).
  darkMode: "class",
  content: ["./app/**/*.{ts,tsx}", "./src/**/*.{ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    // No class sets a weight: the families below carry them.
    fontWeight: {},
    extend: {
      colors: {
        background: token("background"),
        foreground: token("foreground"),
        card: { DEFAULT: token("card"), foreground: token("card-foreground") },
        popover: { DEFAULT: token("popover"), foreground: token("popover-foreground") },
        primary: { DEFAULT: token("primary"), foreground: token("primary-foreground") },
        secondary: { DEFAULT: token("secondary"), foreground: token("secondary-foreground") },
        // An option once chosen: the wireframe's peach, and in high contrast the primary fill.
        chosen: { DEFAULT: token("chosen"), foreground: token("chosen-foreground") },
        muted: { DEFAULT: token("muted"), foreground: token("muted-foreground") },
        accent: { DEFAULT: token("accent"), foreground: token("accent-foreground") },
        destructive: { DEFAULT: token("destructive"), foreground: token("destructive-foreground") },
        border: token("border"),
        input: token("input"),
        ring: token("ring"),
        // The scrim behind a dialog; not a text surface, so outside check:contrast.
        overlay: token("overlay"),
        // Behind a logo made for a light page (#510); no text sits on it.
        "logo-plate": token("logo-plate"),
        // The one ink: the structural stroke, and the hard shadow's colour.
        stroke: token("stroke"),
        // The poster's chips: Kumpa's pastels in its sets, the muted fill in the others.
        "chip-1": token("chip-1"),
        "chip-2": token("chip-2"),
        "chip-3": token("chip-3"),
        // The shooting star's metal (the maintainer, 01/01/2027): its grey and its light; flat in high contrast.
        silver: {
          DEFAULT: token("silver"),
          shine: token("silver-shine"),
          foreground: token("silver-foreground"),
        },
        // The bands of the bar of whom people seek (SeeksBar, #581); no text sits on them.
        seeks: {
          men: token("seeks-men"),
          everyone: token("seeks-everyone"),
          women: token("seeks-women"),
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      // The minimum touch target (CLAUDE.md Accessibility): min-h-touch min-w-touch.
      spacing: { touch: "44px" },
      // The wireframe's two typefaces (src/theme/fonts.ts, ADR-052): DM Sans
      // for what is read and pressed, Bricolage Grotesque for headings. A
      // weight is a family here, never a fontWeight, so `font-bold` and
      // `font-sans` are the same kind of class and the later one wins
      // (src/lib/utils.ts). A phone takes the first family only (NativeWind
      // keeps one) and draws one it does not know in its own font; the web
      // reads the whole stack.
      fontFamily: {
        sans: ["DMSans_400Regular", ...FALLBACK],
        medium: ["DMSans_500Medium", ...FALLBACK],
        semibold: ["DMSans_600SemiBold", ...FALLBACK],
        bold: ["DMSans_700Bold", ...FALLBACK],
        heading: ["BricolageGrotesque_700Bold", ...FALLBACK],
      },
      // The type scale, the wireframe's, its line heights a hair under it
      // (`line`): points on a phone and pixels on the
      // web, which the rem-based sizes were not (rem 14 on a phone, 16 on the
      // web).
      fontSize: {
        // One value or two words that fill a moment ("172 cm" is value).
        display: ["40px", { lineHeight: line(46) }],
        h1: ["28px", { lineHeight: line(33) }],
        h2: ["24px", { lineHeight: line(29) }],
        // What a slider stands at.
        value: ["26px", { lineHeight: line(32) }],
        // h3 and the title of a card or a dialog.
        title: ["20px", { lineHeight: line(25) }],
        // What is read.
        body: ["16px", { lineHeight: line(23) }],
        // One line at body size: a button's words, a row's title, h4.
        control: ["16px", { lineHeight: line(21) }],
        // What is typed into a field of one line. No line height: an iPhone
        // sets a field's letters at the foot of the line it is given.
        field: "16px",
        // An option's words.
        option: ["15px", { lineHeight: line(20) }],
        // A field's label, secondary text.
        label: ["14px", { lineHeight: line(19) }],
        small: ["14px", { lineHeight: line(19) }],
        caption: ["13px", { lineHeight: line(17) }],
        // The heading of a group of options, in capitals.
        group: ["12px", { lineHeight: line(16), letterSpacing: "0.5px" }],
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};
