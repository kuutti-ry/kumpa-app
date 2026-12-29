import { type PlainMessageKey, voiceQuestion } from "@kuutti/i18n";
import {
  VOICE_MAX_SECONDS,
  VOICE_ONLY_KEYS,
  VOICE_QUESTION_KEYS,
  type VoiceQuestionKey,
} from "@kuutti/schema";
import * as Sentry from "@sentry/react-native";
import { useEffect, useRef, useState } from "react";
import { Linking, View } from "react-native";
import { Choice } from "@/components/Choice";
import { Notice, sayAloud } from "@/components/Notice";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/locale";
import { useQuestionDeck } from "@/lib/question-deck";
import { useRevealOn } from "@/lib/reveal";
import { focusOnMount } from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";
import { keepRecording, type Recording } from "./files";
import { SoundRow } from "./SoundRow";
import { usePlayer } from "./usePlayer";
import { type Trouble, useRecorder } from "./useRecorder";

/** The seven questions the designers draw, in their order: four of the written ones and the voice's own three. */
const DRAWN: readonly VoiceQuestionKey[] = [
  "sunday",
  "first_date",
  "last_laugh",
  "ask_me",
  ...VOICE_ONLY_KEYS,
];
/** Every question there is, the drawn ones first: one list for good, which a phone's deck counts on. */
const QUESTIONS: readonly VoiceQuestionKey[] = [
  ...DRAWN,
  ...VOICE_QUESTION_KEYS.filter((key) => !DRAWN.includes(key)),
];

const TROUBLE: Record<Trouble, PlainMessageKey> = {
  permission: "voice.error.permission",
  microphone: "voice.error.microphone",
  cannot: "voice.error.cannot",
  tooShort: "voice.error.tooShort",
};

const PANEL = "gap-[10px] rounded-[16px] border-2 border-solid border-stroke bg-card p-[14px]";

/**
 * One question answered aloud, as the designers draw it ("Let them hear you",
 * ADR-086 §1, §2): seven questions, a button that brings others, and the
 * recorder under them, which waits for a question. The first seven are those
 * they draw; the rest come in an order of this phone's own (`question-deck.ts`).
 * The one picked stays in sight whatever others are brought, and may be changed
 * with the recording made: the person's own words are never thrown away. The
 * walk before the bank and the profile's page share it; the recording is a
 * file on the phone, and theirs to send, hold or forget.
 */
