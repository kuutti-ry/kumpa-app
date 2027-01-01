import type { StarredPerson } from "@kuutti/schema";
import { type Href, useFocusEffect, useRouter } from "expo-router";
import ListMinus from "lucide-react-native/icons/list-minus";
import { type ReactNode, useCallback, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LoadFailed } from "@/components/LoadFailed";
import { ScreenHeader } from "@/components/ScreenHeader";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { PhotoImage } from "@/features/media";
import { ProfileButton } from "@/features/profile";
import { useT } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { DECORATIVE, MINIMUM_TARGET } from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";
import { PRESS_FILL } from "@/theme/looks";
import { fetchLikes } from "./client";
import { arrange, type LaterOrder, readLaterOrder } from "./later-order";
import { Silver } from "./Silver";
import { ShootingStar } from "./shooting-star";
import { useListed } from "./useListed";
import { useStars } from "./useStars";

/** Somebody the person chose, as a row: their photo, their name and age, and their card behind it. */
function PersonRow({
  person: { name, age, photo },
  spoken,
  mark,
  first,
  under,
  href,
  children,
}: {
  person: Pick<StarredPerson, "name" | "age" | "photo">;
  /** What a screen reader says for the row, where it carries more than the name and the age. */
  spoken?: string;
  /** At the row's end, inside what is pressed, so at the same place however long the name. */
  mark?: ReactNode;
  /** The first of its part has no line above it. */
  first: boolean;
  /** In small under the name. */
  under?: string;
  href: Href;
  /** What can be done to the row beside opening it. */
  children?: ReactNode;
}) {
  const { t } = useT();
  const router = useRouter();
  const tap = useHapticTap();
  const who = t("profile.card.nameAge", { name, years: age });
  return (
    // The line says which row what stands at its end belongs to (the maintainer, 01/01/2027).
    <View className={cn("flex-row items-center gap-1 py-1", !first && "border-t border-border")}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={spoken ?? who}
        className={cn("flex-1 flex-row items-center gap-3 rounded-[12px] px-2 py-2", PRESS_FILL)}
        style={MINIMUM_TARGET}
        onPress={() => {
          tap();
          router.push(href);
        }}
      >
        {photo ? (
          <PhotoImage
            id={photo.id}
            variant="thumb"
            blurhash={photo.blurhash}
            accessibilityLabel={t("stars.photo.label", { name })}
            style={{ width: 48, height: 48, borderRadius: 24 }}
          />
        ) : (
          // The edge keeps the circle in the high-contrast sets, whose --muted is
          // the background itself (#467).
          <View
            className="size-[48px] rounded-full border-2 border-solid border-stroke bg-muted"
            {...DECORATIVE}
          />
        )}
        <View className="flex-1">
          <Text className="font-semibold">{who}</Text>
          {under !== undefined && (
            <Text variant="small" className="text-muted-foreground">
              {under}
            </Text>
          )}
        </View>
        {mark}
      </Pressable>
      {children}
    </View>
  );
}

/** One of the two lists, under its name; `action` stands on the name's line. */
function Part({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View className="gap-1">
      <View className="min-h-touch flex-row items-center gap-3">
        <Text variant="h2" role="heading" aria-level="2" className="flex-1">
          {title}
        </Text>
        {action}
      </View>
      {children}
    </View>
  );
}

/** That a like went with a star: the card's own star (the maintainer, 01/01/2027). */
const STAR = (
  <View
    className="size-[36px] items-center justify-center rounded-full border-2 border-solid border-stroke bg-silver"
    {...DECORATIVE}
  >
    <Silver />
    {/* In a View of its own: in a browser the metal would lie over the bare icon. */}
    <View>
      <Icon as={ShootingStar} size={20} strokeWidth={2.25} className="text-silver-foreground" />
    </View>
  </View>
);

