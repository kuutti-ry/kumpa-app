import type { Gender } from "@kuutti/schema";
import type { ComponentProps, ReactNode } from "react";
import { View } from "react-native";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { useRevealBrought } from "@/lib/reveal";
import { FieldEditor } from "../FieldEditor";
import { captionOf } from "../keys";
import { GenderChips } from "./GenderChips";

/** Whether the words that say a gender in more detail are asked: after a non-binary one only, by design (ADR-019 §1). */
export const asksDetail = (gender: Gender | null): boolean => gender === "non_binary";

/**
 * The gender, and under it on the same page, once Non-binary is chosen, the
 * words that say it in more detail: the page moves to them, as it does to the
 * schools under a level of education (the maintainer, 01/01/2027). Onboarding's
 * before and after the bank, and the profile's. Nobody has to pick a word.
 */
export function GenderEditor({
  chosen,
  onChoose,
  words,
  children,
}: {
  chosen: Gender | null;
  onChoose: (gender: Gender) => void;
  /** The draft the words are in and its update; null where they cannot be read. */
  words: Pick<ComponentProps<typeof FieldEditor>, "draft" | "update"> | null;
  /** What is said of the gender itself, between the two. */
  children?: ReactNode;
}) {
  const { t } = useT();
  const asked = asksDetail(chosen) && words !== null;
  const brought = useRevealBrought(asked);
  return (
    <>
      <GenderChips chosen={chosen} onChoose={onChoose} />
      {children}
      {asked && (
        <View ref={brought} className="gap-[14px] pt-[14px]">
          <View className="gap-[6px]">
            <Text variant="h2">{t("onboarding.identityLabel.title")}</Text>
            <Text variant="muted">{captionOf(t, "identityLabel")}</Text>
          </View>
          <FieldEditor field="identityLabel" untitled {...words} />
        </View>
      )}
    </>
  );
}
