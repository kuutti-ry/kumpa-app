import { type ReactNode, useEffect, useRef } from "react";
import { Animated, Easing, useWindowDimensions, View } from "react-native";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { focusOnMount, UNSPOKEN } from "@/theme/a11y";

/** The widest the hello is drawn, on a tablet or the web preview. */
const ROOM_MAX = 400;

/** A face in a circle in the ink's outline. */
function Round({ size, children }: { size: number; children: ReactNode }) {
  return (
    <View
      className="overflow-hidden rounded-full border-2 border-solid border-stroke bg-secondary"
      style={{ width: size, height: size }}
    >
      {children}
    </View>
  );
}

/**
 * A match as a hello: the two faces in circles that come together until they
 * overlap, the greeting, and the one sentence that says what happened. Nothing
 * loops and nothing counts; with reduce motion on (`still`) it stands as it ends.
 *
 * It says that the two like each other, no more: no score, no fit, nothing the two
 * are said to share (CLAUDE.md, Product constraints). The reader is taken to
 * the greeting, the faces are one image named in words, and what to do next is
 * the buttons under it, which the queue screen keeps.
 */
export function MatchPop({
  name,
  them,
  you,
  still,
}: {
  /** The other person's name, as their card says it. */
  name: string;
  /** Their photo, and the reader's own: each fills its circle. */
  them: ReactNode;
  you: ReactNode;
  /** Reduce motion is on: no entrance, the screen as it ends. */
  still: boolean;
}) {
  const { t } = useT();
  const { width } = useWindowDimensions();
  const room = Math.min(width - 48, ROOM_MAX);
  const face = Math.round(room * 0.5);

  const start = still ? 1 : 0;
  const meet = useRef(new Animated.Value(start)).current;
  useEffect(() => {
    if (still) {
      meet.setValue(1);
      return;
    }
    const run = Animated.timing(meet, {
      toValue: 1,
      duration: 620,
      delay: 200,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    run.start();
    return () => run.stop();
  }, [still, meet]);

  const apart = room * 0.14;
  const arriving = meet.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] });
  return (
    <View className="w-full gap-[8px] self-center" style={{ maxWidth: ROOM_MAX }}>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={t("queue.hello.photos", { name })}
        className="self-center"
        style={{ width: room, height: face * 1.08 }}
      >
        <View {...UNSPOKEN}>
          <Animated.View
            style={{
              position: "absolute",
              left: room * 0.02,
              top: face * 0.08,
              opacity: arriving,
              transform: [
                { translateX: meet.interpolate({ inputRange: [0, 1], outputRange: [-apart, 0] }) },
              ],
            }}
          >
            <Round size={face}>{you}</Round>
          </Animated.View>
          <Animated.View
            style={{
              position: "absolute",
              right: room * 0.02,
              top: 0,
              opacity: arriving,
              transform: [
                { translateX: meet.interpolate({ inputRange: [0, 1], outputRange: [apart, 0] }) },
              ],
            }}
          >
            <Round size={face}>{them}</Round>
          </Animated.View>
        </View>
      </View>
      <Text ref={focusOnMount} variant="h1" className="pt-[10px] text-center">
        {t("queue.hello.title")}
      </Text>
      <Text className="text-center">{t("queue.hello.both")}</Text>
    </View>
  );
}
