import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { type Asked, captionOf } from "./keys";

/**
 * A question's line (`captionOf`, #958) where its screen's own title asks it,
 * as a page of onboarding has it under its title (`StepFrame`). A question
 * with its name over it has the line under that (`FieldEditor`).
 */
export function Caption({ asked }: { asked: Asked }) {
  const { t } = useT();
  return (
    <Text variant="muted" className="text-option">
      {captionOf(t, asked)}
    </Text>
  );
}
