import { useWindowDimensions, View } from "react-native";
import { Blob, Slab, Sparks, UNSPOKEN } from "@/components/celebration";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { cn } from "@/lib/utils";

/** The widest a step's title is drawn, on a tablet or the web preview. */
const ROOM_MAX = 400;
/** A step's title is a question of a few words: smaller than a celebration's two. */
const TITLE_MAX = 40;

/**
 * A step's question, the screen's heading: in a slab of the accent colour,
 * tilted a little, with sparks at its corner and a soft blob behind. All of
 * it but the words is hidden from a screen reader.
 */
export function StepTitle({ children }: { children: string }) {
  const { width } = useWindowDimensions();
  const room = Math.min(width - 48, ROOM_MAX);
  return (
    <View className="pb-2 pt-6">
      <View className="absolute" style={{ right: -room * 0.1, top: -room * 0.08 }} {...UNSPOKEN}>
        <Blob size={room * 0.5} colour="text-secondary" />
      </View>
      <View className="self-start" style={{ transform: [{ rotate: "-3deg" }] }}>
        <Slab room={room} max={TITLE_MAX}>
          {children}
        </Slab>
        <View className="absolute" style={{ right: -16, top: -24 }} {...UNSPOKEN}>
          <Sparks size={36} />
        </View>
      </View>
    </View>
  );
}

/**
 * Where a step stands, "Step 3 of 8", said where it changes, over a thin bar,
 * one segment a step, those done in the primary colour and this one in the
 * ring's; the words say it all, so the bar is not spoken.
 */
const PROGRESS_WORDS = {
  step: "onboarding.progress",
  about: "onboarding.aboutProgress",
  words: "onboarding.wordsProgress",
} as const;

export function StepProgress({
  step,
  total,
  kind = "step",
}: {
  step: number;
  total: number;
  /** Which run of screens is counted (#863): the steps, the optional ones about oneself, or one's own words. */
  kind?: keyof typeof PROGRESS_WORDS;
}) {
  const { t } = useT();
  const words = (
    <Text variant="muted" accessibilityLiveRegion="polite">
      {t(PROGRESS_WORDS[kind], { step, total })}
    </Text>
  );
  return (
    <View className="gap-2.5">
      {words}
      <View className="flex-row gap-1.5" {...UNSPOKEN}>
        {Array.from({ length: total }, (_, at) => (
          <View
            key={at}
            className={cn(
              "h-1.5 flex-1 rounded-full",
              at < step - 1 ? "bg-primary" : at === step - 1 ? "bg-ring" : "bg-border",
            )}
          />
        ))}
      </View>
    </View>
  );
}
