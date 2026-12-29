import { AGE_MAX, AGE_MIN, type AgeWindow } from "@kuutti/schema";
import { Card, CardContent } from "@/components/ui/card";
import { Slider } from "@/components/ui/slider";
import { Stepper } from "@/components/ui/stepper";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { usePlainButtons } from "@/lib/plain-buttons";

/** The age window a person starts from: their own age, five years each way, inside the bounds. */
export function defaultAgeWindow(age: number): AgeWindow {
  return {
    min: Math.min(Math.max(AGE_MIN, age - 5), AGE_MAX),
    max: Math.max(Math.min(AGE_MAX, age + 5), AGE_MIN),
  };
}

/**
 * The youngest and the oldest one seeks, as What you seek and onboarding ask
 * them: one track with two knobs, the range written large above it (#861; the
 * maintainer, 24/12/2026, which takes back "never a slider" of 04/11/2026).
 * With the photo descriptions shown or a screen reader running they are a
 * minus and a plus each (`usePlainButtons`), one above the other, since side
 * by side, with the minus and the plus further from the number, they overflow
 * a small phone (#581). The youngest never passes the oldest.
 */
export function AgeWindowPicker({
  ages,
  onChange,
}: {
  ages: AgeWindow;
  onChange: (ages: AgeWindow) => void;
}) {
  const { t } = useT();
  const buttons = usePlainButtons();
  if (!buttons) {
    const years = (value: number) => t("onboarding.age.years", { years: value });
    return (
      <Card>
        <CardContent className="gap-[8px]">
          {/* A value, not a heading: the range as it stands, said by each knob as it moves. */}
          <Text variant="value" role="none" accessibilityLabel={t("onboarding.age.range", ages)}>
            {t("onboarding.age.rangeShort", ages)}
          </Text>
          <Slider
            min={AGE_MIN}
            max={AGE_MAX}
            values={[ages.min, ages.max]}
            labels={[t("onboarding.age.youngest"), t("onboarding.age.oldest")]}
            shown={years}
            ends={[years(AGE_MIN), years(AGE_MAX)]}
            onChange={([min, max]) => onChange({ min, max })}
          />
        </CardContent>
      </Card>
    );
  }
  return (
    <Card>
      <CardContent className="gap-[12px]">
        <Stepper
          label={t("onboarding.age.youngest")}
          value={ages.min}
          shown={t("onboarding.age.years", { years: ages.min })}
          downLabel={t("onboarding.age.youngestDown")}
          upLabel={t("onboarding.age.youngestUp")}
          canDown={ages.min > AGE_MIN}
          canUp={ages.min < ages.max}
          onChange={(min) => onChange({ ...ages, min })}
        />
        <Stepper
          label={t("onboarding.age.oldest")}
          value={ages.max}
          shown={t("onboarding.age.years", { years: ages.max })}
          downLabel={t("onboarding.age.oldestDown")}
          upLabel={t("onboarding.age.oldestUp")}
          canDown={ages.max > ages.min}
          canUp={ages.max < AGE_MAX}
          onChange={(max) => onChange({ ...ages, max })}
        />
      </CardContent>
    </Card>
  );
}