export function VoiceRecorder({
  question,
  recording,
  taken,
  onQuestion,
  onRecording,
  onBusy,
}: {
  question: VoiceQuestionKey | null;
  recording: Recording | null;
  /** Questions answered in writing already: they are not offered again. */
  taken: readonly string[];
  onQuestion: (question: VoiceQuestionKey) => void;
  /** A recording made, or null once the person wants another. */
  onRecording: (recording: Recording | null) => void;
  /** The microphone is open, or no longer: the page's way on waits meanwhile. */
  onBusy: (busy: boolean) => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  const { page, others } = useQuestionDeck({
    kept: "voiceDeck",
    keys: QUESTIONS,
    shown: DRAWN.length,
    standing: DRAWN.length,
    taken,
  });
  const offered = page ?? [];
  const shown =
    question === null || offered.includes(question)
      ? offered
      : [question, ...offered.slice(0, DRAWN.length - 1)];
  // The recorder stands under seven questions, below the fold of most phones: a
  // pick brings it into sight, not a page that opens with one picked before.
  const [picked, setPicked] = useState<VoiceQuestionKey | null>(null);
  // The button changes under the finger between recording and playing: a screen
  // reader is taken to the new one, but not to the first as the page opens.
  const changed = useRef(false);
  const swap = (next: Recording | null) => {
    changed.current = true;
    onRecording(next);
  };

  return (
    <View className="gap-[14px]">
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={t("voice.title")}
        className="gap-[10px]"
      >
        {shown.map((key) => (
          <Choice
            key={key}
            row
            label={voiceQuestion(t, key)}
            chosen={key === question}
            onPress={() => {
              tap();
              setPicked(key);
              onQuestion(key);
            }}
          />
        ))}
      </View>
      <Button
        variant="link"
        className="self-center"
        disabled={page === null}
        onPress={() => {
          tap();
          others();
          sayAloud(t("profile.prompts.othersShown"));
        }}
      >
        {t("profile.prompts.others")}
      </Button>
      {recording === null || question === null ? (
        <Record
          ready={question !== null}
          picked={picked}
          fresh={changed.current}
          onRecording={swap}
          onBusy={onBusy}
        />
      ) : (
        <Recorded
          key={recording.uri}
          recording={recording}
          question={voiceQuestion(t, question)}
          fresh={changed.current}
          onAgain={() => swap(null)}
        />
      )}
    </View>
  );
}

/** The recorder: a dot until it is pressed, a square while the microphone is open. */
function Record({
  ready,
  picked,
  fresh,
  onRecording,
  onBusy,
}: {
  ready: boolean;
  /** The question just picked, for which the page shows the recorder. */
  picked: VoiceQuestionKey | null;
  fresh: boolean;
  onRecording: (recording: Recording) => void;
  onBusy: (busy: boolean) => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  /** The phone had no room for the file. */
  const [unkept, setUnkept] = useState(false);
  const recorder = useRecorder(({ wav, durationMs }) => {
    try {
      onRecording(keepRecording(wav, durationMs));
      sayAloud(t("voice.recorded"));
    } catch {
      // Said under the button; what was recorded is gone, and the press can be made again.
      setUnkept(true);
    }
  });
  const recording = recorder.state === "recording";
  const busy = recorder.state !== "still";
  useEffect(() => {
    onBusy(busy);
    return () => onBusy(false);
  }, [busy, onBusy]);
  const panel = useRevealOn(unkept ? "unkept" : (recorder.trouble ?? picked));
  return (
    <View ref={panel} className={PANEL}>
      <SoundRow
        ref={fresh ? focusOnMount : undefined}
        sign={recording ? "stop" : "record"}
        label={t(recording ? "voice.stop" : "voice.record")}
        disabled={!ready || recorder.state === "starting"}
        at={recorder.seconds}
        total={VOICE_MAX_SECONDS}
        words={t(!ready ? "voice.pickFirst" : recording ? "voice.recording" : "voice.tapToRecord")}
        onPress={() => {
          setUnkept(false);
          if (recording) recorder.stop();
          else void recorder.start();
        }}
      />
      {unkept && <Notice refused words={t("load.failed.press")} />}
      {recorder.trouble !== null && <Notice refused words={t(TROUBLE[recorder.trouble])} />}
      {recorder.trouble === "permission" && (
        <Button
          variant="outline"
          onPress={() => {
            tap();
            // A phone whose settings cannot be opened is reported, the error alone.
            Linking.openSettings().catch((error: unknown) => Sentry.captureException(error));
          }}
        >
          {t("notifications.phone.openSettings")}
        </Button>
      )}
    </View>
  );
}

/** The recording just made, to listen to before anybody else can, and the way to make another. */
function Recorded({
  recording,
  question,
  fresh,
  onAgain,
}: {
  recording: Recording;
  question: string;
  fresh: boolean;
  onAgain: () => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  const player = usePlayer(async () => ({ uri: recording.uri }));
  const total = Math.floor(recording.durationMs / 1000);
  const panel = useRevealOn(fresh ? recording.uri : null);
  return (
    <View ref={panel} className={PANEL}>
      <SoundRow
        ref={fresh ? focusOnMount : undefined}
        sign={player.playing ? "pause" : "play"}
        label={player.playing ? t("voice.pause") : t("voice.play", { question })}
        at={Math.min(total, Math.floor(player.at))}
        total={total}
        words={t(player.playing ? "voice.pause" : "voice.recorded")}
        onPress={() => void player.toggle()}
      />
      {player.failed && <Notice refused words={t("voice.error.play")} />}
      <Button
        variant="link"
        className="self-start px-0"
        onPress={() => {
          tap();
          onAgain();
        }}
      >
        {t("voice.again")}
      </Button>
    </View>
  );
}
