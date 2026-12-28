import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import {
  type AccessibilityActionEvent,
  type GestureResponderEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  useWindowDimensions,
  View,
} from "react-native";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { MAX_FONT_SCALE } from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";
import { useReducedMotion } from "@/theme/useReducedMotion";

/** A row's height at the default text size, more than a finger needs; it grows with the text. */
const ROW = 48;
/** From this text size on one neighbour stands on each side, not two, or the wheel would fill a small phone. */
const FEWER_FROM = 1.35;

/** The row that stands in the band when the wheel is turned this far, held to its ends. */
export const rowAt = (offset: number, height: number, rows: number): number =>
  Math.min(rows - 1, Math.max(0, Math.round(offset / height)));

/** The row in the band and those beside it: smaller the further, never fainter than text may be. */
const LOOKS = [
  "font-bold text-h1 text-chosen-foreground",
  "font-semibold text-title text-muted-foreground",
  "text-body text-muted-foreground",
] as const;
const FURTHEST = LOOKS.length - 1;

const Row = memo(function Row({
  words,
  away,
  height,
}: {
  words: string;
  /** How far from the band, up to where nothing changes any more. */
  away: number;
  height: number;
}) {
  return (
    <View className="items-center justify-center" style={{ height }}>
      <Text numberOfLines={1} className={LOOKS[away]}>
        {words}
      </Text>
    </View>
  );
});

/**
 * A number on a wheel (the maintainer, 28/12/2026: "do height input in cm
 * only, hinge style element"): the numbers turn under a band that stands
 * still, and the one in the band is the answer. A drag turns it and it comes to
 * rest on a whole number; a tap on a number beside the band brings it in, so
 * nothing needs a drag. While nothing is answered the band is empty, and the
 * wheel waits at `value` until it is turned or its band is tapped. To
 * assistive technology it is one adjustable, moved a step at a time; a person
 * who has a screen reader running or the photo descriptions shown gets a minus
 * and a plus instead (`usePlainButtons`). A row's height is set, since every
 * row must be as high as the next for the wheel to rest on one, and it grows
 * with the text it holds.
 */
export function Wheel({
  min,
  max,
  value,
  label,
  shown,
  unanswered,
  onChange,
}: {
  min: number;
  max: number;
  /** The number in the band. */
  value: number;
  label: string;
  /** A number as it is written and said, with its unit. Kept from one render to the next. */
  shown: (value: number) => string;
  /** What is said in the value's place while nothing is answered. */
  unanswered?: string;
  onChange: (value: number) => void;
}) {
  const tap = useHapticTap();
  const reduced = useReducedMotion();
  const { fontScale } = useWindowDimensions();
  const height = Math.round(ROW * Math.min(MAX_FONT_SCALE, Math.max(1, fontScale)));
  const around = fontScale > FEWER_FROM ? 1 : 2;
  const words = useMemo(
    () => Array.from({ length: max - min + 1 }, (_, at) => shown(min + at)),
    [min, max, shown],
  );
  const list = useRef<ScrollView>(null);
  /** The row in the band as the wheel last said it, so that only a change from outside turns it. */
  const at = useRef(value - min);
  /**
   * Whether a person has turned it. Until then a scroll is the phone's own, as
   * it lays the wheel out, and no answer: the web tells no drag from another scroll.
   */
  const turned = useRef(Platform.OS === "web");

  const bring = useCallback(
    (row: number, animated: boolean) => list.current?.scrollTo({ y: row * height, animated }),
    [height],
  );
  useEffect(() => {
    if (value - min === at.current) return;
    at.current = value - min;
    bring(at.current, false);
  }, [value, min, bring]);

  const say = (row: number) => {
    at.current = row;
    onChange(min + row);
  };
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const row = rowAt(event.nativeEvent.contentOffset.y, height, words.length);
    if (turned.current && row !== at.current) say(row);
  };
  const onPress = (event: GestureResponderEvent) => {
    const row = rowAt(event.nativeEvent.locationY - height / 2, height, words.length);
    tap();
    turned.current = true;
    // On its way there the wheel says each number it passes, and the last one stays.
    if (row !== at.current && !reduced) return bring(row, true);
    say(row);
    bring(row, false);
  };
  const onAction = (event: AccessibilityActionEvent) => {
    const step = event.nativeEvent.actionName === "increment" ? 1 : -1;
    onChange(Math.min(max, Math.max(min, value + step)));
  };

  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ min, max, now: value, text: unanswered ?? shown(value) }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={onAction}
      style={{ height: (2 * around + 1) * height }}
    >
      <View
        pointerEvents="none"
        className={cn(
          "absolute inset-x-0 border-stroke border-y-2 border-solid",
          unanswered === undefined && "bg-chosen",
        )}
        style={{ top: around * height, height }}
      />
      <ScrollView
        // Another text size makes other rows: laid out anew, where the answer stands.
        key={height}
        ref={list}
        testID="wheel"
        contentOffset={{ x: 0, y: at.current * height }}
        contentContainerStyle={{ paddingVertical: around * height }}
        onContentSizeChange={() => {
          if (!turned.current || Platform.OS === "web") bring(at.current, false);
        }}
        snapToInterval={height}
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScrollBeginDrag={() => {
          turned.current = true;
        }}
        onScroll={onScroll}
        onMomentumScrollEnd={tap}
      >
        <Pressable accessible={false} onPress={onPress}>
          <View pointerEvents="none">
            {words.map((one, row) => (
              <Row
                key={one}
                words={one}
                height={height}
                away={Math.min(
                  FURTHEST,
                  unanswered === undefined
                    ? Math.abs(row - (value - min))
                    : Math.max(1, Math.abs(row - (value - min))),
                )}
              />
            ))}
          </View>
        </Pressable>
      </ScrollView>
    </View>
  );
}
