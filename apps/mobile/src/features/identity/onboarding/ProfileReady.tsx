import { type ReactNode, useEffect, useRef } from "react";
import { Animated, ScrollView, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Sparks, UNSPOKEN } from "@/components/celebration";
import { GradientBlob, PopHeadline, Sparkle } from "@/components/organic";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { focusOnMount } from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";

const ROOM_MAX = 400;

/**
 * The end of making a profile, celebrated (Kumpa, the HS design; after Sini's
 * Organic Pop board of 15/11/2026). Making a profile is the laborious part, so
 * its end says so: the headline, the person's own photo in a circle among two
 * shapes and sparkles, one line, and the one way on, which is home's. It
 * promises nothing about who will see the profile or when, which the home
 * screen's matching card says. The picture is decoration; the words say it
 * all. With reduce motion on (`still`) it stands as it ends.
 */
export function ProfileReady({
  still,
  onContinue,
  you,
}: {
  still: boolean;
  onContinue: () => void;
  /** The person's own first photo, filling its circle. */
  you?: ReactNode;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  const { width } = useWindowDimensions();
  const room = Math.min(width - 48, ROOM_MAX);
  const face = Math.round(room * 0.56);

  const start = still ? 1 : 0;
  const grow = useRef(new Animated.Value(start)).current;
  const pop = useRef(new Animated.Value(start)).current;
  useEffect(() => {
    if (still) {
      grow.setValue(1);
      pop.setValue(1);
      return;
    }
    const spring = (value: Animated.Value) =>
      Animated.spring(value, { toValue: 1, friction: 7, tension: 90, useNativeDriver: true });
    const run = Animated.parallel([
      spring(grow),
      Animated.sequence([Animated.delay(300), spring(pop)]),
    ]);
    run.start();
    return () => run.stop();
  }, [still, grow, pop]);

  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScrollView
        contentContainerClassName="w-full flex-grow justify-center gap-6 self-center p-6"
        contentContainerStyle={{ maxWidth: ROOM_MAX + 48 }}
      >
        <View className="items-center justify-center" style={{ minHeight: room * 0.62 }}>
          <Animated.View
            style={{
              transform: [
                { scale: grow.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) },
              ],
            }}
          >
            <PopHeadline
              textRef={focusOnMount}
              size={Math.min(60, Math.floor(room * 0.17))}
              className="text-center"
            >
              {t("onboarding.ready.title")}
            </PopHeadline>
          </Animated.View>
          <Animated.View
            style={{ position: "absolute", right: 0, top: -room * 0.04, opacity: pop }}
            {...UNSPOKEN}
          >
            <Sparks size={44} line={3} />
          </Animated.View>
        </View>
        <Animated.View
          style={{
            // NativeWind hands an Animated.View no class: the layout is its style.
            alignItems: "center",
            justifyContent: "center",
            alignSelf: "center",
            width: room,
            height: face * 1.12,
            opacity: pop.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 1, 1] }),
            transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }) }],
          }}
          {...UNSPOKEN}
        >
          <GradientBlob
            width={face * 0.95}
            height={face * 0.7}
            shape="bean"
            run="soft"
            angle={200}
            style={{ position: "absolute", left: room * 0.02, bottom: 0 }}
          />
          <GradientBlob
            width={face * 0.7}
            height={face * 0.6}
            shape="puddle"
            run="lavender"
            style={{ position: "absolute", right: room * 0.04, top: 0 }}
          />
          <View
            className="overflow-hidden rounded-full border-solid border-background bg-secondary"
            style={{ width: face, height: face, borderWidth: 5 }}
          >
            {you}
          </View>
          <Sparkle
            size={34}
            colour="text-accent-foreground"
            style={{ position: "absolute", right: room * 0.12, top: face * 0.1 }}
          />
          <Sparkle
            size={22}
            colour="text-accent-foreground"
            style={{ position: "absolute", right: room * 0.06, top: face * 0.34 }}
          />
          <Sparkle size={26} style={{ position: "absolute", left: room * 0.1, top: face * 0.06 }} />
        </Animated.View>
        <Text className="text-center text-title">{t("onboarding.ready.body")}</Text>
        <Button
          size="lg"
          onward
          onPress={() => {
            tap();
            onContinue();
          }}
        >
          {t("onboarding.continue")}
        </Button>
      </ScrollView>
    </SafeAreaView>
  );
}
