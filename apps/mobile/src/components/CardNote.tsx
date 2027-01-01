import type { PlainMessageKey } from "@kuutti/i18n";
import Eye from "lucide-react-native/icons/eye";
import EyeOff from "lucide-react-native/icons/eye-off";
import { useWindowDimensions, View } from "react-native";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { MAX_FONT_SCALE } from "@/theme/a11y";

const WORDS = {
  /** A card always carries it: the name, the gender, the age, the home, the photos. */
  always: "profile.onCard.always",
  /** No card carries it, and matching reads it: the soft answers (ADR-019 §2). */
  never: "profile.hide.never",
  /** Nobody is shown it at all: whom one seeks and the ages. */
  nobody: "profile.onCard.nobody",
  /** One's own words, which are on the card when written. */
  words: "profile.onCard.words",
  /** The age, which the bank gives and a card always says. */
  age: "profile.onCard.age",
} as const satisfies Record<string, PlainMessageKey>;

/** The height of a line of these words (`small` in tailwind.config.js) at the phone's ordinary text size. */
const LINE = 19;

/**
 * What a card does with an answer, said where the answer is given (the
 * maintainer, 26/12/2026, after Gaiane's screens): an open eye for what a card
 * shows, a crossed one for what none does. A fact that protects the person,
 * so it keeps its words; the eye is decoration, in the middle of their first
 * line at every text size.
 */
export function CardNote({ kind }: { kind: keyof typeof WORDS }) {
  const { t } = useT();
  const { fontScale } = useWindowDimensions();
  const shown = kind === "always" || kind === "words" || kind === "age";
  return (
    <View className="flex-row items-start gap-2">
      <View
        className="justify-center"
        style={{ height: LINE * Math.min(fontScale, MAX_FONT_SCALE) }}
      >
        <Icon as={shown ? Eye : EyeOff} size={16} className="text-muted-foreground" />
      </View>
      <Text variant="muted" className="shrink">
        {t(WORDS[kind])}
      </Text>
    </View>
  );
}
