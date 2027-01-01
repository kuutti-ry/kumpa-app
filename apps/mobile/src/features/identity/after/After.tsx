import type { PlainMessageKey } from "@kuutti/i18n";
import {
  AGE_MAX,
  AGE_MIN,
  type AgeWindow,
  type OnboardingStatus,
  PAGE_FIELDS,
  type VoiceQuestionKey,
} from "@kuutti/schema";
import { useEffect, useRef, useState } from "react";
import { BackHandler, Platform, type ScrollView } from "react-native";
import { CardNote } from "@/components/CardNote";
import { LoadFailedScreen, LoadingScreen } from "@/components/LoadFailed";
import { sayAloud, useSpokenOnIos } from "@/components/Notice";
import { StepFoot, StepFrame } from "@/components/step-frame";
import {
  fetchVoice,
  forgetRecording,
  type Recording,
  saveVoice,
  useVoiceQuestions,
  VoiceRecorder,
} from "@/features/media";
import {
  AgeWindowPicker,
  BioEditor,
  CardLine,
  captionOf,
  carriesContact,
  changesOf,
  defaultAgeWindow,
  FieldEditor,
  profileErrorText,
  savePreferences,
  useProfile,
  VOICE_REFUSALS,
  withChanges,
  writtenIn,
} from "@/features/profile";
import { codeOf } from "@/lib/api";
import { useT } from "@/lib/locale";
import { within } from "@/lib/within";
import { useHapticTap } from "@/theme/haptics";
import { SAVING_WAIT_MS } from "../onboarding/save-held";
import { endAfter, markAfter } from "./mark";
import { type AfterAt, type AfterStep, fieldsOf, openAt, wayOf } from "./steps";

/** Each screen's question, or what its questions are about. */
const TITLES: Record<AfterStep, PlainMessageKey> = {
  ages: "onboarding.age.title",
  monogamy: "profile.field.monogamy",
  voice: "voice.title",
  hobbies: "profile.field.hobbies",
  religion: "profile.field.religion",
  work: "onboarding.about.work",
  drinking: "onboarding.about.drinking",
  politics: "profile.field.politics",
  exercise: "profile.field.exercise",
  zodiac: "profile.field.zodiac",
  pets: "profile.field.pets",
  bio: "onboarding.bio.title",
};

/** One question answered aloud (ADR-086): the question picked, and what was said. */
type Spoken = { question: VoiceQuestionKey | null; recording: Recording | null };

/** The ages the person chose: every account is made with 18 to 99, which says nothing of them. */
const chosenAges = ({ preferences }: OnboardingStatus): AgeWindow | null => {
  const ages = preferences.ageWindow;
  return ages === null || (ages.min === AGE_MIN && ages.max === AGE_MAX) ? null : ages;
};

/**
 * What nobody has to answer, asked of a new account after the bank (#958; the
 * maintainer, 31/12/2026): twelve screens with one button each, "Skip" while
 * nothing is answered and "Continue", which saves, once something is (the
 * maintainer, 01/01/2027). The ages start five years either side of the
 * person's own, which is an answer, and until it is saved the account has the
 * 18 to 99 every one is made with. Back goes to the screen before, with what was saved
 * there. An app closed meanwhile opens on the same screen (`mark.ts`). A save
 * that does not get through says so, and the person goes on without it. One
 * that is slow lands behind the next screen, or is sent again by its Continue;
 * the ages, the recording and the last words have nothing behind them that
 * would, so those say it where they are. The screen keeps its own state
 * and reads the profile itself: a status that could not be read behind it
 * takes nothing typed away.
 */
