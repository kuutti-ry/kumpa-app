import type { PlainMessageKey } from "@kuutti/i18n";
import {
  AGE_MAX,
  AGE_MIN,
  type AgeWindow,
  type BioPreset,
  contactDetailsIn,
  type Gender,
  GUILD_SCHOOLS,
  type HiddenField,
  PHOTOS_FOR_COMPLETENESS,
  PROMPTS_MAX,
  type ProfileFieldKey,
  type ProfileFields,
  type PromptAnswer,
} from "@kuutti/schema";
import { useEffect, useRef, useState } from "react";
import { AppState, BackHandler, Platform, type ScrollView } from "react-native";
import { CardNote } from "@/components/CardNote";
import { StepFoot, StepFrame } from "@/components/step-frame";
import { Text } from "@/components/ui/text";
import { PickedPhotos } from "@/features/media";
import {
  AgeWindowPicker,
  answeredPrompts,
  BioEditor,
  CardLine,
  FieldEditor,
  fieldLabelKey,
  GenderChips,
  NameEditor,
  PlacePicker,
  PromptChoices,
  PromptsEditor,
  SeeksChips,
} from "@/features/profile";
import { useT } from "@/lib/locale";
import { writePreference } from "@/lib/preferences";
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
  bioPreset: BioPreset | null;
  prompts: PromptAnswer[];
};

const wordsOf = (held: HeldAnswers | null): Words => ({
  fields: held?.fields ?? {},
  hiddenFields: held?.hiddenFields ?? [],
  bio: held?.bio ?? null,
  bioPreset: held?.bioPreset ?? null,
  prompts: held?.prompts ?? [],
});

/** Each screen's question, where it is not a field's own name. */
const TITLES: Partial<Record<WalkStep, PlainMessageKey>> = {
  name: "onboarding.name.title",
  gender: "onboarding.gender.title",
  identityLabel: "onboarding.identityLabel.title",
  seeks: "onboarding.seeks.title",
  ages: "onboarding.age.title",
  intent: "onboarding.intent.title",
  home: "onboarding.home.title",
  offer: "onboarding.offer.title",
  lifestyle: "onboarding.about.lifestyle",
  kids: "onboarding.about.kids",
  education: "onboarding.about.education",
  work: "onboarding.about.work",
  photos: "onboarding.photos.title",
  prompts: "profile.section.prompts.title",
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
  photos: "onboarding.photos.explain",
};

/** What a card shows of an answer that is no field of the registry: those have a box to tick (`CardLine`). */
const NOTES: Partial<Record<WalkStep, "always" | "nobody" | "words">> = {
  name: "always",
  gender: "always",
  seeks: "nobody",
  ages: "nobody",
  photos: "always",
  prompts: "words",
  bio: "words",
};

