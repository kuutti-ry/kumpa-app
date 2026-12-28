import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LanguageChoices } from "@/components/LanguageChoices";
import { StepFoot } from "@/components/step-frame";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";
import { ReviewLock } from "./review/ReviewLock";
import { ReviewNotice } from "./review/ReviewNotice";

/**
 * The app's first screen for somebody signed out (#681, ADR-010 §22): what
 * Kumpa is and why it asks for a bank ID, that it is for adults, and that the
 * answers stay on the phone until there is an account, with one button to
 * start. No legal text. Somebody with an account goes past the questions by
 * the quieter button. While answers wait on the phone (within their thirty days),
 * the button goes on from them, and Start over removes them, for the next
 * person on a shared phone too.
 *
 * As the designers' wireframe has it: the title, the languages, the lines and
 * the button at the foot. In its top corner the reviewers' lock, where the build has one, and on a
 * phone turned to the test environment the card that says so (#560, ADR-081).
 */
export function Intro({
  resuming,
  onStart,
  onStartOver,
  onHaveAccount,
  onReview,
}: {
  resuming: boolean;
  onStart: () => void;
  onStartOver: () => void;
  onHaveAccount: () => void;
  onReview: () => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  const press = (then: () => void) => () => {
    tap();
    then();
  };
  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-[14px] px-[20px] pb-[16px] pt-[12px]"
        alwaysBounceVertical={false}
      >
        <ReviewNotice />
        {/* In the flow, never over the words: at the largest text the title would run under it. */}
        <View className="flex-row items-start justify-between gap-[8px]">
          <Text variant="h1" className="flex-1">
            {t("signIn.start.title")}
          </Text>
          <ReviewLock onOpen={onReview} />
        </View>
        <LanguageChoices intro />
        {(["verified", "bankId", "free", "phoneOnly"] as const).map((line) => (
          <Text key={line} variant="muted" className="text-option">
            {t(`signIn.start.${line}`)}
          </Text>
        ))}
      </ScrollView>
      <View className="px-[20px] pb-[16px] pt-[10px]">
        <StepFoot
          onward={{
            label: t(resuming ? "signIn.start.resume" : "signIn.start.begin"),
            onPress: press(onStart),
          }}
          others={[
            ...(resuming ? [{ label: t("signIn.start.over"), onPress: press(onStartOver) }] : []),
            { label: t("signIn.start.haveAccount"), onPress: press(onHaveAccount) },
          ]}
        />
      </View>
    </SafeAreaView>
  );
}
