import ChevronLeft from "lucide-react-native/icons/chevron-left";
import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { single } from "@/lib/double-tap";
import { useT } from "@/lib/locale";
import { RevealProvider, useReveal } from "@/lib/reveal";
import { cn } from "@/lib/utils";
import { UNSPOKEN } from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";

/** From this text size on, what stands side by side at a step's top and foot stands in lines. */
const STACKED_FROM = 1.35;

/**
 * What stands in the top's line beside where the step stands, in points: the
 * page's two edges, the way back and a gap on each side, then the way past,
 * whose words grow with the text ("Hoppa över" is the longest).
 */
const BESIDE = 2 * 24 + 44 + 2 * 8;
const WAY_PAST = 90;

/** How wide a run's dots are: 7 points each, this step's 18, 5 between two. */
const dotsWidth = (total: number): number => 18 + (total - 1) * (7 + 5);

/** Between a field and the edge of the room it is brought into. */
const SPARE = 16;

/** Where a side of the top has nothing to press, as wide as the way back, so the count stays in the middle. */
const SPACER = <View className="w-touch" />;

const PROGRESS_WORDS = {
  about: "onboarding.aboutProgress",
  seek: "onboarding.seekProgress",
  more: "onboarding.moreProgress",
  words: "onboarding.wordsProgress",
} as const;

type Progress = {
  step: number;
  total: number;
  /**
   * Which run of screens is counted (the maintainer, 28/12/2026): about oneself,
   * whom one looks for, the optional ones, or the photos and one's own words.
   */
  kind: keyof typeof PROGRESS_WORDS;
};

/** A press a step offers: its words, and what a screen reader says where they need more. */
export type Way = {
  label: string;
  spoken?: string;
  disabled?: boolean;
  onPress: () => void;
};

/**
 * Where a step stands, "About you 3 of 6", said where it changes, over a dot for
 * each step: those done and this one, drawn longer, in the button's colour. The
 * words say it all, so the dots are not spoken.
 */
export function StepProgress({ step, total, kind }: Progress) {
  const { t } = useT();
  return (
    <View className="shrink items-center gap-[6px]">
      <Text variant="muted" className="text-center text-caption" accessibilityLiveRegion="polite">
        {t(PROGRESS_WORDS[kind], { step, total })}
      </Text>
      <View className="flex-row gap-[5px]" {...UNSPOKEN}>
        {Array.from({ length: total }, (_, at) => (
          <View
            key={at}
            className={cn(
              "h-[7px] rounded-full",
              at === step - 1 ? "w-[18px]" : "w-[7px]",
              at < step ? "bg-primary" : "bg-border",
            )}
          />
        ))}
      </View>
    </View>
  );
}

