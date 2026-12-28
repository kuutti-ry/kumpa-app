import type * as React from "react";
import { Platform, TextInput } from "react-native";
import { cn } from "@/lib/utils";
import { MAX_FONT_SCALE } from "@/theme/a11y";

// From React Native Reusables (#12), adapted: a minimum height instead of a
// fixed one (scaled text is never clipped), and a label the type insists on,
// since a placeholder is not one. The wireframe's field (ADR-052): white in a
// pale line, in the ink's while it is typed into, its value semibold. The pale
// line is below 3:1 and carries nothing: the label over a field names it and
// the high-contrast sets draw the line in full.
// A field has no line height: an iPhone sets a field's letters at the foot of
// the line it is given, so a name sat 10 pt low in its box. One of several
// lines is in the regular, as text is; its padding fills the least height round
// one line, so a first line stands in the middle too, and it grows with its
// words, so nothing inside it scrolls (the chat's composer, which stops growing,
// says otherwise itself). The placeholder is in the regular too: it is drawn in
// its field's own font, so the weight goes by whether anything is typed.
// Read-only is drawn as a disabled Button is (#467): a dashed outline and the
// text in --muted-foreground, never faded below the set's contrast. Solid is
// said for the same reason as there (#548): on Android the dash outlives its class.
// No numberOfLines either: a field that grows stops at it, and hides the line being typed.
type InputProps = Omit<
  React.ComponentProps<typeof TextInput>,
  "accessibilityLabel" | "numberOfLines"
> &
  React.RefAttributes<TextInput> & { accessibilityLabel: string };

function Input({ className, ...props }: InputProps) {
  return (
    <TextInput
      className={cn(
        "min-h-[51px] w-full min-w-0 rounded-[12px] border-2 border-solid border-border bg-card px-[14px] text-field text-foreground placeholder:text-muted-foreground focus:border-stroke",
        props.multiline ? "py-[13px]" : "py-[8px]",
        props.multiline || props.value === "" ? "font-sans" : "font-semibold",
        props.editable === false && "border-dashed border-input text-muted-foreground",
        Platform.select({
          web: "outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring",
        }),
        className,
      )}
      maxFontSizeMultiplier={MAX_FONT_SCALE}
      scrollEnabled={!props.multiline}
      textAlignVertical={props.multiline ? "top" : "center"}
      {...props}
    />
  );
}

export { Input };
