import type { CardPreviewResponse } from "@kuutti/schema";
import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SightProvider, useSightScroll } from "@/components/InSight";
import { LoadFailed } from "@/components/LoadFailed";
import { ScreenHeader } from "@/components/ScreenHeader";
import { Text } from "@/components/ui/text";
import { photoRefusalKey } from "@/features/media";
import { useT } from "@/lib/locale";
import { fetchCardPreview } from "./client";
import { completenessText } from "./keys";
import { type Lack, readLacks } from "./lacks";
import { ProfileCardView } from "./ProfileCardView";
import { photosWaiting } from "./photos-waiting";

type State =
  | { status: "loading" }
  | { status: "error"; error: unknown }
  | { status: "ready"; preview: CardPreviewResponse; lacks: readonly Lack[]; inReview: boolean };

/**
 * The owner looking at their own card (#47): built the way a queue builds it,
 * nothing recorded. What it still needs stands above it, as on the profile, and
 * a card can be called what others see only once nothing is missing (#581).
 */
export function CardPreviewScreen() {
  const { t } = useT();
  const [state, setState] = useState<State>({ status: "loading" });
  // A photo URL the API refused (the day's budget, #52): said under the card, never a
  // silent gap; anything else is a photo not shown, never an upload (#235).
  const [refusal, setRefusal] = useState<string | null>(null);
  // Bumped by "Try again": the read runs again.
  const [attempt, setAttempt] = useState(0);
  // The card's photos further down are asked for as they scroll into sight (ADR-008).
  const scroll = useSightScroll();
  useEffect(() => {
    let live = true;
    setState({ status: "loading" });
    fetchCardPreview()
      .then(async (preview) => {
        // The card's own answer leaves out what onboarding alone used to ask (#922).
        const lacks = await readLacks().catch(() => preview.completeness.missing);
        const inReview = await photosWaiting(lacks);
        if (live) setState({ status: "ready", preview, lacks, inReview });
      })
      .catch((error: unknown) => live && setState({ status: "error", error }));
    return () => {
      live = false;
    };
  }, [attempt]);
  const preview = state.status === "ready" ? state.preview : null;
  const lacks = state.status === "ready" ? state.lacks : [];

  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScreenHeader title={t("profile.card.title")} backLabel={t("profile.card.back")} />
      <ScrollView
        contentContainerClassName="flex-grow gap-4 p-[20px]"
        alwaysBounceVertical={false}
        onScroll={scroll.onScroll}
        scrollEventThrottle={scroll.scrollEventThrottle}
      >
        <SightProvider value={scroll.sight}>
          {state.status === "loading" && (
            <Text accessibilityLiveRegion="polite">{t("load.loading")}</Text>
          )}
          {state.status === "error" && (
            <LoadFailed error={state.error} onRetry={() => setAttempt((n) => n + 1)} />
          )}
          {lacks.length > 0 && (
            <View className="gap-1">
              <Text variant="small">{t("profile.completeness.title")}</Text>
              {lacks.map((item) => (
                <Text key={item} variant="muted">
                  {completenessText(t, item, state.status === "ready" && state.inReview)}
                </Text>
              ))}
            </View>
          )}
          {preview?.card && lacks.length === 0 && <Text>{t("profile.card.explain")}</Text>}
          {preview?.card && (
            <ProfileCardView
              card={preview.card}
              onRefused={(code) => setRefusal(code ?? "unknown")}
            />
          )}
          {refusal !== null && (
            <Text variant="muted" accessibilityLiveRegion="polite">
              {t(photoRefusalKey(refusal))}
            </Text>
          )}
        </SightProvider>
      </ScrollView>
    </SafeAreaView>
  );
}
