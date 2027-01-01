import RefreshCw from "lucide-react-native/icons/refresh-cw";
import { sayAloud } from "@/components/Notice";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";

/**
 * Brings other questions in the place of those on the screen: two arrows in a
 * circle, which people were seen to understand, and the same for the questions
 * answered in writing and the one answered aloud (the maintainer, 01/01/2027).
 */
export function OtherQuestions({
  disabled,
  onOthers,
}: {
  disabled: boolean;
  onOthers: () => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  return (
    <Button
      variant="outline"
      size="icon"
      accessibilityLabel={t("profile.prompts.others")}
      disabled={disabled}
      onPress={() => {
        tap();
        onOthers();
        sayAloud(t("profile.prompts.othersShown"));
      }}
    >
      <Icon as={RefreshCw} strokeWidth={2.5} />
    </Button>
  );
}
