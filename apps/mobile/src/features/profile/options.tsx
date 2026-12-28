import { type ReactNode, type Ref, useState } from "react";
import { View } from "react-native";
import { type Row, RowGroup } from "@/components/RowGroup";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/locale";
import { useRevealPart } from "@/lib/reveal";
import { focusOnMount } from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";

/** How many of a long list's options stand at first, and how many more each "Show more" brings. */
export const BATCH = 10;

/** A list a screen holds stands whole: politics' eleven answers and the thirteen star signs (#239). */
const WHOLE_UP_TO = 13;

/**
 * The options of a list in sight: its first ones, the most common (the
 * registry's order), and wherever they stand those `kept`: the chosen, and what
 * was pressed on this visit, which taken back would vanish from under the
 * finger and a screen reader's focus, with no way to undo it (#239).
 */
export const inSight = (
  options: readonly string[],
  upTo: number,
  kept: readonly string[],
): readonly string[] =>
  options.length <= WHOLE_UP_TO
    ? options
    : options.filter((option, at) => at < upTo || kept.includes(option));

export function Pills({
  oneOf,
  children,
}: {
  /** The question's name, where one answer stands: its radios are heard as a group. */
  oneOf?: string;
  children: ReactNode;
}) {
  return (
    <View
      accessibilityRole={oneOf === undefined ? undefined : "radiogroup"}
      accessibilityLabel={oneOf}
      className="flex-row flex-wrap gap-[8px]"
    >
      {children}
    </View>
  );
}

/**
 * A question's options as pills, a long list a batch at a time (the
 * maintainer, 28/12/2026: "no search bars anywhere, chips … first the most
 * populous, then next batch with "show more""): the button stands after them
 * until the list ends, and takes a screen reader on to the first option it
 * brought.
 */
export function OptionPills({
  options,
  kept,
  oneOf,
  lead,
  draw,
}: {
  options: readonly string[];
  kept: readonly string[];
  oneOf?: string;
  /** An option of its own kind, before the list's. */
  lead?: ReactNode;
  draw: (option: string, ref?: Ref<View>) => ReactNode;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  const [upTo, setUpTo] = useState(BATCH);
  const [brought, setBrought] = useState<string | null>(null);
  const shown = inSight(options, upTo, kept);
  const next = options.findIndex((option) => !shown.includes(option));
  return (
    <>
      <Pills oneOf={oneOf}>
        {lead}
        {shown.map((option) => draw(option, option === brought ? focusOnMount : undefined))}
      </Pills>
      {next >= 0 && (
        <Button
          variant="link"
          className="self-center"
          onPress={() => {
            tap();
            setBrought(options[next] ?? null);
            setUpTo(next + BATCH);
          }}
        >
          {t("profile.options.more")}
        </Button>
      )}
    </>
  );
}

type Fold = Pick<Row, "key" | "title" | "summary" | "needed"> & { panel: ReactNode };

/**
 * Answers behind rows that open one at a time (the maintainer, 28/12/2026): the
 * hobbies in their seven parts, the guilds of the University of Helsinki by
 * faculty, and the height among the profile's other questions. Every row is
 * closed at first and says what is chosen in it; opening one closes the one
 * open, and the page brings the one opened into sight, since what closed over
 * it would take it off the top.
 */
export function Folds({ folds }: { folds: readonly Fold[] }) {
  const tap = useHapticTap();
  const reveal = useRevealPart();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <RowGroup
      rows={folds.map((fold) => ({
        ...fold,
        expanded: fold.key === open,
        onPress: () => {
          tap();
          setOpen(fold.key === open ? null : fold.key);
        },
        onOpened: ({ wrapper }) => reveal?.(wrapper),
      }))}
    />
  );
}
