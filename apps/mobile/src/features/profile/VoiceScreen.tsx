import { type PlainMessageKey, voiceQuestion } from "@kuutti/i18n";
import type { VoiceAnswer, VoiceQuestionKey, VoiceRejectionReason } from "@kuutti/schema";
import Check from "lucide-react-native/icons/check";
import CircleX from "lucide-react-native/icons/circle-x";
import Hourglass from "lucide-react-native/icons/hourglass";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { LoadFailedScreen, LoadingScreen } from "@/components/LoadFailed";
import { Notice, sayAloud, sayOnIos } from "@/components/Notice";
import { ScreenHeader } from "@/components/ScreenHeader";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import {
  fetchVoice,
  forgetRecording,
  type Recording,
  removeVoice,
  saveVoice,
  useVoiceQuestions,
  VoicePlayer,
  VoiceRecorder,
} from "@/features/media";
import { codeOf } from "@/lib/api";
import { useT } from "@/lib/locale";
import { RevealProvider, useReveal, useRevealOn } from "@/lib/reveal";
import { useHapticTap } from "@/theme/haptics";
import { Caption } from "./Caption";
import { ConfirmLeaveDialog, useConfirmLeave } from "./ConfirmLeave";
import { fetchProfile } from "./client";

export const VOICE_PATH = "/profile/voice" as const;

/** A recording that was refused says why, in words from a list, as a photo does. */
const REJECTED_TEXT: Record<VoiceRejectionReason, PlainMessageKey> = {
  contact_details: "voice.rejected.contact_details",
  hateful: "voice.rejected.hateful",
  sexual: "voice.rejected.sexual",
  threatening: "voice.rejected.threatening",
  someone_else: "voice.rejected.someone_else",
  nothing_heard: "voice.rejected.nothing_heard",
  other: "voice.rejected.other",
  not_reviewed: "voice.rejected.not_reviewed",
};

/** The API's refusals of a recording that say what to do about it; anything else is asked for again. */
export const VOICE_REFUSALS: ReadonlyMap<string, PlainMessageKey> = new Map([
  ["voice_too_short", "errors.voice_too_short"],
  ["voice_too_long", "errors.voice_too_long"],
  ["voice_unsupported", "errors.voice_unsupported"],
]);

/**
 * While the machine listens the screen asks again, every two seconds for about
 * a minute: the check takes as long as the recording, thirty seconds at most,
 * and a little more (ADR-086 §3).
 */
const ASK_AGAIN_MS = 2_000;
const ASK_AGAIN_TIMES = 30;

type State =
  | { status: "loading" }
  | { status: "error"; error: unknown }
  | {
      status: "ready";
      voice: VoiceAnswer | null;
      /** The questions answered in writing, which are not offered here. */
      taken: readonly string[];
    };

/**
 * The profile's voice answer (ADR-086): the recording others hear, or will
 * once it is approved, with the way to make another and to take it away; or,
 * with none, the questions and the recorder as onboarding has them. One is
 * recorded over nothing until it is saved: the one others hear stays, and
 * leaving with one that is not saved is asked about first.
 */