export function After({
  at,
  status,
  onEnd,
}: {
  at: AfterAt;
  status: OnboardingStatus;
  onEnd: () => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  const profile = useProfile();
  const { draft, update } = profile;
  const consented = status.consents.specialCategory !== null;
  const [voiced, setVoiced] = useState(false);
  const [step, setStep] = useState<AfterStep>(() => openAt(at, { consented, voiced }));
  const [ages, setAges] = useState(() => chosenAges(status) ?? defaultAgeWindow(status.age));
  /** The ages as they were last saved; null while the account has the ones it was made with. */
  const [agesSaved, setAgesSaved] = useState(() => chosenAges(status));
  const [spoken, setSpoken] = useState<Spoken>({ question: null, recording: null });
  const voiceQuestions = useVoiceQuestions(
    spoken.question,
    draft.prompts.map((prompt) => prompt.key),
  );
  /** What of it was saved, for whoever comes back to the screen. */
  const [said, setSaid] = useState<Spoken>({ question: null, recording: null });
  /** The microphone is open: the ways on wait for it to close. */
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Why the last save did not get through. */
  const [refusal, setRefusal] = useState<string | null>(null);
  useSpokenOnIos(refusal);

  const way = wayOf({ consented, voiced }, step);
  const place = way.indexOf(step);
  const before = way[place - 1];
  const next = way[place + 1];

  useEffect(() => {
    void markAfter(step);
  }, [step]);

  // Asked once: an app from before #958 had the voice answer before the bank,
  // and one that cannot be read is asked for, since the API keeps the newest.
  useEffect(() => {
    void fetchVoice().then(
      (voice) => setVoiced(voice !== null),
      () => undefined,
    );
  }, []);

  // The recordings made here are on the phone for as long as the screens stand.
  const recorded = useRef<Recording[]>([]);
  useEffect(
    () => () => {
      for (const recording of recorded.current) forgetRecording(recording);
    },
    [],
  );
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const scroll = useRef<ScrollView>(null);
  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [step]);

  const end = () => {
    void endAfter();
    onEnd();
  };
  /** What the screen had when it opened, a save still on its way from the one before among it. */
  const opened = useRef({ draft, ages, spoken });
  // As it stood at the step's start, or at the profile's first read, not as it is changed since.
  useEffect(() => {
    opened.current = { draft, ages, spoken };
  }, [step, profile.status]);
  /**
   * Goes to another screen, or on from the last, without what this one changed:
   * another's button would save it unasked. Its own questions alone go back to
   * how it found them, and not to what is saved: an answer of the screen before
   * can still be on its way there, and what the account was given meanwhile
   * stays.
   */
  const leave = (to: AfterStep | undefined) => {
    setRefusal(null);
    const found = opened.current;
    const own = new Set<string>(
      step in PAGE_FIELDS ? PAGE_FIELDS[step as keyof typeof PAGE_FIELDS] : [],
    );
    const changed = changesOf(draft, found.draft);
    const ofOwn = <T,>(record: Record<string, T> | undefined) =>
      Object.fromEntries(Object.entries(record ?? {}).filter(([field]) => own.has(field)));
    update(
      withChanges(draft, {
        ...(step === "bio" ? { bio: found.draft.bio } : {}),
        fields: ofOwn(changed.fields),
        hidden: ofOwn(changed.hidden),
      }),
    );
    setAges(found.ages);
    setSpoken(found.spoken);
    if (to) setStep(to);
    else end();
  };
  const passBy = () => {
    tap();
    leave(next);
  };

  const backRef = useRef<() => boolean>(() => false);
  backRef.current = () => {
    if (busy || listening) return true;
    if (before === undefined) return false;
    leave(before);
    return true;
  };
  // Android's back key steps back as the arrow does, and from the first leaves
  // the app; no other platform has the key, and the web warns at a listener.
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => backRef.current());
    return () => subscription.remove();
  }, []);

  const saveAges = async (): Promise<string | null> => {
    if (agesSaved !== null && ages.min === agesSaved.min && ages.max === agesSaved.max) return null;
    try {
      await savePreferences({ ageWindow: ages });
      setAgesSaved(ages);
      return null;
    } catch {
      return t("load.failed.press");
    }
  };
  const saveSpoken = async (): Promise<string | null> => {
    const { question, recording } = spoken;
    const same = question === said.question && recording?.uri === said.recording?.uri;
    if (question === null || recording === null || same) {
      setSpoken(said);
      return null;
    }
    sayAloud(t("voice.saving"));
    try {
      await saveVoice({ ...recording, question });
      setSaid(spoken);
      return null;
    } catch (error) {
      return t(VOICE_REFUSALS.get(codeOf(error) ?? "") ?? "load.failed.press");
    }
  };
  const saveAnswers = async (): Promise<string | null> => {
    if (!profile.dirty) return null;
    const refused = await profile.save();
    return refused && profileErrorText(refused, t);
  };
  const saveStep = step === "ages" ? saveAges : step === "voice" ? saveSpoken : saveAnswers;
  const goOn = async () => {
    tap();
    setRefusal(null);
    setBusy(true);
    let answered = false;
    const saving = saveStep().finally(() => {
      answered = true;
    });
    const told = step === "voice" ? await saving : await within(SAVING_WAIT_MS, saving);
    if (!live.current) return;
    // Behind another screen the next Continue sends the profile's answers again;
    // nothing would send the ages again, or the words of the last screen.
    const sentAgain = next !== undefined && step !== "ages";
    const refused = told ?? (answered || sentAgain ? null : t("load.failed.press"));
    setBusy(false);
    if (refused !== null) setRefusal(refused);
    else if (next) setStep(next);
    else end();
  };

  const ofTheProfile = step !== "ages" && step !== "voice";
  if (ofTheProfile && profile.status === "loading") return <LoadingScreen />;
  if (ofTheProfile && profile.status === "error") {
    return (
      <LoadFailedScreen
        error={profile.error}
        onRetry={() => void profile.reload()}
        // The rest of them are the profile's too.
        other={{ label: t("onboarding.without"), onPress: end }}
      />
    );
  }

  const fields = fieldsOf(step);
  const [only] = fields;
  const alone = fields.length === 1 ? only : undefined;
  // What a screen of several questions counts: its questions, not the switch among them.
  const counted = fields.filter((field) => field !== "hideFromField");
  const answers = draft.fields as Record<string, unknown>;
  // A question picked and not answered aloud is no answer yet.
  const filled =
    step === "ages" ||
    (step === "voice" && spoken.recording !== null) ||
    (step === "bio" && (draft.bio ?? "").trim() !== "") ||
    fields.some((field) => answers[field] !== undefined);
  const held = busy || listening;
  return (
    <StepFrame
      scroll={scroll}
      back={
        before && {
          label: t("signIn.stage.back"),
          disabled: held,
          onPress: () => leave(before),
        }
      }
      progress={{ kind: "more", step: place + 1, total: way.length }}
      corner={step === "voice" ? voiceQuestions.others : undefined}
      title={t(TITLES[step])}
      // Of several questions each says its own.
      explain={
        step === "ages" || step === "voice" || step === "bio"
          ? captionOf(t, step)
          : alone && captionOf(t, alone)
      }
      refusal={refusal}
      note={
        alone ? (
          <CardLine field={alone} draft={draft} update={update} />
        ) : (
          fields.length === 0 && <CardNote kind={step === "ages" ? "nobody" : "words"} />
        )
      }
      foot={
        <StepFoot
          onward={{
            label: t(filled ? "onboarding.continue" : "onboarding.after.skip"),
            // It saves as Continue does: an answer given before and taken away here goes,
            // but for the voice answer, which stays until another is saved.
            past: !filled,
            disabled: held || carriesContact(draft.bio, ...writtenIn(draft.fields)),
            onPress: () => void goOn(),
          }}
          answered={
            counted.length > 1
              ? {
                  answered: counted.filter((field) => answers[field] !== undefined).length,
                  total: counted.length,
                }
              : undefined
          }
          others={
            refusal === null
              ? undefined
              : [{ label: t("onboarding.without"), disabled: held, onPress: passBy }]
          }
        />
      }
    >
      {step === "ages" && <AgeWindowPicker ages={ages} onChange={setAges} />}

      {step === "voice" && (
        <VoiceRecorder
          questions={voiceQuestions.offered}
          question={spoken.question}
          recording={spoken.recording}
          onQuestion={(question) => setSpoken((now) => ({ ...now, question }))}
          onRecording={(recording) => {
            if (recording) recorded.current.push(recording);
            setSpoken((now) => ({ ...now, recording }));
          }}
          onBusy={setListening}
        />
      )}

      {fields.map((field) => (
        <FieldEditor
          key={field}
          field={field}
          draft={draft}
          update={update}
          untitled={field === alone}
          lineApart={field === alone}
        />
      ))}

      {step === "bio" && <BioEditor untitled draft={draft} update={update} />}
    </StepFrame>
  );
}
