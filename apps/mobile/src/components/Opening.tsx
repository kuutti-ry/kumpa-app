import type { ReactNode } from "react";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ink } from "@/components/ui/ink";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";

// The mark is black ink on transparency (scripts/logo makes it), tinted with a token.
const MARK = require("../../assets/logo-mark.png");

/**
 * The mark over the name, the designers' opening screen: while the phone reads
 * whether somebody is signed in, and with a line under the name while the
 * sign-in the bank sent back is under way.
 */
export function Opening({ children }: { children?: ReactNode }) {
  const { t } = useT();
  return (
    <SafeAreaView className="flex-1 bg-background">
      <Ink source={MARK} className="mt-auto size-[104px] self-center text-foreground" />
      <Text variant="h1" className="mt-[6px] text-center text-display lowercase">
        {t("home.title")}
      </Text>
      <Text
        className="mb-auto min-h-[44px] px-[20px] pt-[10px] text-center font-semibold"
        accessibilityLiveRegion="polite"
      >
        {children}
      </Text>
    </SafeAreaView>
  );
}
