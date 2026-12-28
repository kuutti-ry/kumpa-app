import { type ReactNode, useEffect, useRef } from "react";
import { Animated, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { StepFoot } from "@/components/step-frame";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { focusOnMount, UNSPOKEN } from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";

/**
 * The end of making a profile (the designers' wireframe, 27/12/2026). Making a
 * profile is the laborious part, so its end says so: the person's own photo in
 * a circle, the headline, one line, and the one way on, which is home's. It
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
  const pop = useRef(new Animated.Value(still ? 1 : 0)).current;
  useEffect(() => {
    if (still) {
      pop.setValue(1);
      return;
    }
    const run = Animated.spring(pop, {
      toValue: 1,
      friction: 7,
      tension: 90,
      useNativeDriver: true,
    });
    run.start();
    return () => run.stop();
  }, [still, pop]);

  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScrollView
        contentContainerClassName="flex-grow items-center justify-center gap-[8px] px-[20px] py-[24px]"
        alwaysBounceVertical={false}
      >
        <Animated.View
          style={{
            paddingBottom: 10,
            opacity: pop.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 1, 1] }),
            transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }) }],
          }}
          {...UNSPOKEN}
        >
          <View className="size-[150px] overflow-hidden rounded-full border-2 border-solid border-stroke bg-secondary">
            {you}
          </View>
        </Animated.View>
        <Text ref={focusOnMount} variant="h1" className="text-center">
          {t("onboarding.ready.title")}
        </Text>
        <Text variant="muted" className="text-center text-option">
          {t("onboarding.ready.body")}
        </Text>
      </ScrollView>
      <View className="px-[20px] pb-[16px] pt-[10px]">
        <StepFoot
          wide
          onward={{
            label: t("onboarding.continue"),
            onPress: () => {
              tap();
              onContinue();
            },
          }}
        />
      </View>
    </SafeAreaView>
  );
}
