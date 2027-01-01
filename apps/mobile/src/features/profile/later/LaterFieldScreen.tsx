import { LATER_COMPANIONS, LATER_FIELD_ORDER, type ProfileFieldKey } from "@kuutti/schema";
import { useRouter } from "expo-router";
import { useEffect, useRef } from "react";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { KeyboardScrollView } from "@/components/KeyboardScrollView";
import { LoadFailedScreen, LoadingScreen } from "@/components/LoadFailed";
import { sayAloud } from "@/components/Notice";
import { ScreenHeader } from "@/components/ScreenHeader";
import { StepDots, StepFoot } from "@/components/step-frame";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { RevealProvider, useReveal } from "@/lib/reveal";
import { useHapticTap } from "@/theme/haptics";
import { ConfirmLeaveDialog, useConfirmLeave } from "../ConfirmLeave";
import { profileErrorText } from "../errorText";
import { FieldEditor } from "../FieldEditor";
import { carriesContact, writtenIn } from "../OwnWords";
import { countsAsAnswer } from "../progress";
import { useProfile } from "../useProfile";

/** The route of a later screen; the first one is where the profile list sends a person. */
export const laterPath = (field: ProfileFieldKey) => `/profile/later/${field}` as const;
export const FIRST_LATER_FIELD = LATER_FIELD_ORDER[0] as ProfileFieldKey;

/** A later screen opened for its one answer: back to where it was opened, not on through the questions (#542). */
export const laterAnswerPath = (field: ProfileFieldKey) =>
  ({ pathname: "/profile/later/[field]", params: { field, once: "1" } }) as const;

/**
 * Whether a later screen still asks something: its field is unanswered, or a
 * companion whose answer counts is (other nicotine on the smoking screen; not
 * the job title, a typed hobby, hide-me-from-my-field, or the school and the
 * guild beside the education, #677). Without the companion, someone who had answered
 * smoking before other nicotine existed was never asked it here (#239).
 */
export function screenOpen(fields: Record<string, unknown>, key: ProfileFieldKey): boolean {
  const companions = LATER_COMPANIONS[key] ?? [];
  return (
    fields[key] === undefined ||
    companions.some((companion) => countsAsAnswer(companion) && fields[companion] === undefined)
  );
}

/**
 * The fields a later screen draws: its own and its companions, or only the
 * companions still open where all of them count and its own is answered (#616):
 * someone who answered smoking before other nicotine existed is asked other
 * nicotine alone, and took smoking shown again, already chosen, for a mistake.
 * With its own still open it draws them all: that question leads to the others
 * in its words ("Vapes, snus and pouches come next."), and vaping moved from
 * the one to the other (#958).
 * Read off the stored document, so that a half answered on the screen stays
 * in view. A screen opened for its one answer (`once`) draws them all, its
 * field being the reason it was opened, as does the profile's own section.
 */
export function laterFieldsShown(
  saved: Record<string, unknown>,
  key: ProfileFieldKey,
  once: boolean,
): readonly ProfileFieldKey[] {
  const all = [key, ...(LATER_COMPANIONS[key] ?? [])];
  if (once || !all.slice(1).every(countsAsAnswer)) return all;
  const open = all.filter((field) => saved[field] === undefined);
  return open.length > 0 && open[0] !== key ? open : all;
}

/** The first later screen after the index that still asks something; none when every one is done. */
function nextUnanswered(
  fields: Record<string, unknown>,
  afterIndex: number,
): ProfileFieldKey | undefined {
  return LATER_FIELD_ORDER.find((key, i) => i > afterIndex && screenOpen(fields, key));
}

/** How many of the later screens the draft has done, of how many there are. */
export function laterProgress(fields: Record<string, unknown>): {
  answered: number;
  total: number;
} {
  return {
    answered: LATER_FIELD_ORDER.filter((key) => !screenOpen(fields, key)).length,
    total: LATER_FIELD_ORDER.length,
  };
}

/**
 * What one says about oneself, one question per screen, in the profile's order
 * (#148, #912, TD-16), for whoever has not answered it: what was skipped after
 * the bank (`identity/after`), and having kids, wanting them and smoking for
 * somebody from before #958. One button at the foot, onboarding's (the
 * maintainer, 01/01/2027): "Skip", white, which writes nothing, until something
 * is answered, and then "Continue", which saves the whole document and moves on.
 * The article 9 fields carry no note on their consent: Settings is the one place for it (#239). The last screen leads to
 * the optional e-mail, which is the account's. Opened for one answer (`once`,
 * from a deal-breaker's row or its "Answer it"), the button and the arrow go
 * back to the screen that opened it (#542).
 */