export function VoiceScreen() {
  const { t } = useT();
  const tap = useHapticTap();
  const [state, setState] = useState<State>({ status: "loading" });
  /** The questions and the recorder are open over a recording that is up. */
  const [again, setAgain] = useState(false);
  const recorder = useRef(again);
  recorder.current = again;
  const [question, setQuestion] = useState<VoiceQuestionKey | null>(null);
  const [recording, setRecording] = useState<Recording | null>(null);
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [refusal, setRefusal] = useState<PlainMessageKey | null>(null);

  const load = useCallback(async () => {
    setState({ status: "loading" });
    try {
      const [voice, { profile }] = await Promise.all([fetchVoice(), fetchProfile()]);
      const taken = (profile?.prompts ?? []).map((prompt) => prompt.key);
      setState({ status: "ready", voice, taken });
    } catch (error) {
      setState({ status: "error", error });
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  /** The recording a machine is listening to; one that waits for a person is not asked about. */
  const checked =
    state.status === "ready" && state.voice?.state === "pending" ? state.voice.id : null;
  useEffect(() => {
    if (checked === null) return;
    let left = ASK_AGAIN_TIMES;
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      // A read that fails leaves the words as they stand, and the next one asks again.
      const now = await fetchVoice().catch(() => null);
      if (gone) return;
      if (now?.id === checked && now.state !== "pending") {
        setState((was) =>
          was.status === "ready" && was.voice?.id === checked ? { ...was, voice: now } : was,
        );
        // One that goes on to a person is in review as before: nothing new to say. Nor is
        // it said over the recorder, which would hear it.
        if (now.state !== "queued" && !recorder.current) sayOnIos(t(standingOf(now)[1]));
        return;
      }
      left -= 1;
      if (left > 0) timer = setTimeout(() => void ask(), ASK_AGAIN_MS);
    };
    timer = setTimeout(() => void ask(), ASK_AGAIN_MS);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [checked, t]);

  /** The recording on the screen and its file: another one, or none, takes its place. */
  const file = useRef<Recording | null>(null);
  const change = useCallback((next: Recording | null) => {
    if (file.current) forgetRecording(file.current);
    file.current = next;
    setRecording(next);
  }, []);
  useEffect(
    () => () => {
      if (file.current) forgetRecording(file.current);
    },
    [],
  );
  const { scrollProps, reveal } = useReveal();
  const leaving = useConfirmLeave(recording !== null || listening, () => change(null));
  const { offered, others } = useVoiceQuestions(
    question,
    // The one being recorded again is offered whatever was written since.
    state.status === "ready" ? state.taken.filter((key) => key !== question) : [],
  );

  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") {
    return <LoadFailedScreen error={state.error} onRetry={() => void load()} />;
  }
  const { voice } = state;
  const shown = again ? null : voice;

  const press = async (work: () => Promise<void>) => {
    tap();
    setBusy(true);
    setRefusal(null);
    try {
      await work();
    } catch (error) {
      setRefusal(VOICE_REFUSALS.get(codeOf(error) ?? "") ?? "load.failed.press");
    } finally {
      setBusy(false);
    }
  };
  const save = (said: Recording, asked: VoiceQuestionKey) =>
    press(async () => {
      sayAloud(t("voice.saving"));
      const saved = await saveVoice({ ...said, question: asked });
      setState({ ...state, voice: saved });
      change(null);
      setAgain(false);
      sayAloud(t("voice.saved"));
    });
  const remove = () =>
    press(async () => {
      await removeVoice();
      setState({ ...state, voice: null });
      setQuestion(null);
    });

  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScreenHeader title={t("voice.row")} backLabel={t("profile.section.back")}>
        {!shown && others}
      </ScreenHeader>
      <ScrollView
        {...scrollProps}
        contentContainerClassName="flex-grow gap-[14px] p-[20px]"
        alwaysBounceVertical={false}
      >
        {shown ? (
          <>
            <View className="gap-[10px] rounded-[16px] border-2 border-solid border-stroke bg-card p-[14px]">
              <Text variant="question">{voiceQuestion(t, shown.question)}</Text>
              <VoicePlayer
                key={shown.id}
                id={shown.id}
                durationMs={shown.durationMs}
                question={voiceQuestion(t, shown.question)}
              />
              <Standing voice={shown} />
            </View>
            {refusal !== null && <Notice refused words={t(refusal)} />}
            <Button
              variant="outline"
              disabled={busy}
              onPress={() => {
                tap();
                setQuestion(shown.question);
                setRefusal(null);
                setAgain(true);
              }}
            >
              {t("voice.again")}
            </Button>
            <Button
              variant="link"
              disabled={busy}
              onPress={() => {
                tap();
                setRemoving(true);
              }}
            >
              {t("voice.remove")}
            </Button>
          </>
        ) : (
          <RevealProvider value={reveal}>
            <Caption asked="voice" />
            <VoiceRecorder
              questions={offered}
              question={question}
              recording={recording}
              onQuestion={setQuestion}
              onRecording={change}
              onBusy={setListening}
            />
            <Sending shown={refusal ?? recording?.uri ?? null}>
              {refusal !== null && <Notice refused words={t(refusal)} />}
              <Button
                size="lg"
                disabled={busy || listening || recording === null || question === null}
                onPress={() => {
                  if (recording && question) void save(recording, question);
                }}
              >
                {t(busy ? "voice.saving" : "voice.save")}
              </Button>
            </Sending>
          </RevealProvider>
        )}
      </ScrollView>
      <ConfirmDialog
        open={removing}
        closeLabel={t("photos.dialog.close")}
        title={t("voice.remove.title")}
        body={t("voice.remove.body")}
        cancel={t("photos.remove.cancel")}
        confirm={t("voice.remove.confirm")}
        onCancel={() => setRemoving(false)}
        onConfirm={() => {
          setRemoving(false);
          void remove();
        }}
      />
      <ConfirmLeaveDialog {...leaving} />
    </SafeAreaView>
  );
}

/** The way to send the recording, under the recorder: brought into sight once there is one, and with why it was refused. */
function Sending({ shown, children }: { shown: string | null; children: ReactNode }) {
  const part = useRevealOn(shown);
  return (
    <View ref={part} className="gap-[14px]">
      {children}
    </View>
  );
}

/** Whether others hear it: a tick, an hourglass or a cross, and the words beside it, which say it all. */
const standingOf = ({ state, rejectionReason }: VoiceAnswer) =>
  state === "approved"
    ? ([Check, "voice.state.approved"] as const)
    : state === "rejected"
      ? ([CircleX, REJECTED_TEXT[rejectionReason ?? "other"]] as const)
      : ([Hourglass, "voice.state.pending"] as const);

function Standing({ voice }: { voice: VoiceAnswer }) {
  const { t } = useT();
  const [icon, words] = standingOf(voice);
  return (
    <View className="flex-row items-start gap-[8px]">
      <Icon as={icon} size={18} className="mt-[2px]" />
      <Text className="shrink" accessibilityLiveRegion="polite">
        {t(words)}
      </Text>
    </View>
  );
}
