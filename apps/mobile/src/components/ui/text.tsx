import { Slot } from "@rn-primitives/slot";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { Platform, Text as RNText, type Role, View, type ViewProps } from "react-native";
import { cn } from "@/lib/utils";
import { HEADING_FONT_SCALE, MAX_FONT_SCALE } from "@/theme/a11y";

// From React Native Reusables (#12, TD-9), adapted: text follows the OS font
// size up to MAX_FONT_SCALE, headings less (HEADING_FONT_SCALE), and no
// variant shrinks at a web breakpoint.
// The type is the designers' wireframe's (ADR-052): Bricolage Grotesque Bold
// draws a screen's and a section's heading, DM Sans everything else. A weight
// is a family of its own (src/theme/fonts.ts), so a variant names one family
// and never a weight beside it.
const textVariants = cva(
  cn("font-sans text-body text-foreground", Platform.select({ web: "select-text" })),
  {
    variants: {
      variant: {
        default: "",
        h1: "font-heading text-h1",
        h2: "font-heading text-h2",
        h3: "font-heading text-title",
        h4: "font-bold text-control",
        // A heading inside a card or a dialog, or over an open row of Settings (#511).
        title: "font-heading text-title",
        // The heading of a group of options or of rows: small, bold, in capitals.
        group: "font-bold text-group uppercase text-muted-foreground",
        // A question over its options, or what a card of options is about.
        question: "font-bold text-option",
        // What a slider stands at.
        value: "font-bold text-value",
        // A field's label, a chip's words, a short tag.
        small: "text-label",
        muted: "text-small text-muted-foreground",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

type TextVariantProps = VariantProps<typeof textVariants>;
type TextVariant = NonNullable<TextVariantProps["variant"]>;

const ROLE: Partial<Record<TextVariant, Role>> = {
  h1: "heading",
  h2: "heading",
  h3: "heading",
  h4: "heading",
  title: "heading",
};

const ARIA_LEVEL: Partial<Record<TextVariant, string>> = {
  h1: "1",
  h2: "2",
  h3: "3",
  h4: "4",
  title: "4",
};

const FONT_SCALE: Partial<Record<TextVariant, number>> = HEADING_FONT_SCALE;

/** The text classes a parent (a Button, a Card) wants its Text children to take. */
const TextClassContext = React.createContext<string | undefined>(undefined);

type TextProps = React.ComponentProps<typeof RNText> &
  React.RefAttributes<RNText> &
  TextVariantProps & {
    asChild?: boolean;
    /** Its words never break in the middle, as a heading's never do: an option's, in its narrow pill. */
    wholeWords?: boolean;
  };

/**
 * What shrinks to its line has no line height. An iPhone fits the height too,
 * and a line height stays while the letters shrink: with a rounding hair too
 * little room for it no size fits, and a party's name was drawn at 4 points
 * (27/12/2026, the largest text). Where it fits, the smaller letters would
 * stand at the foot of the line.
 */
const NO_LINE_HEIGHT = { lineHeight: undefined };

function Text({
  className,
  asChild = false,
  wholeWords = false,
  variant = "default",
  ...props
}: TextProps) {
  const textClass = React.useContext(TextClassContext);
  const drawn = cn(textVariants({ variant }), textClass);
  const own = {
    role: variant ? ROLE[variant] : undefined,
    "aria-level": variant ? ARIA_LEVEL[variant] : undefined,
    maxFontSizeMultiplier: (variant && FONT_SCALE[variant]) ?? MAX_FONT_SCALE,
    ...props,
  };
  // asChild takes an element, so plain words are never one.
  if ((wholeWords || own.role === "heading") && ofPlainWords(own)) {
    return <WholeWords drawn={drawn} className={className} {...own} />;
  }
  const Component = asChild ? Slot : RNText;
  return (
    <Component
      className={cn(drawn, className)}
      {...own}
      style={own.adjustsFontSizeToFit ? [own.style, NO_LINE_HEIGHT] : own.style}
    />
  );
}

/**
 * Plain words, whose lines are left to Text: not on the web, where text keeps
 * one size, nor where the caller sets the lines, the size or the style, reads
 * the layout or makes the text pressable.
 */
function ofPlainWords(props: TextProps): props is TextProps & { children: string } {
  return (
    Platform.OS !== "web" &&
    typeof props.children === "string" &&
    props.numberOfLines === undefined &&
    props.adjustsFontSizeToFit === undefined &&
    props.onTextLayout === undefined &&
    props.onPress === undefined &&
    props.onLongPress === undefined &&
    props.style === undefined
  );
}

type PlainWordsProps = TextProps & { children: string; drawn: string };

/**
 * Words that never break in the middle: a heading's (#467, #757), and an
 * option's, whose long word may be wider than its pill. It is one text
 * while the phone breaks its lines between words or after a hyphen, and is
 * drawn again as Words once a line ends inside a word. Either phone breaks a
 * word wider than the line anywhere in it, and Android never breaks after a
 * hyphen while hyphenation is off, React Native's default (Minikin leaves
 * hyphens to hyphenation): "Ihmiset Kumpa-so" over "velluksessa".
 */
function WholeWords({ drawn, className, ...props }: PlainWordsProps) {
  // The words the phone broke inside one. Other words, as in another
  // language, are one text again until their own lines say otherwise.
  const [broken, setBroken] = React.useState<string>();
  const words = props.children;
  if (broken === words) return <Words drawn={drawn} className={className} {...props} />;
  return (
    <RNText
      className={cn(drawn, className)}
      {...props}
      onTextLayout={({ nativeEvent }) => {
        if (breaksInWord(nativeEvent.lines)) setBroken(words);
      }}
    />
  );
}

/**
 * Whether a line other than the last ends inside a word: not at a space, nor
 * after a hyphen. Both phones give each line with the space it ends at.
 */
function breaksInWord(lines: ReadonlyArray<{ text: string }>): boolean {
  return lines.slice(0, -1).some(({ text }) => !/[\s-]$/.test(text));
}

/**
 * Where Words breaks: after a space, and after a hyphen inside a word
 * ("Kumpa-|sovelluksessa"), unless a digit follows. Never at a no-break space.
 */
const BREAK = /(?<= )(?=[^ ])|(?<=[^\s-]-)(?=[^\s\d-])/;

/** A class that draws the words rather than the box they stand in. */
const WORD_CLASS =
  /^(?:[\w-]+:)*!?(?:text-|font-|tracking-|leading-|italic$|not-italic$|uppercase$|lowercase$|capitalize$|normal-case$|underline$|line-through$|no-underline$)/;

/** Words drawn centred or at the end keep their lines so. */
function alignment(classes: string): string | undefined {
  if (/(?:^| )text-center(?: |$)/.test(classes)) return "justify-center";
  if (/(?:^| )text-(?:right|end)(?: |$)/.test(classes)) return "justify-end";
  return undefined;
}

/**
 * A text as its words. Each word, and each part of a hyphenated word up to
 * its hyphen, is a line of its own, so the text breaks only between them; one
 * wider than the text even alone shrinks to fit, #467's fallback. The box
 * takes the caller's layout and speaks a heading whole; an option's words are
 * said by its control. Its words take the classes that draw text.
 */
function Words({
  children,
  className,
  drawn,
  maxFontSizeMultiplier,
  allowFontScaling,
  ...props
}: PlainWordsProps) {
  // The box takes what the caller gave the text: its layout, its
  // accessibility and its ref, a host view as the text was, which a screen
  // reader's focus is sent to (focusOnMount). A view ignores a text's own props.
  const box = props as ViewProps & React.RefAttributes<View>;
  const classes = className?.split(/\s+/) ?? [];
  const wordClass = cn(
    drawn,
    classes.filter((utility) => WORD_CLASS.test(utility)),
  );
  const boxClass = classes.filter((utility) => !WORD_CLASS.test(utility));
  let offset = 0;
  return (
    <View
      {...(props.role === "heading" && { accessible: true, accessibilityLabel: children })}
      className={cn("flex-row flex-wrap", alignment(cn(drawn, className)), boxClass)}
      {...box}
    >
      {children
        .trim()
        .split(BREAK)
        .map((word) => {
          const key = offset;
          offset += word.length;
          return (
            <RNText
              key={key}
              className={wordClass}
              style={NO_LINE_HEIGHT}
              numberOfLines={1}
              adjustsFontSizeToFit
              maxFontSizeMultiplier={maxFontSizeMultiplier}
              allowFontScaling={allowFontScaling}
            >
              {word}
            </RNText>
          );
        })}
    </View>
  );
}

export { Text, TextClassContext };
