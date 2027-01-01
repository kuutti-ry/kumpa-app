import type { PlainMessageKey } from "@kuutti/i18n";
import {
  type Gender,
  type HiddenField,
  hiddenAtStart,
  PHOTOS_FOR_COMPLETENESS,
  PROMPTS_FOR_COMPLETENESS,
  type ProfileFields,
  type PromptAnswer,
} from "@kuutti/schema";
import { useEffect, useRef, useState } from "react";
import { AppState, BackHandler, Platform, type ScrollView } from "react-native";
import { CardNote } from "@/components/CardNote";
import { StepFoot, StepFrame } from "@/components/step-frame";
import { PickedPhotos } from "@/features/media";
import {
  CardLine,
  captionOf,
  carriesContact,
  FieldEditor,
  GenderChips,
  type HomeAnswer,
  HomeEditor,
  NameEditor,
  NeededNote,
  promptsProgress,
  SeeksChips,
  usePrompts,
  withHeight,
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
import { Between } from "./Between";
import {
  type BetweenStep,
  counterOf,
  isBetween,
  neededOf,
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
  prompts: PromptAnswer[];
};

const wordsOf = (held: HeldAnswers | null): Words => ({
  fields: held?.fields ?? {},
  hiddenFields: hiddenAtStart(held?.fields ?? {}, held?.hiddenFields ?? []),
  prompts: held?.prompts ?? [],
});

const homeOf = (held: HeldAnswers | null): HomeAnswer | null =>
  held?.postalCode === undefined
    ? null
    : { postalCode: held.postalCode, showArea: held.showArea === true };

/** A screen that asks something. */
type AskingStep = Exclude<WalkStep, BetweenStep>;

/** Each screen's question, or what its questions are about. */
const TITLES: Record<AskingStep, PlainMessageKey> = {
  name: "onboarding.name.title",
  gender: "onboarding.gender.title",
  identityLabel: "onboarding.identityLabel.title",
  height: "onboarding.height.title",
  home: "onboarding.home.title",
  education: "onboarding.about.education",
  languages: "onboarding.languages.title",
  kids: "onboarding.about.kids",
  smoking: "onboarding.about.smoking",
  seeks: "onboarding.seeks.title",
  intent: "onboarding.intent.title",
  photos: "onboarding.photos.title",
  prompts: "profile.section.prompts.title",
};

/** The line under a screen's title where it asks one question; of several, each says its own. */
function captionUnder(t: ReturnType<typeof useT>["t"], step: AskingStep): string | undefined {
  switch (step) {
    case "photos":
      return t("profile.caption.photos", { min: PHOTOS_FOR_COMPLETENESS, max: HELD_PHOTOS_MAX });
    case "education":
    case "kids":
    case "smoking":
      return undefined;
    default:
      return captionOf(t, step);
  }
}

/** What a card shows of an answer that is no field of the registry: those have a box to tick (`CardLine`). */
const NOTES: Partial<Record<WalkStep, "always" | "nobody" | "words">> = {
  name: "always",
  gender: "always",
  seeks: "nobody",
  photos: "always",
  prompts: "words",
};

/**
 * Everything a newcomer answers before the bank, one screen at a time (#863,
 * #958, ADR-010 §23): only what onboarding waits for, in the order of the
 * maintainer's sheet of 01/01/2027. About oneself, whom one looks for, then two
 * photos and three of the hundred questions, with a picture between the parts;
 * what can wait is asked after the bank (`identity/after`). None needs the
 * server: the postal list and what a card shows of a home are on the phone,
 * and the photos are resized there. Where the API checks photos before the
 * bank (#959, ADR-090) each is shown to it as it is picked, and one it could
 * not look at goes on the list all the same. Each screen's answers are held on
 * the phone as its button leaves it (`holdAnswers`), with the screen to go on
 * from, so an app the system ends loses nothing but the consent for sensitive
 * answers, which the terms ask again; nothing else is sent, and the bank login
 * saves it all. What an app from before #958 held besides goes with them,
 * though no screen here asks it. A text a person types is held to the
 * plain-text rule here, in the API's own words, since after the bank nothing
 * of this is asked again. The consent is the person's at the phone: the switch
 * goes off when the app leaves the screen, and turning it off withdraws what
 * was held. The arrow, and Android's back, go to the question before, and from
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
  const [name, setName] = useState(held?.name ?? "");
  const [gender, setGender] = useState<Gender | null>(held?.gender ?? null);
  const [seeks, setSeeks] = useState<Gender[]>(held?.seeks ?? []);
  const [consented, setConsented] = useState(held?.specialCategory !== undefined);
  const [home, setHome] = useState(() => homeOf(held));
  const [written, setDraft] = useState<Words>(() => wordsOf(held));
  // What stands in the wheel's band is the answer, turned or not.
  const draft = step === "height" ? { ...written, fields: withHeight(written.fields) } : written;
  const update = (patch: Partial<Words>) => setDraft((now) => ({ ...now, ...patch }));
  const prompts = usePrompts(draft.prompts, (next) => update({ prompts: next }));
  const [busy, setBusy] = useState(false);
  /** The phone could not open the photos, or use or keep one of them: the way on without two stands from then on (#922). */
  const [photoTrouble, setPhotoTrouble] = useState(held?.withoutPhotos === true);
  /** Photos are being made ready or checked: the way on waits for them. */
  const [photosWorking, setPhotosWorking] = useState(false);
  /** A photo is dragged to its place: the page under it stands still. */
  const [dragging, setDragging] = useState(false);
  const photos: HeldPhoto[] = held?.photos ?? [];
  // A check may outlast a visit to another screen: what it lets through joins the list as it is then.
  const photosNow = useRef(photos);
  photosNow.current = photos;
  /** The list of questions stands over the cards of those picked: a page of its own. */
  const picking = step === "prompts" && prompts.over;

  const back = () => {
    const before = stepBefore(step, gender);
    // What this screen changed and did not hold goes, a text the plain-text rule
    // refused too: another screen's button would hold it unasked.
    setDraft(wordsOf(held));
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

  /** Holds the answers with the next screen as the one to go on from, then goes there, unless they were started over from meanwhile. */
  const hold = async (patch: Parameters<typeof holdAnswers>[0]) => {
    const next = stepAfter(step, gender);
    tap();
    setBusy(true);
    try {
      const kept = await holdAnswers({ ...patch, step: next === "done" ? WALK_DONE : next });
      if (kept === null) return;
      onHeld(kept);
    } finally {
      setBusy(false);
    }
    if (next === "done") onDone();
    else setStep(next);
  };

  /** The profile's answers as the store keeps them: nothing where there is nothing. */
  const answers = (fields = draft.fields) => ({
    fields: Object.keys(fields).length > 0 ? fields : undefined,
    hiddenFields: draft.hiddenFields.length > 0 ? draft.hiddenFields : undefined,
  });

  const fields = STEP_FIELDS[step] ?? [];
  const [only] = fields;
  const alone = fields.length === 1 ? only : undefined;
  const needed = neededOf(step);
  const answered = needed.filter((field) => draft.fields[field] !== undefined).length;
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
      go: () => void hold({ name: name.trim() }),
    },
    gender: {
      ready: gender !== null,
      go: () => {
        if (!gender) return;
        // The gender in more detail is asked after a non-binary one only, by design (ADR-019 §1).
        const { identityLabel: _label, ...rest } = draft.fields;
        const kept = gender === "non_binary" ? draft.fields : rest;
        setDraft({ ...draft, fields: kept });
        void hold({ gender, ...answers(kept) });
      },
    },
    seeks: {
      ready: seeks.length > 0 && consented,
      go: () =>
        void hold({
          seeks,
          specialCategory: { version: specialVersion, locale: consentLocale(locale) },
        }),
    },
    height: {
      go: () => {
        setDraft(draft);
        void hold(answers());
      },
    },
    home: {
      ready: home !== null,
      go: () =>
        void hold({
          postalCode: home?.postalCode,
          showArea: home?.showArea ? true : undefined,
        }),
    },
    education: {
      // The name of a school abroad is the one text among these questions.
      ready: draft.fields.education !== undefined && !carriesContact(draft.fields.universityAbroad),
      go: () => void hold(answers()),
    },
    photos: {
      ready: photos.length >= PHOTOS_FOR_COMPLETENESS,
      go: () => void hold({ withoutPhotos: undefined }),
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
        void hold({ prompts: written });
      },
    },
  };
  const wayOn = ways[step] ?? {
    ready: answered === needed.length,
    go: () => void hold(answers()),
  };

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
  if (isBetween(step)) {
    return <Between step={step} busy={busy} onBack={back} onNext={() => void hold({})} />;
  }
  return (
    <StepFrame
      scroll={scroll}
      back={{ label: t("signIn.stage.back"), onPress: back }}
      progress={counterOf(step, gender)}
      skip={
        step === "identityLabel"
          ? {
              label: t("onboarding.identityLabel.skip"),
              disabled: busy,
              onPress: () => {
                // What was held of the answer goes.
                const { identityLabel: _label, ...rest } = draft.fields;
                setDraft({ ...draft, fields: rest });
                void hold(answers(rest));
              },
            }
          : undefined
      }
      corner={step === "prompts" && prompts.open ? prompts.corner : undefined}
      title={t(TITLES[step])}
      explain={captionUnder(t, step)}
      note={
        alone ? (
          <CardLine field={alone} draft={draft} update={update} />
        ) : step === "education" ? (
          <NeededNote />
        ) : (
          noted && <CardNote kind={noted} />
        )
      }
      foot={
        <StepFoot
          onward={{
            label: t("onboarding.continue"),
            disabled: busy || photosWorking || wayOn.ready === false,
            onPress: wayOn.go,
          }}
          // One question's answer is in sight: a count of it says nothing (the maintainer, 28/12/2026).
          answered={
            step === "prompts"
              ? { ...promptsProgress(draft.prompts), needed: true }
              : needed.length > 1
                ? { answered, total: needed.length, needed: true }
                : undefined
          }
          others={
            step === "photos" && photoTrouble && !wayOn.ready
              ? [
                  {
                    label: t("onboarding.without"),
                    disabled: busy || photosWorking,
                    onPress: () => void hold({ withoutPhotos: true }),
                  },
                ]
              : undefined
          }
        />
      }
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
    </StepFrame>
  );
}
