import type { PlainMessageKey } from "@kuutti/i18n";
import Eye from "lucide-react-native/icons/eye";
import EyeOff from "lucide-react-native/icons/eye-off";
import { View } from "react-native";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";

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

/**
 * What a card does with an answer, said where the answer is given (the
 * maintainer, 26/12/2026, after Gaiane's screens): an open eye for what a card
 * shows, a crossed one for what none does. A fact that protects the person,
 * so it keeps its words; the eye is decoration.
 */
export function CardNote({ kind }: { kind: keyof typeof WORDS }) {
  const { t } = useT();
  const shown = kind === "always" || kind === "words" || kind === "age";
  return (
    <View className="flex-row items-start gap-2">
      <Icon as={shown ? Eye : EyeOff} size={16} className="mt-1 text-muted-foreground" />
      <Text variant="muted" className="shrink">
        {t(WORDS[kind])}
      </Text>
    </View>
  );
}
