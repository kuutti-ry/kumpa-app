import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { Keyboard } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { KeyboardScrollView } from "@/components/KeyboardScrollView";
import { ScreenHeader } from "@/components/ScreenHeader";
import { useT } from "@/lib/locale";
import type { ScrollProps } from "@/lib/reveal";

/**
 * One screen a settings row opens (#287), and the list itself (#511): the
 * pinned way back, and the settings below it, a field low on the page staying
 * in sight above the keyboard (#103, the contacts' last card).
 */
export function SettingsPage({
  title,
  children,
  scrollProps,
}: {
  title: string;
  children: ReactNode;
  /** The page's scroll for useReveal, on a page that brings parts into sight. */
  scrollProps?: ScrollProps;
}) {
  const { t } = useT();
  const router = useRouter();
  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScreenHeader
        title={title}
        backLabel={t("settings.back")}
        onBack={() => {
          // A field the arrow leaves counts as left, and saves (#511).
          Keyboard.dismiss();
          router.back();
        }}
      />
      <KeyboardScrollView {...scrollProps} contentContainerClassName="gap-6 p-[20px]">
        {children}
      </KeyboardScrollView>
    </SafeAreaView>
  );
}
