import type { PlainMessageKey } from "@kuutti/i18n";
import type { LikeAnchor, LikedPart, LikedVoice, QueueChoice, QueueReason } from "@kuutti/schema";
import { useFocusEffect, useRouter } from "expo-router";
import Undo2 from "lucide-react-native/icons/undo-2";
import { type Ref, useCallback, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SightProvider, useSightScroll } from "@/components/InSight";
import { LoadFailed } from "@/components/LoadFailed";
import { sayOnIos, useSpokenOnIos } from "@/components/Notice";
import { ScreenHeader } from "@/components/ScreenHeader";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { CachedPhoto, OwnPhoto, PhotoImage, photoRefusalKey } from "@/features/media";
import {
  filterLabelKey,
  ProfileButton,
  ProfileCardView,
  partWords,
  SEEK_PATH,
  SeekButton,
} from "@/features/profile";
import { useDecisionButtons } from "@/lib/decision-buttons";
import { useT } from "@/lib/locale";
import { focusOnMount } from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";
import { useReducedMotion } from "@/theme/useReducedMotion";
import { ChoicesButton } from "./ChoicesButton";
import { ANSWERS_A_LIKE, DecisionBar, offersStar, StarButton, UndoAlone } from "./DecisionBar";
import { DECISION_ICONS } from "./faceButtons";
import { MatchPop } from "./MatchPop";
import { ShortPool } from "./ShortPool";
import { type QueueCard, useQueue } from "./useQueue";

/**
 * Why a card is in the queue, in words (TD-12): the label every card carries,
 * never a score. A relaxed card says the deal-breaker it came in by instead,
 * which the database holds it to (queue_entry' check, #581).
 */
const REASON: Readonly<Record<Exclude<QueueReason, "relaxed">, PlainMessageKey>> = {
  matches_filters: "queue.reason.matches_filters",
  liked_you: "queue.reason.liked_you",
  seen_before: "queue.reason.seen_before",
  fish: "queue.reason.fish",
};

/** The line above a card Undo brought back, by the decision it holds (ADR-034 §5). */
const REVISIT: Readonly<Record<QueueChoice, PlainMessageKey>> = {
  like: "queue.revisit.like",
  pass: "queue.revisit.pass",
  skip: "queue.revisit.skip",
  fish: "queue.revisit.fish",
};

/** A card's place in the day's queue: where a pick of its part is kept (#463). */
const placeOf = ({ day, entry }: QueueCard) => `${day}/${entry.position}`;

/** The decisions that may name a part of the card (#463, ADR-077): a pass or Later names none. */
const NAMES_A_PART: ReadonlySet<QueueChoice> = new Set(["like", "fish"]);

