import type { PlainMessageKey } from "@kuutti/i18n";
import Pencil from "lucide-react-native/icons/pencil";
import { View } from "react-native";
import { StepFoot, StepFrame } from "@/components/step-frame";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { UNSPOKEN } from "@/theme/a11y";
import type { BetweenStep } from "./steps";

/** Each screen's words, the fill behind its picture, and what the picture will be about. */
const BETWEEN = {
  toSeek: {
    title: "onboarding.between.seek.title",
    body: "onboarding.between.seek.body",
    picture: "onboarding.between.seek.picture",
    fill: "bg-chip-1",
  },
  toPhotos: {
    title: "onboarding.between.photos.title",
    body: "onboarding.between.photos.body",
    picture: "onboarding.between.photos.picture",
    fill: "bg-chip-2",
  },
  toBank: {
    title: "onboarding.between.bank.title",
    body: "onboarding.between.bank.body",
    picture: "onboarding.between.bank.picture",
    fill: "bg-chip-3",
  },
} as const satisfies Record<
  BetweenStep,
  { title: PlainMessageKey; body: PlainMessageKey; picture: PlainMessageKey; fill: string }
>;

/**
 * A breath between two parts of the walk (#958; the maintainer, 31/12/2026):
 * a picture, what is done and what comes next. It asks nothing and counts as
 * no step. The pictures are the designer's to draw; until then a dashed frame
 * says what each will be about. A picture is decoration, so it is not spoken.
 */
export function Between({
  step,
  busy,
  onBack,
  onNext,
}: {
  step: BetweenStep;
  busy: boolean;
  onBack: () => void;
  onNext: () => void;
}) {
  const { t } = useT();
  const { title, body, picture, fill } = BETWEEN[step];
  return (
    <StepFrame
      back={{ label: t("signIn.stage.back"), onPress: onBack }}
      art={
        <View
          className={cn(
            "mb-[10px] min-h-[260px] w-full max-w-[420px] items-center justify-center gap-[14px] self-center rounded-lg border-2 border-dashed border-stroke p-[28px]",
            fill,
          )}
          {...UNSPOKEN}
        >
          <Icon as={Pencil} size={40} strokeWidth={2} className="text-foreground" />
          <Text className="text-center">{t(picture)}</Text>
        </View>
      }
      title={t(title)}
      explain={t(body)}
      foot={
        <StepFoot onward={{ label: t("onboarding.continue"), disabled: busy, onPress: onNext }} />
      }
    />
  );
}
