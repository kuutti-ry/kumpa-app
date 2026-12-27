import LockKeyhole from "lucide-react-native/icons/lock-keyhole";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { inReview, reviewApiUrl } from "@/lib/api-url";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";
import { useSession } from "../session";

/**
 * Whether this build's phone carries the lock: only where the build names a
 * test environment, and not on a phone already turned to it, where the notice
 * stands instead.
 */
export const reviewLockOffered = (): boolean => reviewApiUrl() !== null && !inReview();

/**
 * The lock in the top corner of the signed-out screens (#560, ADR-081): the
 * way in for a store's reviewer, who has no Finnish bank. Labelled for what
 * it is, and it opens a screen that says so in full, so that nothing of it
 * is hidden from anybody. It draws its own row, at the row's end.
 *
 * Only where nobody is signed in, whatever screen draws it: the sign-in
 * link opens the bank's screen on a signed-in phone too, and a phone turned
 * over a session would come back to it with what a signed-out phone forgets
 * (the app's lock) already gone. Nor while a sign-in is under way (#870): the
 * session it ends in would stay behind the turn, alive. A link can put
 * another of these screens over the one that says "Signing you in…".
 */
export function ReviewLock({ onOpen }: { onOpen: () => void }) {
  const { t } = useT();
  const tap = useHapticTap();
  const { status, signingIn } = useSession();
  if (status !== "signed-out" || signingIn || !reviewLockOffered()) return null;
  return (
    <View className="flex-row justify-end">
      <Button
        variant="ghost"
        size="icon"
        accessibilityLabel={t("signIn.review.open")}
        onPress={() => {
          tap();
          onOpen();
        }}
      >
        <Icon as={LockKeyhole} />
      </Button>
    </View>
  );
}