export function LaterFieldScreen({ field, once = false }: { field: string; once?: boolean }) {
  const { t } = useT();
  const router = useRouter();
  const tap = useHapticTap();
  const profile = useProfile();
  const index = LATER_FIELD_ORDER.indexOf(field as ProfileFieldKey);
  // Anything that is not a later field goes to the first one: a typed address, an old link.
  useEffect(() => {
    if (index < 0) router.replace(laterPath(FIRST_LATER_FIELD));
  }, [index, router]);
  // "The rest" means what is unanswered (#148): a person sent to the first
  // field who answered it already lands on the first unanswered one instead
  // (09/10/2026: Sanna opened on Kids, answered twice over). Once, on entry;
  // answering the first field here must not bounce the screen.
  const entered = useRef(false);
  const loadedFields = profile.status === "ready" ? profile.draft.fields : null;
  const key = index < 0 ? null : (LATER_FIELD_ORDER[index] as ProfileFieldKey);
  useEffect(() => {
    if (once || index !== 0 || !key || !loadedFields || entered.current) return;
    entered.current = true;
    if (screenOpen(loadedFields, key)) return;
    const next = nextUnanswered(loadedFields, 0);
    if (next) router.replace(laterPath(next));
  }, [once, index, key, loadedFields, router]);
  const leaving = useConfirmLeave(profile.status === "ready" && profile.dirty, () => update(saved));
  // Left while its save was on the way, the screen moves on no more: with
  // `once`, a second pop would take what opened it.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const { scrollProps, reveal } = useReveal();
  if (index < 0 || !key) return null;

  if (profile.status === "loading") {
    return <LoadingScreen />;
  }
  if (profile.status === "error") {
    return <LoadFailedScreen error={profile.error} onRetry={() => void profile.reload()} />;
  }
  const { draft, saved, update } = profile;
  const asked = laterFieldsShown(saved.fields, key, once);
  // Nothing answered here and nothing taken away: the one button passes over the question.
  const passing = !profile.dirty && asked.every((each) => draft.fields[each] === undefined);
  // Onward to the next field without an answer; answered ones are the profile screen's to change.
  const moveOn = () => {
    if (once) {
      // Saved or passed over a breath ago, which the leaving must not ask about.
      leaving.letGo();
      router.back();
      return;
    }
    const next = nextUnanswered(draft.fields, index);
    if (next) router.push(laterPath(next));
    else router.push("/account/email");
  };

  return (
    <SafeAreaView className="flex-1 bg-background">
      {/* Out of the questions in one step, wherever they were opened from: each
          one is pushed on the last, so a plain back would step back one. */}
      <ScreenHeader
        title={t("profile.later.title")}
        backLabel={t(once ? "profile.later.backOnce" : "profile.later.back")}
        onBack={() => (once ? router.back() : router.dismissTo("/profile"))}
      />
      <RevealProvider value={reveal}>
        <KeyboardScrollView
          {...scrollProps}
          contentContainerClassName="gap-[14px] px-[20px] pb-[24px] pt-[14px]"
        >
          {/* Onboarding's dots in place of the count (the maintainer, 01/01/2027):
              filled where a question is answered, so one passed over stays open
              in sight. A screen reader hears the count. */}
          <View
            accessible
            accessibilityLabel={t("profile.later.progress", laterProgress(draft.fields))}
            accessibilityLiveRegion="polite"
            className="items-center"
          >
            <StepDots
              current={index}
              done={LATER_FIELD_ORDER.map((each) => !screenOpen(draft.fields, each))}
            />
          </View>
          {asked.map((shown) => (
            <FieldEditor key={shown} field={shown} draft={draft} update={update} />
          ))}

          {profile.notice?.kind === "error" && (
            <Text accessibilityLiveRegion="assertive">{profileErrorText(profile.notice, t)}</Text>
          )}
          <StepFoot
            onward={{
              label: t(passing ? "onboarding.after.skip" : "onboarding.continue"),
              past: passing,
              disabled: profile.saving || carriesContact(...writtenIn(draft.fields)),
              onPress: () => {
                tap();
                if (passing) {
                  moveOn();
                  return;
                }
                // The buttons go read-only for that breath: heard, not drawn (#581).
                sayAloud(t("profile.saving"));
                void profile.save().then((refusal) => {
                  if (!refusal && here.current) moveOn();
                });
              },
            }}
          />
        </KeyboardScrollView>
      </RevealProvider>
      <ConfirmLeaveDialog {...leaving} />
    </SafeAreaView>
  );
}
