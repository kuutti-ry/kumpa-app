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
  type ProfileFieldKey,
  type ProfileFields,
  type PromptAnswer,
} from "@kuutti/schema";
import ArrowLeft from "lucide-react-native/icons/arrow-left";
import { useEffect, useRef, useState } from "react";
import { AppState, BackHandler, Platform, type ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CardNote } from "@/components/CardNote";
import { KeyboardScrollView } from "@/components/KeyboardScrollView";
import { StepProgress, StepTitle } from "@/components/step-heading";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { PickedPhotos } from "@/features/media";
import {
  AgeWindowPicker,
  BioEditor,
  FieldEditor,
  fieldLabelKey,
  GenderChips,
  NameEditor,
  PlacePicker,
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
  // The first screens a person may pass say what passing does; the nine behind the offer were offered as optional.
  monogamy: "profile.later.explain",
  height: "profile.later.explain",
  home: "profile.place.explain",
  offer: "onboarding.offer.body",
  hobbies: "profile.section.hobbies.summary",
  photos: "onboarding.photos.explain",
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
  /** A text of this screen carries a way to reach the person: said, and the screen stays. */
  const [refused, setRefused] = useState(false);
  const way = { gender, skipped };
  const photos: HeldPhoto[] = held?.photos ?? [];

  const back = () => {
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
  }, [step]);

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
  const specialVersion = bundledVersion("special_category");
  const onward = t(optional ? "profile.later.next" : "onboarding.continue");

  const setPhotos = async (next: HeldPhoto[]) => {
    const kept = await holdAnswers({ photos: next.length > 0 ? next : undefined });
    if (kept !== null) onHeld(kept);
  };

  return (
    <SafeAreaView className="flex-1 bg-background">
      <KeyboardScrollView ref={scroll} contentContainerClassName="flex-grow gap-4 p-6">
        <View className="gap-2">
          <View className="flex-row items-center justify-between gap-2">
            <Button
              variant="ghost"
              size="icon"
              accessibilityLabel={t("signIn.stage.back")}
              onPress={() => {
                tap();
                back();
              }}
            >
              <Icon as={ArrowLeft} />
            </Button>
            {(optional || step === "identityLabel") && (
              <Button
                variant="ghost"
                disabled={busy}
                onPress={() => {
                  if (step !== "identityLabel") return later();
                  // The label goes, and its place on the card with it.
                  const { identityLabel: _label, ...rest } = draft.fields;
                  setDraft({ ...draft, fields: rest });
                  void hold(answers(rest), after);
                }}
              >
                {t(
                  step === "identityLabel" ? "onboarding.identityLabel.skip" : "profile.later.skip",
                )}
              </Button>
            )}
          </View>
          {counter && <StepProgress {...counter} />}
        </View>

        <StepTitle>{t(title ?? fieldLabelKey(only ?? "intent"))}</StepTitle>
        {explain && <Text>{t(explain)}</Text>}
        {refused && (
          <Text accessibilityLiveRegion="assertive">{t("profile.error.text_contact_details")}</Text>
        )}

        {step === "name" && (
          <>
            <NameEditor value={name} onChange={setName} />
            <CardNote kind="always" />
            <Button
              onward
              disabled={busy || name.trim().length === 0}
              onPress={() => {
                if (!refusedText(name)) void hold({ name: name.trim() }, after);
              }}
            >
              {onward}
            </Button>
          </>
        )}

        {step === "gender" && (
          <>
            <GenderChips chosen={gender} onChoose={setGender} />
            <CardNote kind="always" />
            <Button
              onward
              disabled={busy || gender === null}
              onPress={() => {
                if (!gender) return;
                // The label is offered after a non-binary gender only, by design (ADR-019 §1).
                const { identityLabel: _label, ...rest } = draft.fields;
                const kept = gender === "non_binary" ? draft.fields : rest;
                setDraft({ ...draft, fields: kept });
                void hold({ gender, ...answers(kept) }, after);
              }}
            >
              {onward}
            </Button>
          </>
        )}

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
            <CardNote kind="nobody" />
            <Button
              onward
              disabled={busy || seeks.length === 0 || !consented}
              onPress={() =>
                void hold(
                  {
                    seeks,
                    specialCategory: { version: specialVersion, locale: consentLocale(locale) },
                  },
                  after,
                )
              }
            >
              {onward}
            </Button>
          </>
        )}

        {step === "ages" && (
          <>
            <AgeWindowPicker ages={ages} onChange={setAges} />
            <CardNote kind="nobody" />
            <Button onward disabled={busy} onPress={() => void hold({ ageWindow: ages }, after)}>
              {onward}
            </Button>
          </>
        )}

        {step === "home" && (
          <PlacePicker busy={busy} onPick={(postalCode) => void hold({ postalCode }, after)} />
        )}

        {step === "offer" && (
          <View className="gap-3">
            <Button
              onward
              disabled={busy}
              onPress={() => {
                // The offer is made once a phone (#681): whoever met it here is not asked again after the bank.
                void writePreference("profileOffered", "true");
                void hold({}, stepAfter(step, { gender, skipped: false }), false);
              }}
            >
              {t("onboarding.offer.finish")}
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onPress={() => {
                void writePreference("profileOffered", "true");
                void hold({}, stepAfter(step, { gender, skipped: true }), true);
              }}
            >
              {t("onboarding.offer.later")}
            </Button>
          </View>
        )}

        {fields.length > 0 && (
          <>
            {fields.map((field) => (
              <FieldEditor
                key={field}
                field={field}
                draft={draft}
                update={(patch) => setDraft((now) => ({ ...now, ...patch }))}
                alone={fields.length === 1}
                untitled={fields.length === 1}
              />
            ))}
            {counted.length > 1 && (
              <Text variant="muted" accessibilityLiveRegion="polite">
                {t("profile.later.progress", { answered, total: counted.length })}
              </Text>
            )}
            <Button
              onward
              // What one is here for is a hard filter: the one of these the walk does not go on without.
              disabled={busy || (step === "intent" && draft.fields.intent === undefined)}
              onPress={() => {
                if (!refusedText(draft.fields.occupationTitle)) void hold(answers(), after);
              }}
            >
              {onward}
            </Button>
          </>
        )}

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
            <CardNote kind="always" />
            <Button
              onward
              disabled={busy || photos.length < PHOTOS_FOR_COMPLETENESS}
              onPress={() => void hold({}, after)}
            >
              {onward}
            </Button>
          </>
        )}

        {step === "prompts" && (
          <>
            <PromptsEditor draft={draft} update={(patch) => setDraft({ ...draft, ...patch })} />
            <CardNote kind="words" />
            <Button
              onward
              disabled={busy}
              onPress={() => {
                // A question without an answer is no answer: it stays on the screen and is not held.
                const prompts = draft.prompts
                  .map((prompt) => ({ ...prompt, answer: prompt.answer.trim() }))
                  .filter((prompt) => prompt.answer.length > 0);
                if (refusedText(...prompts.map((prompt) => prompt.answer))) return;
                void hold({ prompts: prompts.length > 0 ? prompts : undefined }, after);
              }}
            >
              {onward}
            </Button>
          </>
        )}

        {step === "bio" && (
          <>
            <BioEditor
              untitled
              draft={draft}
              update={(patch) => setDraft({ ...draft, ...patch })}
            />
            <CardNote kind="words" />
            <Button
              onward
              disabled={busy}
              onPress={() => {
                const bio = draft.bio?.trim() ?? "";
                if (refusedText(bio)) return;
                void hold(
                  {
                    bio: bio.length > 0 ? bio : undefined,
                    bioPreset: bio.length > 0 ? undefined : (draft.bioPreset ?? undefined),
                  },
                  after,
                );
              }}
            >
              {onward}
            </Button>
          </>
        )}
      </KeyboardScrollView>
    </SafeAreaView>
  );
}
