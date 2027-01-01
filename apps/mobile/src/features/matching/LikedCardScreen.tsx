import type { SentLikeCard } from "@kuutti/schema";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SightProvider, useSightScroll } from "@/components/InSight";
import { LoadFailed } from "@/components/LoadFailed";
import { ScreenHeader } from "@/components/ScreenHeader";
import { Text } from "@/components/ui/text";
import { photoRefusalKey } from "@/features/media";
import { ProfileButton, ProfileCardView } from "@/features/profile";
import { codeOf, statusOf } from "@/lib/api";
import { useT } from "@/lib/locale";
import { focusOnMount } from "@/theme/a11y";
import { openLike } from "./client";

type State =
  | { status: "loading" }
  | { status: "ready"; answer: SentLikeCard }
  | { status: "failed"; error: unknown };

/**
 * The card of somebody the person liked, opened from Your choices (the maintainer,
 * 01/01/2027): to read again. The like is given, so there is nothing to decide and
 * no button over the card; today's is changed in the queue, by Undo. Block and
 * report are beside the name as on any card. Somebody the list leaves out meanwhile is
 * gone with no word why.
 */
export function LikedCardScreen({ day, position }: { day: string; position: number }) {
  const { t } = useT();
  const router = useRouter();
  const scroll = useSightScroll();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State>({ status: "loading" });
  const [refused, setRefused] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setState({ status: "loading" });
    openLike(day, position).then(
      (answer) => live && setState({ status: "ready", answer }),
      (error: unknown) => live && setState({ status: "failed", error }),
    );
    return () => {
      live = false;
    };
  }, [day, position, attempt]);

  const said =
    state.status !== "failed"
      ? null
      : statusOf(state.error) === 404
        ? t("queue.gone")
        : codeOf(state.error) === "card_budget_exceeded"
          ? t("errors.card_budget_exceeded")
          : null;

  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScreenHeader title={t("choices.liked")} backLabel={t("stars.card.back")}>
        <ProfileButton />
      </ScreenHeader>
      <ScrollView
        contentContainerClassName="flex-grow gap-[14px] p-[20px]"
        alwaysBounceVertical={false}
        onScroll={scroll.onScroll}
        scrollEventThrottle={scroll.scrollEventThrottle}
      >
        <SightProvider value={scroll.sight}>
          {state.status === "loading" && (
            <Text accessibilityLiveRegion="polite">{t("load.loading")}</Text>
          )}
          {said !== null && (
            <Text ref={focusOnMount} accessibilityLiveRegion="polite">
              {said}
            </Text>
          )}
          {state.status === "failed" && said === null && (
            <LoadFailed error={state.error} onRetry={() => setAttempt((n) => n + 1)} />
          )}
          {state.status === "ready" && (
            <ProfileCardView
              card={state.answer.card}
              distance={state.answer.distance}
              onGone={() => router.back()}
              onRefused={(code) => setRefused(code ?? "")}
            />
          )}
          {refused !== null && (
            <Text variant="muted" accessibilityLiveRegion="polite">
              {t(photoRefusalKey(refused))}
            </Text>
          )}
        </SightProvider>
      </ScrollView>
    </SafeAreaView>
  );
}
