import { useRouter } from "expo-router";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";
import { fetchLikes } from "./client";
import { useListed } from "./useListed";
import { useStars } from "./useStars";

/**
 * The way to Your choices (the maintainer, 01/01/2027; the Later list alone until
 * then, #575, #681), on the home screen beside the way to the queue and where the
 * queue ends, only while the Later list or the person's likes show somebody. Its
 * words only: no count. From the queue's end it takes the queue's place, so that
 * the screen's back arrow goes home, as it says.
 */
export function ChoicesButton({ replace = false }: { replace?: boolean }) {
  const { t } = useT();
  const router = useRouter();
  const tap = useHapticTap();
  const later = useStars().view;
  const liked = useListed(fetchLikes).view;
  if (![later, liked].some((view) => view.status === "ready" && view.items.length > 0)) return null;
  return (
    <Button
      variant="outline"
      onPress={() => {
        tap();
        if (replace) router.replace("/stars");
        else router.push("/stars");
      }}
    >
      {t("choices.title")}
    </Button>
  );
}