/**
 * The queue (#379, #502, ADR-034, ADR-062): one card at a time through the card
 * others see (#47), with why it is there above it, and Block or report on it
 * (ADR-030 §11), as far as the person likes, to the end of who fits them. The
 * decisions are buttons over the card's end, never a swipe (`DecisionBar`):
 * Pass, Later and Like, each a round button with its icon and its word, no red
 * and green; the shooting star is on the first photo's corner (`StarButton`). The star, the fish until #681 (#378) and a flower
 * until 01/01/2027, is a like with a mark, on a card that answers nobody's like,
 * while one can go today and on the card that holds it (#475): once the week's
 * is sent it is left out, as on a liked-you card, and nothing says when the next
 * comes, which is Monday's (the maintainer's of 29/10/2026). Later moves on,
 * costs nobody anything (ADR-062 §3) and puts the person on the Later list
 * (#681, ADR-064): the first there says that only the person sees it, and at
 * the most the list may hold a line says the card comes back another day. Over
 * the card, beside why it is there, stands how many of the day's likes are left
 * (#524; the maintainer, 01/01/2027). The buttons float over the card, which
 * scrolls under them and whose end scrolls clear (#681). Undo in the header
 * brings the last card back, and the button whose choice stands carries a check
 * until another is pressed, since Undo alone takes nothing back. Where they sit
 * is the person's (#82), Undo too in one-handed mode. In the header's corner is
 * the person's own photo, the way to their profile, and left of it the way to
 * What you seek, but on a card of the Later list. A like that makes a match
 * says so and leads to the
 * conversation; one refused over the conversations waiting says how many, and
 * the card stays (ADR-062 §5). The match is a hello (`MatchPop`), with the
 * same two ways on. The queue's
 * end says so, with no count and nothing about tomorrow, which in a thin set
 * would be false for a month; then the way to Your choices while it shows
 * somebody, what may be relaxed for today (#99, ADR-042), and one plain way
 * into What you seek, the same words for everybody (ADR-062 §11). Each relaxed
 * card says the deal-breaker it came in by and undoes it in one tap, and every
 * card names the person's deal-breakers its person did not answer.
 *
 * Given `star`, the id of one on the Later list, the screen is that one card,
 * and what comes after it is the way back to the list.
 *
 * A like or a star may name one part of the card (#463, ADR-077, the
 * maintainer's of 26/11/2026): a tap on a photo, an answered prompt, the bio
 * or a shared answer picks it, a second tap takes it back, and a line floating
 * over the buttons says what the like names, with Clear; Like and the star
 * say it too, as their hint. The pick stays with the card's place, so a card
 * Undo brings back has it still; one the API finds gone from the card is
 * cleared, with a line that says so. A card that answers somebody's like says
 * the part that like named, a photo with a small copy of the reader's own.
 *
 * As a card, the end or a match takes the place of what had the focus, the
 * screen reader is taken to its first line, and from a card of the Later list
 * that is gone, to the way back (#581); a notice is spoken where it appears,
 * under the header, in sight however far the card was scrolled.
 */