/**
 * Your choices (the maintainer, 01/01/2027): the people the person left for later
 * and the people they liked, each part under the name its button has on a card,
 * and a part with nobody in it left out. Only the person ever sees it, and
 * nothing counts anybody: no number, and no word why somebody is gone.
 *
 * Later is the Later list (#575, ADR-064, #681), the latest first, or in the
 * person's own order once they have given it one with Kumpa (ADR-064 §6, the
 * maintainer, 26/11/2026), whoever came since at the top and marked as not
 * compared yet. Kumpa's button stands by its name while the list shows two
 * people or more. A row opens the card, with Like, the star and Pass, spending
 * what those spend anywhere else (`QueueScreen`), and its button takes the person
 * off the list, drawn as a list with a minus, never the cross that is Pass's.
 *
 * Liked is the person's own likes for as long as a like waits, whoever was sent a
 * star first and marked with it, then the latest first. It says what the person
 * did and nothing of the other: a pass leaves the row as it is, and a match moves
 * to the conversations. A row opens the card to read, with nothing left to decide.
 */
export function ChoicesScreen() {
  const { t } = useT();
  const router = useRouter();
  const tap = useHapticTap();
  const { view: later, clearFailed, clear, retry: retryLater } = useStars();
  const { view: liked, retry: retryLiked } = useListed(fetchLikes);
  // Read again whenever the list comes to the front, since Kumpa may have changed it.
  const [saved, setSaved] = useState<LaterOrder | null>(null);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      void readLaterOrder().then((read) => {
        if (live) setSaved(read);
      });
      return () => {
        live = false;
      };
    }, []),
  );
  const failed = [later, liked].find((view) => view.status === "failed");
  const laterRows = later.status === "ready" && saved !== null ? arrange(later.items, saved) : null;
  const likes = liked.status === "ready" ? liked.items : null;
  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScreenHeader title={t("choices.title")} backLabel={t("stars.back")}>
        <ProfileButton />
      </ScreenHeader>
      {clearFailed && (
        <Text accessibilityLiveRegion="polite" className="px-[20px] pt-4">
          {t("load.failed.press")}
        </Text>
      )}
      <ScrollView contentContainerClassName="flex-grow gap-6 p-[20px]" alwaysBounceVertical={false}>
        {failed && (
          <LoadFailed
            error={failed.error}
            onRetry={() => {
              if (later.status === "failed") retryLater();
              if (liked.status === "failed") retryLiked();
            }}
          />
        )}
        {!failed && (laterRows === null || likes === null) && (
          <Text accessibilityLiveRegion="polite">{t("load.loading")}</Text>
        )}
        {laterRows?.length === 0 && likes?.length === 0 && <Text>{t("stars.none")}</Text>}
        {laterRows !== null && laterRows.length > 0 && (
          <Part
            title={t("stars.title")}
            action={
              laterRows.length > 1 && (
                <Button
                  variant="outline"
                  accessibilityLabel={t("stars.kumpa.label")}
                  onPress={() => {
                    tap();
                    router.push("/stars/kumpa");
                  }}
                >
                  <Text>{t("stars.kumpa.open")}</Text>
                </Button>
              )
            }
          >
            {laterRows.map(({ person, fresh }, index) => (
              <PersonRow
                key={person.id}
                person={person}
                first={index === 0}
                spoken={
                  // Come since the person put the list in order with Kumpa.
                  fresh
                    ? t("stars.fresh.label", { name: person.name, years: person.age })
                    : undefined
                }
                under={fresh ? t("stars.fresh") : undefined}
                href={`/stars/${person.id}`}
              >
                <Button
                  variant="ghost"
                  size="icon"
                  accessibilityLabel={t("stars.clear.label", { name: person.name })}
                  onPress={() => {
                    tap();
                    void clear(person.id);
                  }}
                >
                  <Icon as={ListMinus} />
                </Button>
              </PersonRow>
            ))}
          </Part>
        )}
        {likes !== null && likes.length > 0 && (
          <Part title={t("choices.liked")}>
            {likes.map((like, index) => (
              <PersonRow
                key={`${like.day}/${like.position}`}
                person={like}
                first={index === 0}
                spoken={
                  like.star
                    ? t("choices.star.label", { name: like.name, years: like.age })
                    : undefined
                }
                mark={like.star && STAR}
                href={`/likes/${like.day}/${like.position}`}
              />
            ))}
          </Part>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
