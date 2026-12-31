import type { PlainMessageKey } from "@kuutti/i18n";
import {
  AGE_MAX,
  AGE_MIN,
  type AgeWindow,
  type Gender,
  type HiddenField,
  hiddenAtStart,
  PHOTOS_FOR_COMPLETENESS,
  PROMPTS_FOR_COMPLETENESS,
  type ProfileFields,
  type PromptAnswer,
  VOICE_MAX_SECONDS,
  type VoiceQuestionKey,
} from "@kuutti/schema";
import { useEffect, useRef, useState } from "react";
import { AppState, BackHandler, Platform, type ScrollView } from "react-native";
import { CardNote } from "@/components/CardNote";
import { StepFoot, StepFrame } from "@/components/step-frame";
import {
  forgetRecordings,
  PickedPhotos,
  type RecordedAnswer,
  type Recording,
  VoiceRecorder,
} from "@/features/media";
import {
  AgeWindowPicker,
  BioEditor,
  CardLine,
  carriesContact,
  FieldEditor,
  fieldLabelKey,
  GenderChips,
  type HomeAnswer,
  HomeEditor,
  NameEditor,
  NeededNote,
  promptsProgress,
  SeeksChips,
  usePrompts,
  withHeight,
  writtenIn,
} from "@/features/profile";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";
import {
  forgetPhoto,
  HELD_PHOTOS_MAX,
  type HeldAnswers,
  type HeldPhoto,
  holdAnswers,
  keepPhoto,
  withdrawHeldConsent,
} from "../held-answers";
import { bundledVersion, consentLocale } from "../onboarding/client";
import { SensitiveConsent } from "../SensitiveConsent";
import {
  counterOf,
  OPTIONAL_STEPS,
  STEP_FIELDS,
  startOf,
  stepAfter,
  stepBefore,
  WALK_DONE,
  type WalkStep,
} from "./steps";

/** The profile's part of what the walk asks, as the screens edit it before it is held. */
type Words = {
  fields: ProfileFields;
  hiddenFields: HiddenField[];
  bio: string | null;
  prompts: PromptAnswer[];
};

const wordsOf = (held: HeldAnswers | null): Words => ({
  fields: held?.fields ?? {},
  hiddenFields: hiddenAtStart(held?.fields ?? {}, held?.hiddenFields ?? []),
  bio: held?.bio ?? null,
  prompts: held?.prompts ?? [],
});

/** One question answered aloud (ADR-086), as its screen edits it: the question picked, and what was said. */
type Spoken = { question: VoiceQuestionKey | null; recording: Recording | null };

const spokenOf = (voice: RecordedAnswer | undefined): Spoken => ({
  question: voice?.question ?? null,
  recording: voice === undefined ? null : { uri: voice.uri, durationMs: voice.durationMs },
});

const homeOf = (held: HeldAnswers | null): HomeAnswer | null =>
  held?.postalCode === undefined
    ? null
    : { postalCode: held.postalCode, showArea: held.showArea === true };

/** Each screen's question, where it is not a field's own name. */
const TITLES: Partial<Record<WalkStep, PlainMessageKey>> = {
  name: "onboarding.name.title",
  gender: "onboarding.gender.title",
  identityLabel: "onboarding.identityLabel.title",
  height: "onboarding.height.title",
  home: "onboarding.home.title",
  education: "onboarding.about.education",
  languages: "onboarding.languages.title",
  seeks: "onboarding.seeks.title",
  ages: "onboarding.age.title",
  intent: "onboarding.intent.title",
  offer: "onboarding.offer.title",
  lifestyle: "onboarding.about.lifestyle",
  kids: "onboarding.about.kids",
  work: "onboarding.about.work",
  photos: "onboarding.photos.title",
  prompts: "profile.section.prompts.title",
  voice: "voice.title",
  bio: "profile.bio.label",
};

/** A line under a title that says what the answer does, where a screen has one. */
const EXPLAINS: Partial<Record<WalkStep, PlainMessageKey>> = {
  gender: "onboarding.gender.explain",
  identityLabel: "onboarding.identityLabel.explain",
  seeks: "onboarding.seeks.explain",
  intent: "onboarding.intent.explain",
  // What passing a question does, where the wireframe says it: on the first
  // that can be passed, and over the two about children.
  monogamy: "profile.later.explain",
  kids: "profile.later.explain",
  home: "profile.place.explain",
  offer: "onboarding.offer.body",
  hobbies: "profile.section.hobbies.summary",
  prompts: "profile.prompts.explain",
};