export function QueueScreen({ star }: { star?: string }) {
  const { t } = useT();
  const router = useRouter();
  const tap = useHapticTap();
  const queue = useQueue(star);
  const { view, current, notice, match } = queue;
  // A photo URL the API refused (the day's photos, #52), for the card it was
  // refused on, by its day and place: a new day's card there starts without it.
  const [refused, setRefused] = useState<{ day: string; position: number; code: string } | null>(
    null,
  );

  // The conversation is pushed over the queue, which stays mounted under it:
  // the match stays in front of the next card until the queue is in sight
  // again, so that card is neither shown nor reported seen meanwhile (ADR-034 §2).
  const away = useRef(false);
  const { closeMatch } = queue;
  useFocusEffect(
    useCallback(() => {
      if (!away.current) return;
      away.current = false;
      closeMatch();
    }, [closeMatch]),
  );

  const words =
    notice === null
      ? null
      : typeof notice === "string"
        ? t(notice)
        : t("queue.yourTurn.refused", notice);
  useSpokenOnIos(words);
  // A read past the last card takes the place of the button the focus was on: iOS
  // has no live region for the line to speak through.
  useSpokenOnIos(queue.readingOn ? t("load.loading") : null);

  const entries = view.status === "ready" ? view.queue.entries : undefined;
  const entry = current?.entry;
  // The card the last like or fish went to: the one a match is with, for the
  // try's hello, which shows its person beside the reader.
  const [liked, setLiked] = useState<QueueCard | null>(null);
  // The part each card's like will name, by its place in the day's queue (#463).
  const [picks, setPicks] = useState<Readonly<Record<string, LikeAnchor>>>({});
  const pick = (place: string, anchor: LikeAnchor | null) =>
    setPicks(({ [place]: _, ...others }) => (anchor ? { ...others, [place]: anchor } : others));
  const picked = current ? (picks[placeOf(current)] ?? null) : null;
  // The voice answer comes under a key of its own (ADR-086), for the apps built before it.
  const likedYour = current?.entry.likedYour ?? current?.entry.likedYourVoice;
  // The starred card whose star the reader is taking back: the three decisions are there again.
  const [reopened, setReopened] = useState<string | null>(null);
  const starStands = current?.entry.decision === "fish" && reopened !== placeOf(current);
  const takeBack = () => {
    tap();
    if (current) setReopened(placeOf(current));
    // The line over the card changes, and the button that was pressed is gone.
    sayOnIos(t("queue.revisit.fishBack"));
  };

  const choose = (card: QueueCard, decision: QueueChoice) => {
    // Any other decision is the card's own once the API has it, and refused, the three stay.
    if (decision === "fish") setReopened(null);
    tap();
    if (decision === "like" || decision === "fish") setLiked(card);
    const place = placeOf(card);
    const anchor = NAMES_A_PART.has(decision) ? (picks[place] ?? null) : null;
    void queue.choose(card, decision, anchor).then((refused) => {
      // The part has left the card since it was read: the pick goes with it.
      if (refused === "anchor_not_on_card") pick(place, null);
    });
  };
  // A match is a hello. Read here, long before a match, so the setting is
  // known when the hello mounts.
  const still = useReducedMotion();
  const hello = match !== null ? liked?.entry.card : undefined;
  const helloPhoto = hello?.photos[0];

  // Where the decision buttons sit (#82): for the right hand or the left,
  // and one-handed in a column on that side with Undo among them.
  const { settings: placement } = useDecisionButtons();
  // The floating bar's height, which the card's end scrolls clear of (#681).
  const [barHeight, setBarHeight] = useState(0);
  // A card's photos further down are asked for as they scroll into sight (ADR-008).
  const scroll = useSightScroll();
  const undo = queue.canUndo
    ? () => {
        tap();
        queue.undo();
      }
    : undefined;
  // The decisions over a card, or one-handed Undo alone once none is left.
  const floating =
    match === null &&
    ((current && view.status === "ready") ||
      (!current && placement.oneHanded && undo !== undefined));
  const backToStars = (ref?: Ref<View>) => (
    <Button
      ref={ref}
      variant="outline"
      onPress={() => {
        tap();
        router.back();
      }}
    >
      {t("stars.card.back")}
    </Button>
  );

  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScreenHeader
        title={t(star ? "stars.title" : "queue.title")}
        backLabel={t(star ? "stars.card.back" : "queue.back")}
      >
        {/* Its icon alone: the title and the person's photo have the rest of the line. */}
        {!placement.oneHanded && undo && (
          <Button
            variant="outline"
            size="icon"
            accessibilityLabel={t("queue.undo.label")}
            onPress={undo}
          >
            <Icon as={Undo2} />
          </Button>
        )}
        {!star && <SeekButton />}
        <ProfileButton />
      </ScreenHeader>
      {words !== null && (
        <Text accessibilityLiveRegion="polite" className="px-[20px] pt-4">
          {words}
        </Text>
      )}
      <View className="flex-1">
        {/* Keyed by the card, so each one starts at its top. */}
        <ScrollView
          key={match ?? entry?.position ?? "queue"}
          contentContainerClassName="flex-grow gap-[14px] p-[20px]"
          alwaysBounceVertical={false}
          onScroll={scroll.onScroll}
          scrollEventThrottle={scroll.scrollEventThrottle}
        >
          <SightProvider value={scroll.sight}>
            {view.status === "loading" && (
              <Text accessibilityLiveRegion="polite">{t("load.loading")}</Text>
            )}
            {view.status === "failed" && <LoadFailed error={view.error} onRetry={queue.retry} />}
            {view.status === "budget" && (
              <Text ref={focusOnMount} accessibilityLiveRegion="polite">
                {t("errors.card_budget_exceeded")}
              </Text>
            )}
            {view.status === "gone" && (
              <>
                <Text ref={focusOnMount} accessibilityLiveRegion="polite">
                  {t("queue.gone")}
                </Text>
                {backToStars()}
              </>
            )}
            {entries === null && <Text ref={focusOnMount}>{t("queue.none")}</Text>}
            {match !== null && (
              <View className="gap-4">
                {hello ? (
                  <MatchPop
                    name={hello.displayName}
                    still={still}
                    you={<OwnPhoto label={t("queue.hello.you")} />}
                    them={
                      helloPhoto && (
                        <CachedPhoto
                          id={helloPhoto.id}
                          variant="card"
                          blurhash={helloPhoto.blurhash}
                          style={{ width: "100%", height: "100%" }}
                        />
                      )
                    }
                  />
                ) : (
                  <Text ref={focusOnMount} variant="h2" accessibilityLiveRegion="polite">
                    {t("queue.match.title")}
                  </Text>
                )}
                <Button
                  size={hello ? "lg" : "default"}
                  onPress={() => {
                    tap();
                    if (star) {
                      // Decided, the card of the Later list has nothing left to come back to.
                      router.replace(`/chats/${match}`);
                      return;
                    }
                    away.current = true;
                    router.push(`/chats/${match}`);
                  }}
                >
                  {t(hello ? "queue.hello.open" : "queue.match.open")}
                </Button>
                {star ? (
                  backToStars()
                ) : (
                  <Button
                    variant="outline"
                    onPress={() => {
                      tap();
                      queue.closeMatch();
                    }}
                  >
                    {t("queue.match.continue")}
                  </Button>
                )}
              </View>
            )}
            {match === null && current && (
              <View className="gap-3">
                <View className="flex-row flex-wrap items-center gap-2">
                  <Text
                    ref={focusOnMount}
                    variant="small"
                    className="rounded-full bg-secondary px-3 py-1 text-secondary-foreground"
                  >
                    {current.entry.relaxedField
                      ? t("queue.reason.relaxedField", {
                          field: t(filterLabelKey(current.entry.relaxedField)),
                        })
                      : t(REASON[current.entry.reason as Exclude<QueueReason, "relaxed">])}
                  </Text>
                  {/* A plain fact, the same at ten as at one: no colour, no motion, and nothing announces it after a decision (#524). */}
                  {view.status === "ready" && (
                    <Text
                      variant="small"
                      className="shrink rounded-full bg-secondary px-3 py-1 text-secondary-foreground"
                    >
                      {t("queue.likesLeft", { likes: view.queue.likesLeft })}
                    </Text>
                  )}
                </View>
                {ANSWERS_A_LIKE.has(current.entry.reason) && likedYour && (
                  <LikedYour part={likedYour} />
                )}
                {(current.entry.notAnswered ?? []).map((field) => (
                  <Text key={field} variant="muted">
                    {t("queue.notAnswered", { field: t(filterLabelKey(field)) })}
                  </Text>
                ))}
                {current.entry.relaxedField && current.entry.decision === null && (
                  <Button
                    variant="ghost"
                    className="self-start"
                    disabled={queue.busy}
                    accessibilityLabel={t("queue.relaxed.undo", {
                      field: t(filterLabelKey(current.entry.relaxedField)),
                    })}
                    onPress={() => {
                      tap();
                      const field = current.entry.relaxedField;
                      if (field) void queue.unrelax(current.day, field);
                    }}
                  >
                    {t("queue.relaxed.undo", {
                      field: t(filterLabelKey(current.entry.relaxedField)),
                    })}
                  </Button>
                )}
                {current.entry.decision !== null && (
                  <Text accessibilityLiveRegion="polite">
                    {t(
                      current.entry.decision === "fish" && !starStands
                        ? "queue.revisit.fishBack"
                        : REVISIT[current.entry.decision],
                    )}
                  </Text>
                )}
                <ProfileCardView
                  card={current.entry.card}
                  distance={current.entry.distance}
                  // No block or report while a decision is on its way: one finishing
                  // after the next card took this one's place would never take the
                  // blocked person off, and Undo would bring them back (ADR-030 §11).
                  onGone={
                    queue.busy ? undefined : () => queue.drop(current.day, current.entry.position)
                  }
                  onRefused={(code) =>
                    setRefused({
                      day: current.day,
                      position: current.entry.position,
                      code: code ?? "",
                    })
                  }
                  action={
                    view.status === "ready" &&
                    offersStar(current, view.queue.fishToSend, view.queue.likesLeft) && (
                      <StarButton
                        sent={starStands}
                        busy={queue.busy}
                        anchor={picked}
                        onPress={starStands ? takeBack : () => choose(current, "fish")}
                      />
                    )
                  }
                  picking={{ anchor: picked, onPick: (anchor) => pick(placeOf(current), anchor) }}
                />
                {refused?.day === current.day && refused.position === current.entry.position && (
                  <Text variant="muted" accessibilityLiveRegion="polite">
                    {t(photoRefusalKey(refused.code))}
                  </Text>
                )}
              </View>
            )}
            {/* A card of the Later list, decided or blocked: the way back is all that stands, and the reader is taken to it (#581). */}
            {star &&
              match === null &&
              !entry &&
              entries &&
              view.status === "ready" &&
              backToStars(focusOnMount)}
            {/* The queue's end (ADR-062 §11): the line the reader is taken to, the way into Your choices while it shows somebody (#681), what may be relaxed for today (#99, ADR-042), and the same way into What you seek for everybody. */}
            {!star && match === null && !entry && entries && view.status === "ready" && (
              <>
                <Text ref={focusOnMount}>{t("queue.done")}</Text>
                <ChoicesButton replace />
                <ShortPool
                  day={view.queue.day}
                  busy={queue.busy}
                  onRelax={(relaxation) => queue.relax(view.queue.day, relaxation)}
                  onUndo={(field) => queue.unrelax(view.queue.day, field)}
                />
                <Button
                  variant="outline"
                  onPress={() => {
                    tap();
                    router.push(SEEK_PATH);
                  }}
                >
                  {t("profile.seek.title")}
                </Button>
              </>
            )}
            {/* The card's end scrolls clear of the buttons floating over it (#681). */}
            {floating && <View testID="queue-float-room" style={{ height: barHeight }} />}
          </SightProvider>
        </ScrollView>
        {floating && (
          <View
            testID="queue-float"
            pointerEvents="box-none"
            className="absolute bottom-0 left-0 right-0 px-[20px] pb-3"
            onLayout={(event) => setBarHeight(event.nativeEvent.layout.height)}
          >
            {match === null && current && view.status === "ready" ? (
              <DecisionBar
                card={current}
                busy={queue.busy}
                left={placement.hand === "left"}
                oneHanded={placement.oneHanded}
                icons={DECISION_ICONS[placement.style]}
                onUndo={placement.oneHanded ? undo : undefined}
                anchor={picked}
                onClear={() => pick(placeOf(current), null)}
                onChoose={choose}
                onTakeBack={starStands ? takeBack : undefined}
              />
            ) : (
              undo && <UndoAlone left={placement.hand === "left"} onUndo={undo} />
            )}
          </View>
        )}
      </View>
    </SafeAreaView>
  );
}

/**
 * The part of the reader's card that this person's like named (#463, ADR-077),
 * under the card's reason: in words, and a photo with a small copy of the
 * reader's own, heard as one line, the words alone.
 */
function LikedYour({ part }: { part: LikedPart | LikedVoice }) {
  const { t } = useT();
  const words = partWords(t, "queue.likedYour", part);
  return (
    <View
      accessible
      accessibilityLabel={words}
      testID="queue-liked-your"
      className="flex-row items-center gap-3"
    >
      {part.kind === "photo" && (
        <PhotoImage
          id={part.photo.id}
          variant="thumb"
          blurhash={part.photo.blurhash}
          accessibilityLabel={words}
          style={LIKED_THUMB}
        />
      )}
      <Text className="shrink">{words}</Text>
    </View>
  );
}

const LIKED_THUMB = { width: 48, height: 48, borderRadius: 8 } as const;
