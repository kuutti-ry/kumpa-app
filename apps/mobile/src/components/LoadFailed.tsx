import type { PlainMessageKey } from "@kuutti/i18n";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Notice } from "@/components/Notice";
import { UpdateApp } from "@/components/UpdateApp";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { type FailureKind, failureKind } from "@/lib/failure";
import { useT } from "@/lib/locale";

const WHY: Record<FailureKind, PlainMessageKey> = {
  offline: "load.failed.offline",
  server: "load.failed.server",
  outdated: "load.failed.outdated",
  other: "load.failed.other",
};

/**
 * What a screen shows when something did not load: why in words, heard at once,
 * and the way out that fits (#581). Trying again helps when the network or the
 * server failed; an app older than its API needs the newest update instead, and
 * when this build has none, a new install.
 */
export function LoadFailed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useT();
  const kind = failureKind(error);

  return (
    <View className="items-center gap-4">
      <Notice refused words={t(WHY[kind])} className="text-center" />
      {kind === "outdated" ? <UpdateApp /> : <Button onPress={onRetry}>{t("load.retry")}</Button>}
    </View>
  );
}

/** A whole screen while its first read is on its way: the words alone, centred, heard once. */
export function LoadingScreen() {
  const { t } = useT();
  return (
    <SafeAreaView className="flex-1 bg-background">
      <View className="flex-1 items-center justify-center p-[20px]">
        <Text accessibilityLiveRegion="polite">{t("load.loading")}</Text>
      </View>
    </SafeAreaView>
  );
}

/** A whole screen whose first read failed: LoadFailed, centred, over the way past it where there is one. */
export function LoadFailedScreen({
  error,
  onRetry,
  other,
}: {
  error: unknown;
  onRetry: () => void;
  other?: { label: string; onPress: () => void };
}) {
  return (
    <SafeAreaView className="flex-1 bg-background">
      <View className="flex-1 items-center justify-center gap-4 p-[20px]">
        <LoadFailed error={error} onRetry={onRetry} />
        {other && (
          <Button variant="link" onPress={other.onPress}>
            {other.label}
          </Button>
        )}
      </View>
    </SafeAreaView>
  );
}
