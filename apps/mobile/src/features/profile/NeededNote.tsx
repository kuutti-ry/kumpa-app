import { NEEDED_MARK } from "@/components/RowGroup";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";

/**
 * The footnote under starred rows and fields (#616): what the star means,
 * which is what onboarding waits for (the maintainer, 01/01/2027). A screen
 * reader hears the words without the star, and each starred item says the same
 * words itself. The profile refuses nothing for a star on an empty answer.
 */
export function NeededNote() {
  const { t } = useT();
  const words = t("profile.needed.hint");
  return (
    <Text variant="muted" accessibilityLabel={words}>
      {NEEDED_MARK.trim()} {words}
    </Text>
  );
}
