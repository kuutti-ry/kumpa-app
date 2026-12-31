import type { PlainMessageKey } from "@kuutti/i18n";
import { DISPLAY_NAME_MAX, type ProfileUpdate } from "@kuutti/schema";
import { useRouter } from "expo-router";
import { type ReactNode, useEffect, useRef } from "react";
import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { KeyboardScrollView } from "@/components/KeyboardScrollView";
import { LoadFailedScreen, LoadingScreen } from "@/components/LoadFailed";
import { ScreenHeader } from "@/components/ScreenHeader";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { RevealProvider, useReveal } from "@/lib/reveal";
import { BioEditor } from "./BioEditor";
import { ConfirmLeaveDialog } from "./ConfirmLeave";
import { profileErrorText } from "./errorText";
import { FieldEditor } from "./FieldEditor";
import { fieldLabelKey } from "./keys";
import { NeededNote } from "./NeededNote";
import { carriesContact, OwnWords } from "./OwnWords";
import { usePrompts } from "./PromptsEditor";
import { promptsProgress } from "./progress";
import {
  INTENT_SECTION,
  isNeeded,
  isSection,
  SECTION_TITLES,
  type SectionId,
  type SectionItem,
  sectionAnswerPath,
  sectionItems,
  sectionPath,
} from "./sections";
import { type HeldDraft, useProfile } from "./useProfile";
import { useRefusedDraft, useSaveOnLeave } from "./useSaveOnLeave";

type Update = (patch: Partial<ProfileUpdate>) => void;

/** The field's own name over it, which says where the name is seen: the profile's and onboarding's (#581). */
export function NameEditor({
  value,
  onChange,
}: {
  value: string;
  onChange: (name: string) => void;
}) {
  const { t } = useT();
  return (
    <View className="gap-[8px]">
      <Text variant="muted">{t("profile.displayName.label")}</Text>
      <OwnWords
        accessibilityLabel={t("profile.displayName.label")}
        placeholder={t("profile.displayName.placeholder")}
        value={value}
        maxLength={DISPLAY_NAME_MAX}
        autoCapitalize="words"
        onChangeText={onChange}
      />
    </View>
  );
}

/** The person's own words that an item of a section shows in a field. */
const wordsOf = (item: SectionItem, draft: ProfileUpdate): (string | null | undefined)[] =>
  item === "displayName"
    ? [draft.displayName]
    : item === "bio"
      ? [draft.bio]
      : item === "prompts"
        ? draft.prompts.map((prompt) => prompt.answer)
        : item === "occupationTitle"
          ? [draft.fields.occupationTitle]
          : item === "universityAbroad"
            ? [draft.fields.universityAbroad]
            : [];

function ItemEditor({
  item,
  draft,
  update,
  title,
  prompts,
}: {
  item: SectionItem;
  draft: ProfileUpdate;
  update: Update;
  /** Its screen's own title: a field of that name does not say it again. */
  title: PlainMessageKey;
  /** The questions picked, or the list while there is none. */
  prompts: ReactNode;
}) {
  const { t } = useT();
  if (item === "displayName") {
    return (
      <NameEditor value={draft.displayName} onChange={(displayName) => update({ displayName })} />
    );
  }
  if (item === "bio") return <BioEditor untitled draft={draft} update={update} />;
  if (item === "prompts") {
    return (
      <>
        <View className="gap-[4px]">
          <Text>{t("profile.prompts.explain")}</Text>
          <Text variant="muted" accessibilityLiveRegion="polite">
            {t("profile.later.progress", promptsProgress(draft.prompts))}
          </Text>
        </View>
        {prompts}
      </>
    );
  }
  return (
    <FieldEditor
      field={item}
      draft={draft}
      update={update}
      untitled={title === fieldLabelKey(item)}
      needed={isNeeded(item)}
    />
  );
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
  const section = isSection(id) ? id : null;
  // The list of questions stands in the section's place while one is picked,
  // and is the section itself while there is none.
  const prompts = usePrompts(draft.prompts, (next) => update({ prompts: next }));
  const { over: choosing, close, at } = prompts;
  const list = useRef<ScrollView>(null);
  // The next ten questions start at the top, wherever the last ones were left.
  useEffect(() => {
    list.current?.scrollTo({ y: 0, animated: false });
  }, [at]);
  const { scrollProps, reveal } = useReveal(list);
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

  const items = sectionItems(section);
  // Contact details are said under the field that carries them, and once is
  // enough; without such a field here the refusal has no other place.
  const saidAtField =
    profile.notice?.kind === "error" &&
    profile.notice.code === "text_contact_details" &&
    items.some((item) => carriesContact(...wordsOf(item, draft)));

  if (choosing) {
    return (
      <SafeAreaView className="flex-1 bg-background">
        <ScreenHeader title={prompts.title} backLabel={t("signIn.stage.back")} onBack={close}>
          {prompts.corner}
        </ScreenHeader>
        <ScrollView
          ref={list}
          contentContainerClassName="px-[20px] pb-[24px] pt-[14px]"
          alwaysBounceVertical={false}
        >
          {prompts.choices}
        </ScrollView>
      </SafeAreaView>
    );
  }
  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScreenHeader
        title={t(SECTION_TITLES[section])}
        backLabel={t(
          once
            ? "profile.later.backOnce"
            : section === INTENT_SECTION
              ? "profile.seek.back"
              : "profile.section.back",
        )}
      >
        {section === "prompts" && prompts.open && prompts.corner}
      </ScreenHeader>
      <RevealProvider value={reveal}>
        <KeyboardScrollView
          {...scrollProps}
          contentContainerClassName="gap-[14px] px-[20px] pb-[24px] pt-[14px]"
        >
          {profile.notice?.kind === "error" && !saidAtField && (
            <Text accessibilityLiveRegion="assertive">{profileErrorText(profile.notice, t)}</Text>
          )}

          {section === INTENT_SECTION && <Text>{t("profile.seek.intent.explain")}</Text>}

          {/* No note on the article 9 consent over politics and religion: Settings is the
            one place that names it and takes it back (ADR-019 §4, #204, #239). */}
          {items.map((item) => (
            <ItemEditor
              key={item}
              item={item}
              draft={draft}
              update={update}
              title={SECTION_TITLES[section]}
              prompts={prompts.open ? prompts.choices : prompts.cards}
            />
          ))}
          {/* What a star means, where one stands (#616): a page that asks one thing has it on the list's row. */}
          {items.length > 1 && items.some(isNeeded) && <NeededNote />}
        </KeyboardScrollView>
      </RevealProvider>

      <ConfirmLeaveDialog {...leaving} reason={profileErrorText(profile.notice, t)} />
    </SafeAreaView>
  );
}
