import { useRef, useState } from "react";
import {
  type AccessibilityActionEvent,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  View,
} from "react-native";
import { Text } from "@/components/ui/text";
import { TOUCH_TARGET } from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";

/** The knob as drawn; its touch is the whole height of the track's row, 44 pt. */
const KNOB = 28;
/** How far a finger goes before a touch is a drag along the track, or a scroll across it. */
const TRAVEL = 6;

/** The whole number of the scale under a point of the track, held to the scale's ends. */
export function valueAt(x: number, width: number, min: number, max: number): number {
  const room = width - KNOB;
  if (room <= 0) return min;
  const share = Math.min(1, Math.max(0, (x - KNOB / 2) / room));
  return Math.round(min + share * (max - min));
}

/** The lower and the upper number of a range. */
type Range = readonly [low: number, high: number];
/** The knob of the lower number, or of the upper. */
type Knob = 0 | 1;

/**
 * Which knob a touch at `value` takes: the nearer one. Between two that stand
 * on one number neither is nearer, so the answer waits for the way the finger
 * moves (null): left takes the lower, right the upper, or two knobs at the
 * scale's end could never be parted.
 */
export function knobFor([low, high]: Range, value: number): Knob | null {
  if (low === high) return value < low ? 0 : value > high ? 1 : null;
  return Math.abs(value - low) <= Math.abs(value - high) ? 0 : 1;
}

/** The range with one knob moved, never past the other. */
export const moved = ([low, high]: Range, knob: Knob, value: number): Range =>
  knob === 0 ? [Math.min(high, value), high] : [low, Math.max(low, value)];

/**
 * A range between two knobs on a track (#861; the maintainer, 24/12/2026): the
 * ages one seeks. A tap anywhere on the track brings the nearer knob there, so
 * nothing needs a drag, and a drag along the track follows the finger. A
 * finger that goes across the track is scrolling the page: it moves nothing,
 * and the page may take the touch, since the ages are a hard filter and no
 * scroll should change them. Each knob is an adjustable to a screen reader,
 * moved by its own gesture one step at a time, with its value said as words;
 * a person who has a screen reader running or the photo descriptions shown
 * gets the minus and the plus instead (`usePlainButtons`). The row is 44 pt
 * high whatever the knob looks like, and the scale's ends are written under
 * it.
 */
export function Slider({
  min,
  max,
  values,
  labels,
  shown,
  ends,
  onChange,
}: {
  min: number;
  max: number;
  values: Range;
  /** Each knob's spoken name. */
  labels: readonly [string, string];
  /** A value as a screen reader says it. */
  shown: (value: number) => string;
  /** What is written at the track's two ends. */
  ends: readonly [string, string];
  onChange: (values: Range) => void;
}) {
  const tap = useHapticTap();
  const [width, setWidth] = useState(0);
  // The touch in hand: where it began on the track and on the page, the knob
  // nearer to it, and what it has turned out to be: a drag along the track, or
  // a scroll across it.
  const touch = useRef<{
    at: number;
    pageX: number;
    pageY: number;
    knob: Knob | null;
    dragging: boolean;
    crossed: boolean;
  } | null>(null);
  const current = useRef(values);
  current.current = values;

  const room = Math.max(0, width - KNOB);
  const left = (value: number) => ((value - min) / (max - min)) * room;

  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);
  const move = (knob: Knob, value: number) => {
    const next = moved(current.current, knob, value);
    if (next[knob] !== current.current[knob]) onChange(next);
  };
  const onGrant = (event: GestureResponderEvent) => {
    const { locationX: at, pageX, pageY } = event.nativeEvent;
    const knob = knobFor(current.current, valueAt(at, width, min, max));
    touch.current = { at, pageX, pageY, knob, dragging: false, crossed: false };
    // True keeps the page from scrolling under the finger (Android asks here,
    // once): with a knob in hand it stays, from the bare track it may scroll.
    return current.current.some((one) => Math.abs(at - (left(one) + KNOB / 2)) <= TOUCH_TARGET / 2);
  };
  const onMove = (event: GestureResponderEvent) => {
    const held = touch.current;
    if (!held) return;
    const along = event.nativeEvent.pageX - held.pageX;
    const across = event.nativeEvent.pageY - held.pageY;
    if (!held.dragging) {
      if (Math.abs(across) >= TRAVEL && Math.abs(across) > Math.abs(along)) held.crossed = true;
      if (held.crossed || Math.abs(along) < TRAVEL || Math.abs(along) <= Math.abs(across)) return;
      held.dragging = true;
      tap();
    }
    // Two knobs on one number: left takes the lower, right the upper.
    if (held.knob === null) held.knob = along < 0 ? 0 : 1;
    move(held.knob, valueAt(held.at + along, width, min, max));
  };
  const onRelease = (event: GestureResponderEvent) => {
    const held = touch.current;
    touch.current = null;
    if (!held || held.dragging || held.crossed || held.knob === null) return;
    const along = event.nativeEvent.pageX - held.pageX;
    const across = event.nativeEvent.pageY - held.pageY;
    if (Math.abs(along) >= TRAVEL || Math.abs(across) >= TRAVEL) return;
    // A tap: the nearer knob comes to it.
    tap();
    move(held.knob, valueAt(held.at, width, min, max));
  };
  const onAction = (knob: Knob) => (event: AccessibilityActionEvent) => {
    const step = event.nativeEvent.actionName === "increment" ? 1 : -1;
    move(knob, Math.min(max, Math.max(min, current.current[knob] + step)));
  };
  return (
    <View className="gap-1">
      <View
        onLayout={onLayout}
        style={{ minHeight: TOUCH_TARGET }}
        className="justify-center"
        // The knobs are what a screen reader lands on, each an adjustable; the track is a finger's.
        accessible={false}
        onStartShouldSetResponder={() => true}
        // A page may take a touch that is no drag along the track: its scroll.
        onResponderTerminationRequest={() => touch.current?.dragging !== true}
        onResponderGrant={onGrant}
        onResponderMove={onMove}
        onResponderRelease={onRelease}
        onResponderTerminate={() => {
          touch.current = null;
        }}
      >
        <View pointerEvents="none" className="h-[6px] rounded-full bg-border">
          {/* The part in the ink: between the two knobs. */}
          <View
            className="h-[6px] rounded-full bg-stroke"
            style={{
              marginLeft: left(values[0]) + KNOB / 2,
              width: left(values[1]) - left(values[0]),
            }}
          />
        </View>
        {([0, 1] as const).map((knob) => (
          <View
            key={labels[knob]}
            pointerEvents="none"
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={labels[knob]}
            accessibilityValue={{ min, max, now: values[knob], text: shown(values[knob]) }}
            accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
            onAccessibilityAction={onAction(knob)}
            className="absolute items-center justify-center"
            style={{ left: left(values[knob]), width: KNOB, height: TOUCH_TARGET }}
          >
            <View
              className="rounded-full border-2 border-solid border-stroke bg-primary"
              style={{ width: KNOB, height: KNOB }}
            />
          </View>
        ))}
      </View>
      <View className="flex-row justify-between" pointerEvents="none">
        <Text variant="muted" className="text-caption">
          {ends[0]}
        </Text>
        <Text variant="muted" className="text-caption">
          {ends[1]}
        </Text>
      </View>
    </View>
  );
}
