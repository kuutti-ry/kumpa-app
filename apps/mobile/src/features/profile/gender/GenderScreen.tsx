import { formatDateTime } from "@kuutti/i18n";
import type { Gender, ProfileUpdate } from "@kuutti/schema";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LoadFailedScreen, LoadingScreen } from "@/components/LoadFailed";
import { Notice } from "@/components/Notice";
import { ScreenHeader } from "@/components/ScreenHeader";
import { Text } from "@/components/ui/text";
import { codeOf } from "@/lib/api";
import { useT } from "@/lib/locale";
import { ConfirmLeaveDialog } from "../ConfirmLeave";
import { saveGender } from "../client";
import { CardLine } from "../FieldEditor";
import {
  changesOf,
  type ProfileChanges,
  saveChanges,
  useProfile,
  withChanges,
} from "../useProfile";
import { useRefusedDraft, useSaveOnLeave } from "../useSaveOnLeave";
import { GenderChips, IdentityLabelChips } from "./GenderChips";
import { useOwnGender } from "./useOwnGender";

export const GENDER_PATH = "/profile/gender" as const;

/** What was done here with the word for one's gender: chosen, taken back, on the card or off it. */
type WordChanges = Pick<ProfileChanges, "fields" | "hidden">;

/** A refused change, held to bring its screen back: the gender, the word with it, and why. */
type HeldGender = { gender: Gender | null; word: WordChanges; code: string | undefined };

/**
 * The person's own gender after sign-up (#552): the three genders from the
 * stored answer, saved on leaving; with none stored nothing is chosen, and
 * leaving saves the one chosen (#922). It is on the card, and a change starts
 * the limit (ADR-060 §9), which the lead says up front, since one mistaken tap
 * cannot be taken back within it. While the limit runs the
 * date is said on arrival and another gender stays unchosen; the API's refusal
 * remains for a change made elsewhere since this screen read the answer.
 *
 * The identity label is here while non-binary is chosen (ADR-019 §1), with the
 * box that keeps it off the card: to choose one, change it or take it back, the
 * one place for it since the profile has a row for each page (#912). A change
 * away from non-binary takes the label with it on the API, which the screen
 * says beforehand.
 */
export function GenderScreen() {
  const { t, locale } = useT();
  const held = useRefusedDraft<HeldGender>(GENDER_PATH);
  const own = useOwnGender();
  const profile = useProfile();
  const [draft, setDraft] = useState<Gender | null>(held?.gender ?? null);
  // Here and not in the profile's draft: a held word must not need a read to come back.
  const [word, setWord] = useState<WordChanges>(held?.word ?? {});
  // How many times another gender was pressed while the limit runs: each is said.
  const [refused, setRefused] = useState(0);
  const stored = own.status === "ready" ? own.gender : null;
  const nextChange = own.status === "ready" ? own.nextChange : null;
  const chosen = draft ?? stored;
  const labelled = withChanges(profile.saved, word);
  const labelGoes =
    stored === "non_binary" &&
    chosen !== stored &&
    profile.saved.fields.identityLabel !== undefined;
  const changeLabel = ({ fields, hiddenFields }: Partial<ProfileUpdate>) =>
    setWord((was) => ({
      fields: fields ? { identityLabel: fields.identityLabel } : was.fields,
      hidden: hiddenFields ? { identityLabel: hiddenFields.includes("identityLabel") } : was.hidden,
    }));
  // With no stored answer to compare with (the read failed too), a held change is tried again.
  const genderChanged = draft !== null && draft !== stored;

  const leaving = useSaveOnLeave<HeldGender>({
    screen: GENDER_PATH,
    path: GENDER_PATH,
    held: held !== undefined,
    save: async () => {
      try {
        // First and on its own: a word goes only with a gender that was accepted,
        // and one left behind for another gender is not sent.
        if (genderChanged) await saveGender(draft);
        // With no document to compare with (its read failed), a held word goes as it is.
        const changes = profile.status === "ready" ? changesOf(profile.saved, labelled) : word;
        if (chosen === "non_binary" && (changes.fields || changes.hidden)) {
          await saveChanges(changes);
        }
        return null;
      } catch (error) {
        const code = codeOf(error);
        return { gender: chosen, word, code };
      }
    },
  });

  // A change brought back outlives a read that failed: the network that lost
  // the save usually loses the read too, and it must not vanish behind this.
  if ((own.status === "error" || profile.status === "error") && !draft) {
    return (
      <LoadFailedScreen
        error={own.status === "error" ? own.error : profile.error}
        onRetry={() => {
          void own.reload();
          void profile.reload();
        }}
      />
    );
  }
  if (own.status === "loading" || profile.status === "loading") {
    return <LoadingScreen />;
  }

  const waiting = nextChange
    ? t("profile.gender.waiting", { date: formatDateTime(locale, new Date(nextChange)) })
    : null;
  const choose = (gender: Gender) => {
    // The stored answer can always be chosen: that is how a held change is undone.
    if (nextChange && gender !== stored) {
      setRefused((times) => times + 1);
      return;
    }
    setRefused(0);
    setDraft(gender);
  };

  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScreenHeader title={t("profile.gender.title")} backLabel={t("profile.section.back")} />
      <ScrollView contentContainerClassName="flex-grow gap-6 p-[20px]" alwaysBounceVertical={false}>
        <Text>{t("profile.gender.explain")}</Text>
        <GenderChips chosen={chosen} onChoose={choose} />
        {waiting && <Notice words={waiting} answer={refused} refused={refused > 0} />}
        {labelGoes && <Notice words={t("profile.gender.labelGoes")} />}
        {chosen === "non_binary" && (
          <View className="gap-4">
            <Text variant="h2">{t("onboarding.identityLabel.title")}</Text>
            <Notice words={t("profile.gender.label.explain")} />
            <IdentityLabelChips
              chosen={labelled.fields.identityLabel}
              onChange={(identityLabel) => changeLabel({ fields: { identityLabel } })}
            />
            <CardLine field="identityLabel" draft={labelled} update={changeLabel} />
          </View>
        )}
      </ScrollView>
      <ConfirmLeaveDialog
        {...leaving}
        reason={
          held?.code === "change_too_soon"
            ? (waiting ?? t("errors.change_too_soon"))
            : t("load.failed.press")
        }
      />
    </SafeAreaView>
  );
}