/** The way back, the wireframe's: a white block with a chevron. Its label says where it goes. */
export function BackButton({
  label,
  disabled,
  onPress,
}: {
  label: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  const tap = useHapticTap();
  return (
    <Button
      variant="outline"
      size="icon"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={() => {
        tap();
        onPress();
      }}
    >
      <Icon as={ChevronLeft} strokeWidth={3} />
    </Button>
  );
}

/**
 * The foot of a step: the way on over the whole width, always (the maintainer,
 * 28/12/2026), under what is answered so far, and over the other ways.
 */
export function StepFoot({
  onward,
  answered,
  others = [],
}: {
  onward: Way;
  /** "2 of 3 answered", in a line over the button; `needed` where they are not the person's to leave. */
  answered?: { answered: number; total: number; needed?: boolean };
  /** The other ways, links under the button. */
  others?: Way[];
}) {
  const { t } = useT();
  return (
    <View className="gap-[8px]">
      {answered !== undefined && (
        <View className="flex-row flex-wrap items-center justify-between gap-x-[12px]">
          <Text className="font-bold text-option" accessibilityLiveRegion="polite">
            {t("profile.later.progress", answered)}
          </Text>
          {!answered.needed && (
            <Text variant="muted" className="text-caption">
              {t("onboarding.optional", { total: answered.total })}
            </Text>
          )}
        </View>
      )}
      <Button
        size="lg"
        accessibilityLabel={onward.spoken}
        disabled={onward.disabled}
        onPress={single(onward.onPress)}
      >
        {onward.label}
      </Button>
      {others.map((other) => (
        <Button
          key={other.label}
          variant="link"
          className="-mt-[8px]"
          accessibilityLabel={other.spoken}
          disabled={other.disabled}
          onPress={single(other.onPress)}
        >
          {other.label}
        </Button>
      ))}
    </View>
  );
}

/**
 * One step of the way in, laid out as the designers' wireframe draws every one
 * (#863; the maintainer, 27/12/2026): the way back, where the step stands and
 * the way past it in a line at the top, the question and its line of
 * explanation, the answers, and the way on at the foot. The top and the foot
 * stay where they are and the answers scroll between them, only when they are
 * longer than the room; the foot rides above the keyboard, and what its button
 * does beside going on stands over it (`note`).
 */
export function StepFrame({
  back,
  progress,
  skip,
  corner,
  art,
  title,
  explain,
  refusal,
  note,
  foot,
  scroll,
  scrollEnabled = true,
  children,
}: {
  back?: { label: string; disabled?: boolean; onPress: () => void };
  progress?: Progress | null;
  /** The way past an optional question. */
  skip?: Way;
  /** What stands at the top's right where nothing is passed. */
  corner?: ReactNode;
  /** A picture over the question. */
  art?: ReactNode;
  /** Left out where the step's own content draws its heading. */
  title?: string;
  explain?: string;
  /** Why the last press did not go through, said at once. */
  refusal?: string | null;
  /**
   * What the way on does beside going on: what the card shows of the answer, or
   * what the press accepts. It stands over the way on, in sight whenever that
   * is, and never at the end of a list that is longer than the room.
   */
  note?: ReactNode;
  foot?: ReactNode;
  scroll?: RefObject<ScrollView | null>;
  /** Off while something on the step is dragged. */
  scrollEnabled?: boolean;
  children?: ReactNode;
}) {
  const { fontScale, width } = useWindowDimensions();
  // A long run's dots do not fit between the two ways on a small phone (#958).
  const stacked =
    fontScale > STACKED_FROM ||
    (progress != null && dotsWidth(progress.total) > width - BESIDE - WAY_PAST * fontScale);
  const own = useRef<ScrollView>(null);
  const list = scroll ?? own;
  const offset = useRef(0);
  const { scrollProps, reveal } = useReveal(list);

  // The room shrinks to end above the keyboard. Android's scroll view then
  // brings the field typed into back into sight by itself; an iPhone's does
  // not, so it is done here, never so far that the field's own top goes.
  useEffect(() => {
    if (Platform.OS !== "ios") return;
    let settled: ReturnType<typeof setTimeout> | undefined;
    const bring = () => {
      const field = TextInput.State.currentlyFocusedInput();
      const view = list.current;
      if (!field || !view) return;
      view.getNativeScrollRef()?.measureInWindow((_x, top, _width, height) => {
        field.measureInWindow((_fx, fieldTop, _fw, fieldHeight) => {
          const hidden = fieldTop + fieldHeight + SPARE - (top + height);
          const spare = fieldTop - SPARE - top;
          const by = Math.min(hidden, spare);
          if (by > 0) view.scrollTo({ y: offset.current + by, animated: false });
        });
      });
    };
    const shown = Keyboard.addListener("keyboardDidShow", ({ duration }) => {
      bring();
      // And once more when the room is sure to have shrunk: a busy phone draws
      // that only after the keyboard is up, and until then nothing seems hidden.
      clearTimeout(settled);
      settled = setTimeout(bring, 2 * duration);
    });
    return () => {
      clearTimeout(settled);
      shown.remove();
    };
  }, [list]);

  return (
    <SafeAreaView className="flex-1 bg-background">
      <KeyboardAvoidingView behavior="padding" className="flex-1">
        {(back || progress || skip || corner) && (
          <View className="px-[24px] pb-[8px] pt-[12px]">
            <View className="flex-row items-center justify-between gap-[8px]">
              {back ? <BackButton {...back} /> : SPACER}
              {progress && !stacked && <StepProgress {...progress} />}
              {skip ? (
                <Button
                  variant="link"
                  className="-mr-[8px] shrink px-[8px]"
                  accessibilityLabel={skip.spoken}
                  disabled={skip.disabled}
                  onPress={single(skip.onPress)}
                >
                  {skip.label}
                </Button>
              ) : (
                (corner ?? SPACER)
              )}
            </View>
            {progress && stacked && (
              <View className="pt-[8px]">
                <StepProgress {...progress} />
              </View>
            )}
          </View>
        )}
        <ScrollView
          {...scrollProps}
          className="flex-1"
          contentContainerClassName="gap-[14px] px-[24px] pb-[24px] pt-[12px]"
          keyboardShouldPersistTaps="handled"
          // A field of several lines has no key that puts the keyboard down, and
          // what stands under it on the page is one pull away.
          keyboardDismissMode="on-drag"
          scrollEnabled={scrollEnabled}
          // A step that fits does not move under a finger.
          alwaysBounceVertical={false}
          onScroll={(event) => {
            offset.current = event.nativeEvent.contentOffset.y;
            scrollProps.onScroll(event);
          }}
        >
          {art}
          {title !== undefined && (
            <View className="gap-[8px]">
              <Text variant="h1">{title}</Text>
              {explain !== undefined && (
                <Text variant="muted" className="text-option">
                  {explain}
                </Text>
              )}
            </View>
          )}
          {refusal && (
            <Text className="font-semibold text-destructive" accessibilityLiveRegion="assertive">
              {refusal}
            </Text>
          )}
          <RevealProvider value={reveal}>{children}</RevealProvider>
        </ScrollView>
        {note && (
          <View className="mx-[24px] gap-[4px] border-border border-t pt-[12px]">{note}</View>
        )}
        {foot && <View className="px-[24px] pb-[16px] pt-[10px]">{foot}</View>}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