/** What a card shows of an answer that is no field of the registry: those have a box to tick (`CardLine`). */
const NOTES: Partial<Record<WalkStep, "always" | "nobody" | "words">> = {
  name: "always",
  gender: "always",
  seeks: "nobody",
  ages: "nobody",
  photos: "always",
  prompts: "words",
  voice: "words",
  bio: "words",
};

/**
 * Everything a newcomer answers before the bank, one screen at a time (#863,
 * ADR-010 §23; in the order of the maintainer's word of 28/12/2026): about
 * oneself; whom one looks for; the offer to tell more and, behind it, seven
 * screens nobody has to answer; then two photos, three of the hundred
 * questions and, for whoever wants, one answered aloud (ADR-086) and a few
 * words more. None needs the server:
 * the postal list and what a card shows of a home are on the phone, and the
 * photos are resized there. Where the API checks photos before the bank (#959,
 * ADR-090) each is shown to it as it is picked, and one it could not look at
 * goes on the list all the same. Each screen's answers are
 * held on the phone as its button leaves it (`holdAnswers`), with the screen
 * to go on from, so an app the system ends loses nothing but the consent for
 * sensitive answers, which the terms ask again; nothing else is sent, and the bank
 * login saves it all. A screen that may be passed says "Ask me later", which
 * leaves it as it was held. A text a person types is held to the plain-text
 * rule here, in the API's own words, since after the bank there is no screen
 * left to say it on. The consent is the person's at the phone: the switch
 * goes off when the app leaves the screen, and turning it off withdraws what
 * was held. The arrow, and Android's back, go to the screen before, and from
 * the first to the app's first screen.
 */