/**
 * Everything a newcomer answers before the bank, one screen at a time, in the
 * designers' order (#863, ADR-010 §23; the four questions of #681 before it):
 * the eight steps the app cannot be used without, two of which may be passed
 * (the relationship structure and the height); the offer to finish the
 * profile and, behind it, nine screens nobody has to answer; two photos; and
 * one's own words. None needs the server: the postal list is on the phone,
 * and the photos are checked and resized there. Each screen's answers are
 * held on the phone as its button leaves it (`holdAnswers`), with the screen
 * to go on from, so an app the system ends loses nothing but the consent for
 * sensitive answers, which the terms ask again; nothing is sent, and the bank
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
  const [draft, setDraft] = useState<Words>(() => wordsOf(held));
  const [busy, setBusy] = useState(false);
  /** The list of questions to add, a page of its own over the questions' step. */
  const [choosing, setChoosing] = useState(false);
  /** A text of this screen carries a way to reach the person: said, and the screen stays. */
  const [refused, setRefused] = useState(false);
  const way = { gender, skipped };
  const photos: HeldPhoto[] = held?.photos ?? [];

  const back = () => {
    if (choosing) return setChoosing(false);
    const before = stepBefore(step, way);
    setRefused(false);
    // What this screen changed and did not hold stays here: another screen's
    // button would hold it unasked, a text the plain-text rule refused too.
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
  }, [step, choosing]);

  /** Holds the answers with the screen to go on from, then goes there, unless they were started over from meanwhile. */
  const hold = async (
    patch: Parameters<typeof holdAnswers>[0],
    next: WalkStep | "done",
    passed = skipped,
  ) => {
    tap();
    setBusy(true);
    setRefused(false);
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
    setDraft(wordsOf(held));
    void hold({}, after);
  };
  /** Whether any of the texts carries a way to reach the person; says so, and the screen stays. */
  const refusedText = (...texts: (string | null | undefined)[]) => {
    const found = texts.some((text) => text != null && contactDetailsIn(text) !== null);
    setRefused(found);
    return found;
  };

  const fields = STEP_FIELDS[step] ?? [];
  const has = draft.fields as Record<string, unknown>;
  // What a screen of several questions counts: its questions, not a switch, and a guild only once it is asked.
  const counted = fields.filter(
    (field: ProfileFieldKey) =>
      field !== "hideFromField" &&
      (field !== "guild" || GUILD_SCHOOLS.some((u) => draft.fields.university?.includes(u))),
  );
  const answered = counted.filter((field) => has[field] !== undefined).length;
  const counter = counterOf(step);
  const optional = OPTIONAL_STEPS.has(step);
  const title = TITLES[step];
  const explain = EXPLAINS[step];
  const [only] = fields;
  const alone = fields.length === 1 ? only : undefined;
  const noted = NOTES[step];
  const update = (patch: Partial<typeof draft>) => setDraft((now) => ({ ...now, ...patch }));
  const specialVersion = bundledVersion("special_category");

  const setPhotos = async (next: HeldPhoto[]) => {
    const kept = await holdAnswers({ photos: next.length > 0 ? next : undefined });
    if (kept !== null) onHeld(kept);
  };

  /** What the way on does on each screen, and what it waits for. A place goes on by being picked. */
  const ways: Partial<Record<WalkStep, { ready?: boolean; go: () => void }>> = {
    name: {
      ready: name.trim().length > 0,
      go: () => {
        if (!refusedText(name)) void hold({ name: name.trim() }, after);
      },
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
    photos: {
      ready: photos.length >= PHOTOS_FOR_COMPLETENESS,
      go: () => void hold({}, after),
    },
    prompts: {
      go: () => {
        // A question without an answer is no answer: it stays on the screen and is not held.
        const prompts = draft.prompts
          .map((prompt) => ({ ...prompt, answer: prompt.answer.trim() }))
          .filter((prompt) => prompt.answer.length > 0);
        if (refusedText(...prompts.map((prompt) => prompt.answer))) return;
        void hold({ prompts: prompts.length > 0 ? prompts : undefined }, after);
      },
    },
    bio: {
      go: () => {
        const bio = draft.bio?.trim() ?? "";
        if (refusedText(bio)) return;
        void hold(
          {
            bio: bio.length > 0 ? bio : undefined,
            bioPreset: bio.length > 0 ? undefined : (draft.bioPreset ?? undefined),
          },
          after,
        );
      },
    },
  };
  const wayOn =
    ways[step] ??
    (fields.length > 0
      ? {
          // What one is here for is a hard filter: the one of these the walk does not go on without.
          ready: step !== "intent" || draft.fields.intent !== undefined,
          go: () => {
            if (!refusedText(draft.fields.occupationTitle)) void hold(answers(), after);
          },
        }
      : undefined);
  const offered = (passed: boolean) => () => {
    // The offer is made once a phone (#681): whoever met it here is not asked again after the bank.
    void writePreference("profileOffered", "true");
    void hold({}, stepAfter(step, { gender, skipped: passed }), passed);
  };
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
            // "Save and continue" where a question can be passed, but for the eight first steps, which read alike.
            label: t(
              optional && counter?.kind !== "step" ? "profile.later.next" : "onboarding.continue",
            ),
            disabled: busy || wayOn.ready === false,
            onPress: wayOn.go,
          }}
          answered={
            step === "prompts"
              ? { answered: answeredPrompts(draft.prompts), total: PROMPTS_MAX }
              : optional && counted.length > 0
                ? { answered, total: counted.length }
                : undefined
          }
        />
      )
    );

  if (choosing) {
    return (
      <StepFrame
        scroll={scroll}
        back={{ label: t("signIn.stage.back"), onPress: back }}
        title={t("profile.prompts.pick")}
      >
        <PromptChoices
          draft={draft}
          onPick={(key) => {
            setDraft({ ...draft, prompts: [...draft.prompts, { key, answer: "" }] });
            setChoosing(false);
          }}
        />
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
            ? { label: t("profile.later.skip"), disabled: busy, onPress: later }
            : undefined
      }
      title={t(title ?? fieldLabelKey(only ?? "intent"))}
      explain={explain && t(explain)}
      refusal={refused ? t("profile.error.text_contact_details") : null}
      note={
        alone ? (
          <CardLine field={alone} draft={draft} update={update} />
        ) : (
          noted && <CardNote kind={noted} />
        )
      }
      foot={foot}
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

      {step === "home" && (
        <PlacePicker busy={busy} onPick={(postalCode) => void hold({ postalCode }, after)} />
      )}

      {fields.map((field) => (
        <FieldEditor
          key={field}
          field={field}
          draft={draft}
          update={update}
          // The languages' card is named, as the wireframe has it: the step's title asks more than its name says.
          untitled={field === alone && field !== "languages"}
          lineApart={field === alone}
        />
      ))}

      {step === "photos" && (
        <>
          <PickedPhotos
            photos={photos}
            max={HELD_PHOTOS_MAX}
            busy={busy}
            onAdd={async (picked) => {
              const kept: HeldPhoto[] = [];
              for (const photo of picked) {
                try {
                  kept.push(await keepPhoto(photo));
                } catch {
                  // A picture the phone could not keep is not on the list: the count
                  // under it says so, and Add a photo takes another.
                }
              }
              if (live.current) await setPhotos([...photos, ...kept]);
              else for (const photo of kept) forgetPhoto(photo);
            }}
            onRemove={(index) => {
              const gone = photos[index];
              if (gone) forgetPhoto(gone);
              void setPhotos(photos.filter((_, at) => at !== index));
            }}
            onMakeMain={(index) => {
              const first = photos[index];
              if (first) void setPhotos([first, ...photos.filter((_, at) => at !== index)]);
            }}
          />
          <Text variant="muted">{t("onboarding.photos.checked")}</Text>
        </>
      )}

      {step === "prompts" && (
        <PromptsEditor onAdd={() => setChoosing(true)} draft={draft} update={update} />
      )}

      {step === "bio" && <BioEditor untitled draft={draft} update={update} />}
    </StepFrame>
  );
}
