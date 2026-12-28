import { DISPLAY_NAME_MAX, PROMPTS_MAX, type ProfileUpdate } from "@kuutti/schema";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { BackHandler, Platform, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { KeyboardScrollView } from "@/components/KeyboardScrollView";
import { LoadFailedScreen, LoadingScreen } from "@/components/LoadFailed";
import { NEEDED_MARK } from "@/components/RowGroup";
import { ScreenHeader } from "@/components/ScreenHeader";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { BioEditor } from "./BioEditor";
import { ConfirmLeaveDialog } from "./ConfirmLeave";
import { profileErrorText } from "./errorText";
import { FieldEditor } from "./FieldEditor";
import { NeededNote } from "./NeededNote";
import { PromptChoices, PromptsEditor } from "./PromptsEditor";
import { answeredPrompts } from "./progress";
import {
  findSection,
  INTENT_SECTION,
  type SectionId,
  type SectionItem,
  sectionAnswerPath,
  sectionPath,
  sectionTitleKey,
} from "./sections";
import { type HeldDraft, useProfile } from "./useProfile";
import { useRefusedDraft, useSaveOnLeave } from "./useSaveOnLeave";

type Update = (patch: Partial<ProfileUpdate>) => void;

/**
 * The field's own name over it: the basics' and onboarding's name step (#581).
 * In The basics it is starred as what a card needs (`needed`, #616); in
 * onboarding every step is, so nothing is.
 */
export function NameEditor({
  value,
  onChange,
  needed = false,
}: {
  value: string;
  onChange: (name: string) => void;
  needed?: boolean;
}) {
  const { t } = useT();
  return (
    <View className="gap-[8px]">
      <Text variant="muted">
        {needed
          ? `${t("profile.displayName.label")}${NEEDED_MARK}`
          : t("profile.displayName.label")}
      </Text>
      <Input
        accessibilityLabel={t("profile.displayName.label")}
        accessibilityHint={needed ? t("profile.needed.hint") : undefined}
        placeholder={t("profile.displayName.placeholder")}
        value={value}
        maxLength={DISPLAY_NAME_MAX}
        autoCapitalize="words"
        onChangeText={onChange}
      />
    </View>
  );
}

function ItemEditor({
  item,
  draft,
  update,
  onAddPrompt,
}: {
  item: SectionItem;
  draft: ProfileUpdate;
  update: Update;
  onAddPrompt: () => void;
}) {
  const { t } = useT();
  if (item === "displayName") {
    return (
      <NameEditor
        value={draft.displayName}
        onChange={(displayName) => update({ displayName })}
        needed
      />
    );
  }
  // Neither is needed for a card since #681, so neither is starred.
  if (item === "bio") return <BioEditor draft={draft} update={update} />;
  if (item === "prompts") {
    const progress = { answered: answeredPrompts(draft.prompts), total: PROMPTS_MAX };
    return (
      <>
        {/* How many are answered, and nothing more: the title above names the prompts (#239). */}
        <Text variant="muted" accessibilityLabel={t("profile.progress.answered", progress)}>
          {t("profile.progress.short", progress)}
        </Text>
        <PromptsEditor draft={draft} update={update} onAdd={onAddPrompt} />
      </>
    );
  }
  // The identity label is offered after a non-binary gender only, in
  // onboarding and on the gender screen (the registry's rule, #146, #552);
  // here it shows when it was given, to change or clear it, and is not
  // offered to everyone.
  if (item === "identityLabel" && draft.fields.identityLabel === undefined) return null;
  return <FieldEditor field={item} draft={draft} update={update} />;
}

/**
 * One section of the profile (#227): its editors only, and no Save button: it
 * saves on leaving (`useSaveOnLeave`), and a refusal brings it back with the
 * draft and the reason. Not a save per tap: a refused bio is best said on the
 * screen that holds it. Each section saves only its own changes onto the
 * document as stored (useProfile). What one is here for says beside its answer what the
 * answer does, and goes back to What you seek (#542). Opened for one answer
 * (`once`, from a deal-breaker's row or its "Answer it"), the arrow says it
 * goes back there.
 */
export function SectionScreen({ section: id, once = false }: { section: string; once?: boolean }) {
  const { t } = useT();
  const router = useRouter();
  const held = useRefusedDraft<HeldDraft>(id);
  const profile = useProfile(held);
  const { draft, update } = profile;
  const section = findSection(id);
  // The list of questions to add stands in the section's place while one is picked.
  const [choosing, setChoosing] = useState(false);
  // Android's back closes that list as its arrow does; no other platform has the key.
  useEffect(() => {
    if (!choosing || Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setChoosing(false);
      return true;
    });
    return () => subscription.remove();
  }, [choosing]);
  // Anything that is not a section goes to the list: a typed address, an old link.
  useEffect(() => {
    if (!section) router.replace("/profile");
  }, [section, router]);
  const leaving = useSaveOnLeave<HeldDraft>({
    screen: id,
    path: once ? sectionAnswerPath(id as SectionId) : sectionPath(id as SectionId),
    held: held !== undefined,
    save: () => {
      if (!profile.dirty) return null;
      const { changes } = profile;
      return profile.save().then((notice) => notice && { changes, notice });
    },
  });

  if (!section) return null;

  if (profile.status === "loading") {
    return <LoadingScreen />;
  }
  if (profile.status === "error") {
    return <LoadFailedScreen error={profile.error} onRetry={() => void profile.reload()} />;
  }

  if (choosing) {
    return (
      <SafeAreaView className="flex-1 bg-background">
        <ScreenHeader
          title={t("profile.prompts.pick")}
          backLabel={t("signIn.stage.back")}
          onBack={() => setChoosing(false)}
        />
        <ScrollView
          contentContainerClassName="px-[20px] pb-[24px] pt-[14px]"
          alwaysBounceVertical={false}
        >
          <PromptChoices
            draft={draft}
            onPick={(key) => {
              update({ prompts: [...draft.prompts, { key, answer: "" }] });
              setChoosing(false);
            }}
          />
        </ScrollView>
      </SafeAreaView>
    );
  }
  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScreenHeader
        title={t(sectionTitleKey(section.id))}
        backLabel={t(
          once
            ? "profile.later.backOnce"
            : section.id === INTENT_SECTION
              ? "profile.seek.back"
              : "profile.section.back",
        )}
      />
      <KeyboardScrollView contentContainerClassName="gap-[14px] px-[20px] pb-[24px] pt-[14px]">
        {profile.notice?.kind === "error" && (
          <Text accessibilityLiveRegion="assertive">{profileErrorText(profile.notice, t)}</Text>
        )}

        {section.id === INTENT_SECTION && <Text>{t("profile.seek.intent.explain")}</Text>}

        {/* No note on the article 9 consent over politics and religion: Settings is the
            one place that names it and takes it back (ADR-019 §4, #204, #239). */}
        {section.items.map((item) => (
          <ItemEditor
            key={item}
            item={item}
            draft={draft}
            update={update}
            onAddPrompt={() => setChoosing(true)}
          />
        ))}
        {/* What the name's star means, where it stands (#616). */}
        {section.items.includes("displayName") && <NeededNote />}
      </KeyboardScrollView>

      <ConfirmLeaveDialog {...leaving} reason={profileErrorText(profile.notice, t)} />
    </SafeAreaView>
  );
}