export function Walk({
  held,
  onHeld,
  onDone,
  onBack,
}: {
  held: HeldAnswers | null;
  onHeld: (held: HeldAnswers) => void;
  onDone: () => void;
  onBack: () => void;
}) {
  const { t, locale } = useT();
  const tap = useHapticTap();
  const [step, setStep] = useState<WalkStep>(() => startOf(held));
  // Kept with the answers, so a walk the system ended goes on the same way.
  const [skipped, setSkipped] = useState(held?.passed === true);
  const [name, setName] = useState(held?.name ?? "");
  const [gender, setGender] = useState<Gender | null>(held?.gender ?? null);
  const [seeks, setSeeks] = useState<Gender[]>(held?.seeks ?? []);
  const [consented, setConsented] = useState(held?.specialCategory !== undefined);
  const [ages, setAges] = useState<AgeWindow>(held?.ageWindow ?? { min: AGE_MIN, max: AGE_MAX });
  const [home, setHome] = useState(() => homeOf(held));
  const [written, setDraft] = useState<Words>(() => wordsOf(held));
  // What stands in the wheel's band is the answer, turned or not.
  const draft = step === "height" ? { ...written, fields: withHeight(written.fields) } : written;
  const update = (patch: Partial<Words>) => setDraft((now) => ({ ...now, ...patch }));
  const prompts = usePrompts(draft.prompts, (next) => update({ prompts: next }));
  const [spoken, setSpoken] = useState<Spoken>(() => spokenOf(held?.voice));
  const [busy, setBusy] = useState(false);
  /** The microphone is open: the ways on wait for it to close. */
  const [listening, setListening] = useState(false);
  /** The phone could not open the photos, or use or keep one of them: the way on without two stands from then on (#922). */
  const [photoTrouble, setPhotoTrouble] = useState(held?.withoutPhotos === true);
  /** Photos are being made ready or checked: the way on waits for them. */
  const [photosWorking, setPhotosWorking] = useState(false);
  /** A photo is dragged to its place: the page under it stands still. */
  const [dragging, setDragging] = useState(false);
  const way = { gender, skipped };
  const photos: HeldPhoto[] = held?.photos ?? [];
  // A check may outlast a visit to another screen: what it lets through joins the list as it is then.
  const photosNow = useRef(photos);
  photosNow.current = photos;
  /** The list of questions stands over the cards of those picked: a page of its own. */
  const picking = step === "prompts" && prompts.over;

  /** What this screen changed and did not hold goes: another screen's button would hold it unasked. */
  const unchanged = () => {
    setDraft(wordsOf(held));
    if (step !== "voice") return;
    setSpoken(spokenOf(held?.voice));
    forgetRecordings(held?.voice?.uri);
  };
  const back = () => {
    const before = stepBefore(step, way);
    // A text the plain-text rule refused is among it.
    unchanged();
    if (before) setStep(before);
    else onBack();
  };
  const backRef = useRef(back);
  backRef.current = back;
  // Android's back key steps back as the arrow does; no other platform has the key, and the web warns at a listener.
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      backRef.current();
      return true;
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "background") setConsented(false);
    });
    return () => subscription.remove();
  }, []);

  // Whether the walk is still on the screen: a pick the phone is still
  // preparing when it is left (Back to the first screen, then Start over) is
  // kept nowhere.
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  // Each screen starts at its top, as onboarding's steps do.
  const scroll = useRef<ScrollView>(null);
  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [step, prompts.open, prompts.at]);

  /** Holds the answers with the screen to go on from, then goes there, unless they were started over from meanwhile. */
  const hold = async (
    patch: Parameters<typeof holdAnswers>[0],
    next: WalkStep | "done",
    passed = skipped,
  ) => {
    tap();
    setBusy(true);
    try {
      const kept = await holdAnswers({
        ...patch,
        step: next === "done" ? WALK_DONE : next,
        passed: passed ? true : undefined,
      });
      if (kept === null) return;
      onHeld(kept);
    } finally {
      setBusy(false);
    }
    if (next === "done") onDone();
    else setStep(next);
    setSkipped(passed);
  };
  const after = stepAfter(step, way);

  /** The profile's answers as the store keeps them: nothing where there is nothing. */
  const answers = (fields = draft.fields) => ({
    fields: Object.keys(fields).length > 0 ? fields : undefined,
    hiddenFields: draft.hiddenFields.length > 0 ? draft.hiddenFields : undefined,
  });
  /** Leaves the screen as it was held: "Ask me later". */
  const later = () => {
    unchanged();
    void hold({}, after);
  };

  const fields = STEP_FIELDS[step] ?? [];
  const has = draft.fields as Record<string, unknown>;
  // What a screen of several questions counts: its questions, not a switch.
  const counted = fields.filter((field) => field !== "hideFromField");
  const answered = counted.filter((field) => has[field] !== undefined).length;
  const counter = counterOf(step, skipped);
  const optional = OPTIONAL_STEPS.has(step);
  const title = TITLES[step];
  const line = EXPLAINS[step];
  const explain =
    step === "voice" ? t("voice.explain", { seconds: VOICE_MAX_SECONDS }) : line && t(line);
  const [only] = fields;
  const alone = fields.length === 1 ? only : undefined;
  const noted = NOTES[step];
  const specialVersion = bundledVersion("special_category");

  /** Holds the photos, and answers how many are held: none where the phone's store refuses. */
  const setPhotos = async (next: HeldPhoto[]): Promise<number> => {
    const kept = await holdAnswers({ photos: next.length > 0 ? next : undefined });
    if (kept !== null) onHeld(kept);
    return kept?.photos?.length ?? 0;
  };

  /** What the way on does on each screen, and what it waits for: a text the plain-text rule refuses holds it (`OwnWords`). */
  const ways: Partial<Record<WalkStep, { ready?: boolean; go: () => void }>> = {
    name: {
      ready: name.trim().length > 0 && !carriesContact(name),
      go: () => void hold({ name: name.trim() }, after),
    },
    gender: {
      ready: gender !== null,
      go: () => {
        if (!gender) return;
        // The label is offered after a non-binary gender only, by design (ADR-019 §1).
        const { identityLabel: _label, ...rest } = draft.fields;
        const kept = gender === "non_binary" ? draft.fields : rest;
        setDraft({ ...draft, fields: kept });
        void hold({ gender, ...answers(kept) }, after);
      },
    },
    seeks: {
      ready: seeks.length > 0 && consented,
      go: () =>
        void hold(
          { seeks, specialCategory: { version: specialVersion, locale: consentLocale(locale) } },
          after,
        ),
    },
    ages: { go: () => void hold({ ageWindow: ages }, after) },
    height: {
      go: () => {
        setDraft(draft);
        void hold(answers(draft.fields), after);
      },
    },
    home: {
      ready: home !== null,
      go: () =>
        void hold(
          { postalCode: home?.postalCode, showArea: home?.showArea ? true : undefined },
          after,
        ),
    },
    photos: {
      ready: photos.length >= PHOTOS_FOR_COMPLETENESS,
      go: () => void hold({ withoutPhotos: undefined }, after),
    },
    prompts: {
      ready:
        promptsProgress(draft.prompts).answered >= PROMPTS_FOR_COMPLETENESS &&
        !carriesContact(...draft.prompts.map((prompt) => prompt.answer)),
      go: () => {
        // A question without an answer is no answer: it stays on the screen and is not held.
        const written = draft.prompts
          .map((prompt) => ({ ...prompt, answer: prompt.answer.trim() }))
          .filter((prompt) => prompt.answer.length > 0);
        void hold({ prompts: written }, after);
      },
    },
    voice: {
      ready: !listening,
      go: () => {
        const { question, recording } = spoken;
        const said = question && recording ? { ...recording, question } : undefined;
        // A recording made anew leaves the one held before without an answer.
        void hold({ voice: said }, after).then(() => forgetRecordings(said?.uri));
      },
    },
    bio: {
      ready: !carriesContact(draft.bio),
      go: () => {
        const bio = draft.bio?.trim() ?? "";
        void hold({ bio: bio.length > 0 ? bio : undefined }, after);
      },
    },
  };
  const wayOn =
    ways[step] ??
    (fields.length > 0
      ? {
          // A card waits for these three (#863), so their screens do; the rest may be left empty.
          ready:
            (optional || only === undefined || has[only] !== undefined) &&
            !carriesContact(...writtenIn(draft.fields)),
          go: () => void hold(answers(), after),
        }
      : undefined);
  const offered = (passed: boolean) => () =>
    void hold({}, stepAfter(step, { gender, skipped: passed }), passed);
  const foot =
    step === "offer" ? (
      <StepFoot
        onward={{ label: t("onboarding.offer.finish"), disabled: busy, onPress: offered(false) }}
        others={[{ label: t("onboarding.offer.later"), disabled: busy, onPress: offered(true) }]}
      />
    ) : (
      wayOn && (
        <StepFoot
          onward={{
            label: t("onboarding.continue"),
            disabled: busy || photosWorking || wayOn.ready === false,
            onPress: wayOn.go,
          }}
          answered={
            step === "prompts"
              ? { ...promptsProgress(draft.prompts), needed: true }
              : // One question's answer is in sight: a count of it says nothing (the maintainer, 28/12/2026).
                optional && counted.length > 1
                ? { answered, total: counted.length }
                : undefined
          }
          others={
            step === "photos" && photoTrouble && !wayOn.ready
              ? [
                  {
                    label: t("onboarding.without"),
                    disabled: busy || photosWorking,
                    onPress: () => void hold({ withoutPhotos: true }, after),
                  },
                ]
              : undefined
          }
        />
      )
    );

  if (picking) {
    return (
      <StepFrame
        scroll={scroll}
        back={{ label: t("signIn.stage.back"), onPress: prompts.close }}
        corner={prompts.corner}
        title={prompts.title}
      >
        {prompts.choices}
      </StepFrame>
    );
  }
  return (
    <StepFrame
      scroll={scroll}
      back={{ label: t("signIn.stage.back"), onPress: back }}
      progress={counter}
      skip={
        step === "identityLabel"
          ? {
              label: t("onboarding.identityLabel.skip"),
              disabled: busy,
              onPress: () => {
                // The label goes, and its place on the card with it.
                const { identityLabel: _label, ...rest } = draft.fields;
                setDraft({ ...draft, fields: rest });
                void hold(answers(rest), after);
              },
            }
          : optional
            ? { label: t("profile.later.skip"), disabled: busy || listening, onPress: later }
            : undefined
      }
      corner={step === "prompts" && prompts.open ? prompts.corner : undefined}
      title={t(title ?? fieldLabelKey(only ?? "intent"))}
      explain={explain}
      note={
        alone ? (
          <CardLine field={alone} draft={draft} update={update} />
        ) : step === "education" ? (
          <NeededNote />
        ) : (
          noted && <CardNote kind={noted} />
        )
      }
      foot={foot}
      scrollEnabled={!dragging}
    >
      {step === "name" && <NameEditor value={name} onChange={setName} />}

      {step === "gender" && <GenderChips chosen={gender} onChoose={setGender} />}

      {step === "seeks" && (
        <>
          <SeeksChips chosen={seeks} onChange={setSeeks} />
          {/* Article 9: the consent on the screen that collects the answer (ADR-019 §4), held with it. */}
          <SensitiveConsent
            checked={consented}
            disabled={busy}
            onChange={(on) => {
              setConsented(on);
              if (on) return;
              // Taken back at once and in memory alone, one an older bank attempt still carries too (#877).
              withdrawHeldConsent();
              if (held !== null) onHeld({ ...held, specialCategory: undefined });
            }}
          />
        </>
      )}

      {step === "ages" && <AgeWindowPicker ages={ages} onChange={setAges} />}

      {step === "home" && <HomeEditor home={home} busy={busy} onChange={setHome} />}

      {fields.map((field) => (
        <FieldEditor
          key={field}
          field={field}
          draft={draft}
          update={update}
          untitled={field === alone}
          lineApart={field === alone}
          // Starred where the others on its page are not: the way on waits for it alone.
          needed={step === "education" && field === only}
        />
      ))}

      {step === "photos" && (
        <PickedPhotos
          photos={photos}
          max={HELD_PHOTOS_MAX}
          busy={busy}
          onDragging={setDragging}
          onTrouble={() => setPhotoTrouble(true)}
          onWorking={setPhotosWorking}
          onAdd={async (picked) => {
            const kept: HeldPhoto[] = [];
            for (const photo of picked) {
              try {
                kept.push(await keepPhoto(photo));
              } catch {
                // A picture the phone could not keep is not on the list: the line
                // under it says so, and Add a photo takes another.
              }
            }
            if (live.current) {
              const before = photosNow.current;
              // The page may have been left and opened again while these were on their way.
              const fit = kept.slice(0, HELD_PHOTOS_MAX - before.length);
              for (const photo of kept.slice(fit.length)) forgetPhoto(photo);
              const now = await setPhotos([...before, ...fit]);
              return Math.max(0, now - before.length);
            }
            for (const photo of kept) forgetPhoto(photo);
            return kept.length;
          }}
          onRemove={(index) => {
            const gone = photos[index];
            if (gone) forgetPhoto(gone);
            void setPhotos(photos.filter((_, at) => at !== index));
          }}
          onOrder={(ordered) => void setPhotos(ordered)}
          onReplace={async (photo, cut) => {
            const kept = await keepPhoto(cut);
            // By its file and as the list is now: the photo may have been moved
            // or taken off it while the cut one was checked.
            const before = photosNow.current;
            const next = before.map((one) => (one.uri === photo.uri ? { ...one, ...kept } : one));
            const there = before.some(({ uri }) => uri === photo.uri);
            if (!there || !live.current || (await setPhotos(next)) !== before.length) {
              forgetPhoto(kept);
              return false;
            }
            forgetPhoto(photo);
            return true;
          }}
          onCaption={(index, caption) =>
            void setPhotos(
              photos.map((photo, at) =>
                at === index ? { ...photo, caption: caption ?? undefined } : photo,
              ),
            )
          }
        />
      )}

      {step === "prompts" && (prompts.open ? prompts.choices : prompts.cards)}

      {step === "voice" && (
        <VoiceRecorder
          question={spoken.question}
          recording={spoken.recording}
          taken={draft.prompts.map((prompt) => prompt.key)}
          onQuestion={(question) => setSpoken((now) => ({ ...now, question }))}
          onRecording={(recording) => setSpoken((now) => ({ ...now, recording }))}
          onBusy={setListening}
        />
      )}

      {step === "bio" && <BioEditor untitled draft={draft} update={update} />}
    </StepFrame>
  );
}
