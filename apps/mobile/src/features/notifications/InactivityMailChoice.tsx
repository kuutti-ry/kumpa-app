import type { InactivityMailPreference } from "@kuutti/schema";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { LoadFailed } from "@/components/LoadFailed";
import { Notice } from "@/components/Notice";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";
import { fetchMailPreference, saveMailPreference } from "./client";

type ViewState =
  | { status: "loading" }
  | { status: "failed"; error: unknown }
  | { status: "ready" | "saving" | "refused"; choice: InactivityMailPreference };

/** Settings › E-mail (#196). The choice is available before the person adds an address. */
export function InactivityMailChoice() {
  const { t } = useT();
  const tap = useHapticTap();
  const [view, setView] = useState<ViewState>({ status: "loading" });
  const loading = view.status === "loading";
  useEffect(() => {
    if (!loading) return;
    let live = true;
    fetchMailPreference().then(
      (choice) => live && setView({ status: "ready", choice }),
      (error: unknown) => live && setView({ status: "failed", error }),
    );
    return () => {
      live = false;
    };
  }, [loading]);

  const label = t("account.email.reminder.label");
  if (loading) {
    return <Text accessibilityLiveRegion="polite">{t("load.loading")}</Text>;
  }
  if (view.status === "failed") {
    return (
      <View className="gap-2">
        <Label>{label}</Label>
        <LoadFailed error={view.error} onRetry={() => setView({ status: "loading" })} />
      </View>
    );
  }

  const { choice } = view;
  const busy = view.status === "saving";
  const save = async (enabled: boolean) => {
    if (busy) return;
    tap();
    setView({ status: "saving", choice });
    try {
      setView({ status: "ready", choice: await saveMailPreference(enabled) });
    } catch {
      setView({ status: "refused", choice });
    }
  };
  const hint = t("account.email.reminder.hint", { days: choice.days });
  return (
    <View className="gap-1">
      <View className="min-h-touch flex-row items-center justify-between gap-4">
        <Label disabled={busy} onPress={() => void save(!choice.enabled)}>
          {label}
        </Label>
        <Switch
          accessibilityLabel={label}
          accessibilityHint={hint}
          checked={choice.enabled}
          disabled={busy}
          onCheckedChange={(enabled) => void save(enabled)}
        />
      </View>
      <Text variant="muted">{hint}</Text>
      {view.status === "refused" && <Notice refused words={t("load.failed.press")} />}
    </View>
  );
}
