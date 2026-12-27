import { formatDate } from "@kuutti/i18n";
import {
  AGE_MAX,
  AGE_MIN,
  bioOrPromptsComplete,
  type Gender,
  type HomeSummary,
  type HomeUpdate,
  type InvitationReward,
  type OnboardingStatus,
  type ProfileFields,
} from "@kuutti/schema";
import { useRouter } from "expo-router";
import Check from "lucide-react-native/icons/check";
import { useCallback, useEffect, useRef, useState } from "react";
import { type ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CardNote } from "@/components/CardNote";
import { KeyboardScrollView } from "@/components/KeyboardScrollView";
import { LoadFailedScreen, LoadingScreen } from "@/components/LoadFailed";
import { useSpokenOnIos } from "@/components/Notice";
import { StepTitle } from "@/components/step-heading";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { OwnPhoto, PhotosScreen, uploadPhoto } from "@/features/media";
import {
  AgeWindowPicker,
  FieldEditor,
  GenderChips,
  IdentityLabelChips,
  NameEditor,
  PlaceChoice,
  PlacePicker,
  profileErrorText,
  SeeksChips,
  saveGender,
  saveHome,
  savePreferences,
  useProfile,
  withField,
} from "@/features/profile";
import { fetchInvitations, InvitationStep } from "@/features/rewards";
import { useT } from "@/lib/locale";
import { readPreference, writePreference } from "@/lib/preferences";
import { isCurrentSession, sessionGeneration } from "@/lib/session";
import { useHapticTap } from "@/theme/haptics";
import { useReducedMotion } from "@/theme/useReducedMotion";
import { agreementsOf, giveAgreements } from "../agreements";
import { forgetPhotos, type HeldPhoto } from "../held-answers";
import { SensitiveConsent } from "../SensitiveConsent";
import { TermsOfUse } from "../TermsOfUse";
import { bundledVersion, consentLocale, giveConsent } from "./client";
import { ProfileOffer } from "./ProfileOffer";
import { ProfileReady } from "./ProfileReady";
import {
  answersWaiting,
  saveWaitingAnswers,
  takeArrival,
  takeHeldPhotos,
  takeSavedHome,
} from "./save-held";
import { useOnboarding } from "./useOnboarding";

type Step =
  | "welcome"
  | "verified"
  | "homeShown"
  | "invitation"
  | "upload"
  | "name"
  | "gender"
  | "identityLabel"
  | "seeks"
  | "age"
  | "intent"
  | "home"
  | "photos"
  | "stuck"
  | "done";

/**
 * The photos picked before the bank on their way up (#863): which one is
 * going, of how many, and those the API did not take, which the person may
 * send again while their files are still on the phone.
 */
type Upload = { at: number; total: number; running: boolean; failed: HeldPhoto[] };

/**
 * A friend's invitation code (#107): not asked yet, asked of the API and
 * offered, or done with for this walk (skipped, used, not for this person, or
 * a read that failed, which Settings makes up for).
 */
type InvitationOffer = "unasked" | "offered" | "done";

/** What the screen keeps between two status reads: what the API's status does not say. */
type LocalAnswers = {
  /**
   * A first walk: answers came with this sign-in from the phone, or nobody
   * has ever answered the ages, which everybody is asked once.
   */
  first: boolean;
  /** "Identity verified" has been read and left. */
  verified: boolean;
  /** The photos from the phone are still going up, or some did not. */
  uploading: boolean;
  invitation: InvitationOffer;
  /** A non-binary gender was just declared: the label is offered once, before the next step. */
  labelPending: boolean;
  /** The home the API just took: what the card will say is shown once, with the choice if there is one. */
  homeShown: HomeSummary | null;
  /**
   * The seeks step started from a stored answer, and only Continue ends it:
   * to the API the consent alone answers the step, which would go with a
   * change of its answer unsaved.
   */
  seeksHeld: boolean;
  /**
   * The photos step is open, and only its Continue ends it: to the API two
   * photos answer the step, and coming back from a photo's own screen reads the
   * status again, which would move on from under somebody still choosing (#581).
   */
  photosHeld: boolean;
};

/**
 * The next screen after the bank, from what the API says is missing (#863,
 * ADR-010 §23): the terms and the privacy notice first, when the acceptances
 * given before the bank did not land or a wording changed since (ADR-010 §15);
 * on a first walk, that the identity is verified, once; what the card says of
 * the home the phone brought, once it is saved, which the phone's own list
 * cannot say before the bank; a friend's invitation code once, on a first
 * walk, never required (#107); the photos from the phone going up, while they
 * are; then whatever of the questions before the bank did not land, in their
 * order there, each with what the account alone can add (the ages start
 * around the bank's age), and the photos screen while two are not up.
 * A step of the contract this screen has no question for is "stuck".
 */
function nextStep(status: OnboardingStatus, local: LocalAnswers): Step {
  const missing = new Set(status.missing);
  if (missing.has("terms") || missing.has("privacy")) return "welcome";
  if (local.first && !local.verified) return "verified";
  if (local.homeShown) return "homeShown";
  // A walk resumed in another run of the app goes on where it was, and
  // Settings takes the code (ADR-044).
  if (local.first && local.invitation !== "done") return "invitation";
  if (local.uploading) return "upload";
  if (missing.has("name")) return "name";
  if (missing.has("gender")) return "gender";
  if (local.labelPending) return "identityLabel";
  if (missing.has("seeks") || local.seeksHeld) return "seeks";
  if (missing.has("age_window")) return "age";
  if (missing.has("intent")) return "intent";
  if (missing.has("home")) return "home";
  if (missing.has("photos") || local.photosHeld) return "photos";
  if (missing.size > 0) return "stuck";
  return "done";
}

/**
 * Whether the offer to finish the profile is still due (#681): never shown on
 * this phone, and the profile has no words yet. Marked as shown when it is.
 */
async function offerDue(words: Parameters<typeof bioOrPromptsComplete>[0]): Promise<boolean> {
  if ((await readPreference("profileOffered")) !== null) return false;
  return !bioOrPromptsComplete(words);
}

/** The age window the steppers start from: the person's own age, five years each way, inside the bounds. */
export function defaultAgeWindow(age: number): { min: number; max: number } {
  return {
    min: Math.min(Math.max(AGE_MIN, age - 5), AGE_MAX),
    max: Math.max(Math.min(AGE_MAX, age + 5), AGE_MIN),
  };
}

/**
 * The first minutes after the bank login (#46, #146, #681, #863, ADR-010):
 * the questions were asked before it and saved as it ended (`save-held.ts`),
 * so a first walk reads that the identity is verified, sees what the card
 * says of home, may type a friend's code, and waits while its photos go up
 * through the API (rule 4). Whatever did not land is asked again here, one
 * question per screen, the question its heading (#581), every answer a
 * button, as it is for somebody who signed in with no answers on the phone;
 * the terms are asked again as links at the versions the person accepts, the
 * article 9 consent stands on the screen that collects whom one seeks, and
 * the photos step is the photos screen itself. The API decides what is still
 * missing; this screen shows the next thing and leaves when nothing is. No
 * step is numbered after the bank. The profile's own draft carries the name,
 * the label and the intent (#47). A walk that showed something ends on
 * `ProfileReady`, then on the offer to finish the profile where this phone
 * has not made it yet (`ProfileOffer`).
 */
export function OnboardingScreen() {
  const { t, locale } = useT();
  const router = useRouter();
  const tap = useHapticTap();
  const { state, busy, failed, failedCode, reload, step } = useOnboarding();
  const profile = useProfile();
  const [invitation, setInvitation] = useState<InvitationOffer>("unasked");
  const [invitationReward, setInvitationReward] = useState<InvitationReward | null>(null);
  const [seeks, setSeeks] = useState<Gender[] | null>(null);
  const [seeksHeld, setSeeksHeld] = useState(false);
  const [photosHeld, setPhotosHeld] = useState(false);
  const [labelPending, setLabelPending] = useState(false);
  const [homeShown, setHomeShown] = useState<HomeSummary | null>(null);
  const [arrived, setArrived] = useState(false);
  const [carried, setCarried] = useState<HeldPhoto[]>([]);
  const tookPhotos = useRef(false);
  // What the bank login just brought from the phone (#863): the home it
  // saved, for what the card says of it, once (#681); that it brought answers
  // at all; and the photos, which wait in memory to go up. Taken in an effect,
  // each kept past a second run of it. A phone that brought no photos has
  // none to keep: files left by an app the system ended on its way here go.
  useEffect(() => {
    const saved = takeSavedHome();
    if (saved !== null) setHomeShown(saved);
    if (takeArrival()) setArrived(true);
    const photos = takeHeldPhotos();
    if (photos.length > 0) {
      tookPhotos.current = true;
      setCarried(photos);
    } else if (!tookPhotos.current) {
      forgetPhotos();
    }
  }, []);
  const [gender, setGender] = useState<Gender | null>(null);
  const [ages, setAges] = useState<{ min: number; max: number } | null>(null);
  const [verified, setVerified] = useState(false);
  const [upload, setUpload] = useState<Upload | null>(null);
  // Whether this is a first walk, decided once, by the first status that has
  // the terms: the ages are asked of everybody once, and a phone that brought
  // answers has just saved them.
  const [first, setFirst] = useState<boolean | null>(null);
  const termsIn =
    state.status === "ready" &&
    !state.onboarding.missing.includes("terms") &&
    !state.onboarding.missing.includes("privacy");
  const agesMissing = state.status === "ready" && state.onboarding.missing.includes("age_window");
  const photosMissing = state.status === "ready" && state.onboarding.missing.includes("photos");
  // Answers from the phone that the exchange could not save (its read of the
  // status failed, while the acceptances had landed) are saved here first,
  // once: with the terms in there is no welcome step to do it, and the walk
  // would ask everything again and lose the optional answers.
  const [catchUp, setCatchUp] = useState<"unasked" | "running" | "done">("unasked");
  useEffect(() => {
    if (!termsIn || first !== null || catchUp === "running") return;
    if (catchUp === "unasked" && answersWaiting()) {
      setCatchUp("running");
      void (async () => {
        const saved = await saveWaitingAnswers();
        if (saved !== null) setHomeShown(saved);
        await reload();
        setCatchUp("done");
      })();
      return;
    }
    setFirst(arrived || agesMissing);
  }, [termsIn, first, catchUp, arrived, agesMissing, reload]);
  // Known a moment after the terms are. Until then there is no step: one
  // worked out without it would pass "Identity verified", and the photos
  // step, reached that way before the upload starts, would stand (it stands
  // until its Continue) for somebody whose photos then go up.
  const deciding = termsIn && first === null;
  const current: Step | null =
    state.status === "ready" && !deciding
      ? nextStep(state.onboarding, {
          first: first === true,
          verified,
          uploading: upload !== null && (upload.running || upload.failed.length > 0),
          invitation,
          labelPending,
          homeShown,
          seeksHeld,
          photosHeld,
        })
      : null;
  /**
   * Sends the photos up one after another, in the order they were picked, so
   * the first is the main photo. One the API does not take is kept for
   * another try; when all are up their files go from the phone. They are one
   * person's: each upload takes the session of the moment it starts, so once
   * the session these began in is over no more of them goes up, and the files
   * are left alone, since the phone may hold the next person's by then (#880).
   */
  const sendPhotos = useCallback(
    async (photos: HeldPhoto[]) => {
      const owner = sessionGeneration();
      const failed: HeldPhoto[] = [];
      for (const [at, photo] of photos.entries()) {
        if (!isCurrentSession(owner)) return;
        setUpload({ at, total: photos.length, running: true, failed: [] });
        try {
          await uploadPhoto(photo);
        } catch {
          // Refused or not sent: said under the count, with another try while the file is here.
          failed.push(photo);
        }
      }
      if (!isCurrentSession(owner)) return;
      if (failed.length === 0) forgetPhotos();
      // What is up may have ended the photos step, and the status says so
      // before this step goes: cleared first, it would leave a status that
      // still lists the photos, and the photos screen would open and stand
      // for somebody whose two are up.
      await reload();
      setUpload(
        failed.length === 0
          ? null
          : { at: photos.length, total: photos.length, running: false, failed },
      );
    },
    [reload],
  );
  // The photos start as soon as the terms are the account's, behind whatever
  // the person is reading: until they are up they are in memory alone. Only
  // an account that lacks photos takes them, as with every other answer.
  const sent = useRef(false);
  useEffect(() => {
    if (!termsIn || carried.length === 0 || sent.current) return;
    sent.current = true;
    if (photosMissing) void sendPhotos(carried);
    else forgetPhotos();
  }, [termsIn, carried, photosMissing, sendPhotos]);
  // Whether a code may still be typed, asked once the step is reached, which
  // the API's answer needs the consents for (ADR-044 §6): offered if so, and
  // otherwise, or when the read fails, the walk goes on without it.
  useEffect(() => {
    if (current !== "invitation" || invitation !== "unasked") return;
    let live = true;
    fetchInvitations()
      .then((answer) => {
        if (!live) return;
        setInvitationReward(answer.reward);
        setInvitation(answer.redeemable ? "offered" : "done");
      })
      .catch(() => live && setInvitation("done"));
    return () => {
      live = false;
    };
  }, [current, invitation]);
  // A walk that showed something ends on a celebration, and home waits for its
  // button. Somebody sent here with nothing missing saw no step, and goes
  // home at once.
  const [walked, setWalked] = useState(false);
  useEffect(() => {
    if (current !== null && current !== "done") setWalked(true);
  }, [current]);
  const still = useReducedMotion();
  const [celebrated, setCelebrated] = useState(false);
  const ready = current === "done" && walked && !celebrated;
  // The offer, once on this phone, at the end of a walk (#681): asked when
  // the walk ends, marked as shown as it shows.
  const [offer, setOffer] = useState<"unasked" | "due" | "not">("unasked");
  const saved = profile.saved;
  useEffect(() => {
    if (current !== "done" || !walked || offer !== "unasked") return;
    let live = true;
    void offerDue({
      bio: saved.bio,
      bioPreset: saved.bioPreset,
      // What the API keeps of a prompt is an answer: it refuses a blank one.
      answeredPrompts: saved.prompts.length,
    }).then((due) => {
      if (!live) return;
      setOffer(due ? "due" : "not");
      if (due) void writePreference("profileOffered", "shown");
    });
    return () => {
      live = false;
    };
  }, [current, walked, offer, saved]);
  useEffect(() => {
    if (current === "done" && !ready && (!walked || offer === "not")) router.replace("/");
  }, [current, ready, walked, offer, router]);
  // Each step starts at its top: the ScrollView kept the last step's offset,
  // so a new step's title began under the status bar (10/10/2026).
  const scroll = useRef<ScrollView>(null);
  useEffect(() => {
    if (current) scroll.current?.scrollTo({ y: 0, animated: false });
  }, [current]);
  // A stored answer is where the step starts: only an outdated consent leaves
  // one here (a withdrawal takes it), and a new wording asks everybody at once.
  const storedSeeks = state.status === "ready" ? state.onboarding.preferences.seeks : null;
  useEffect(() => {
    if (current !== "seeks" || seeks !== null) return;
    setSeeks(storedSeeks ?? []);
    setSeeksHeld(storedSeeks !== null);
  }, [current, seeks, storedSeeks]);
  // Reached once, by the status: from here on the step stands until its Continue.
  useEffect(() => {
    if (current === "photos") setPhotosHeld(true);
  }, [current]);
  const age = state.status === "ready" ? state.onboarding.age : null;
  // From when a refused change of gender is possible (#147).
  const changeFrom = state.status === "ready" ? state.onboarding.nextChange.gender : null;
  // The age step is open only while no window is stored (ADR-010 §13): a
  // withdrawal asks whom one seeks again and keeps the window, so the default
  // around the person's age is all this step ever starts from.
  useEffect(() => {
    if (current === "age" && ages === null && age !== null) setAges(defaultAgeWindow(age));
  }, [current, ages, age]);

  const setField = (key: keyof ProfileFields, value: string | undefined) =>
    profile.update({ fields: withField(profile.draft.fields, key, value) });
  /** A profile step: the draft is saved, then the status read again. */
  const saveProfileStep = () => step(() => profile.save());
  /** The home's two steps: the API's answer says what the card will say, for the second. */
  const saveHomeStep = (update: HomeUpdate) =>
    step(async () => setHomeShown(await saveHome(update)));

  const profileFailed = profile.notice?.kind === "error";
  // A change refused for its cadence is said as that (#147), an answer refused
  // for its consent too (ADR-010 §16), a code the list lacks as that (ADR-061
  // §4), a refused profile save in the profile's own words (#223), the rest as
  // a step that did not go through. iOS has no live regions, so it is spoken.
  const failure = !(failed || profileFailed)
    ? null
    : failedCode === "change_too_soon"
      ? t("errors.change_too_soon")
      : failedCode === "consent_required"
        ? t("errors.special_category_locked")
        : failedCode === "postal_code_unknown"
          ? t("errors.postal_code_unknown")
          : failed
            ? t("onboarding.failed")
            : profileErrorText(profile.notice, t);
  useSpokenOnIos(failure);

  if (
    state.status === "loading" ||
    profile.status === "loading" ||
    deciding ||
    // The invitation's own heading comes only with the answer that offers it.
    (current === "invitation" && !(invitation === "offered" && invitationReward))
  ) {
    return <LoadingScreen />;
  }
  if (
    state.status === "error" ||
    profile.status === "error" ||
    current === null ||
    current === "stuck"
  ) {
    return (
      <LoadFailedScreen
        // A status that has no step for this person (`stuck`) is no failed
        // read: it reads as "other".
        error={
          state.status === "error" ? state.error : profile.status === "error" ? profile.error : null
        }
        onRetry={() => {
          void reload();
          void profile.reload();
        }}
      />
    );
  }
  // Home takes over at once (the effect above), and says what comes next.
  if (current === "done") {
    if (ready) {
      return (
        <ProfileReady
          still={still}
          onContinue={() => setCelebrated(true)}
          you={<OwnPhoto label={t("queue.hello.you")} inReview />}
        />
      );
    }
    if (offer === "due") {
      return (
        <ProfileOffer
          onFinish={() => {
            router.replace("/");
            router.push("/profile");
          }}
          onLater={() => router.replace("/")}
        />
      );
    }
    return <SafeAreaView className="flex-1 bg-background" />;
  }
  const { onboarding } = state;
  const { draft, update } = profile;
  if (current === "photos") {
    return (
      <PhotosScreen
        step={{
          reading: busy,
          onContinue: async () => {
            const read = await step(async () => undefined);
            // Only an answer that no longer lists photos ends the step: a photo refused meanwhile
            // keeps it, and the hold with it, so the next status read moves nobody on.
            if (read && !read.missing.includes("photos")) setPhotosHeld(false);
          },
        }}
      />
    );
  }
  const chosenSeeks = seeks ?? [];
  const specialConsented =
    onboarding.consents.specialCategory === bundledVersion("special_category");
  const specialOutdated =
    bundledVersion("special_category") !== onboarding.currentVersions.special_category;

  return (
    <SafeAreaView className="flex-1 bg-background">
      {/* The home's list lies under its field: a scroll reaches it past the keyboard. */}
      <KeyboardScrollView ref={scroll} contentContainerClassName="flex-grow gap-4 p-6">
        {failure !== null && <Text accessibilityLiveRegion="assertive">{failure}</Text>}
        {failed && failedCode === "change_too_soon" && changeFrom && (
          <Text>
            {t("onboarding.changeFrom", { date: formatDate(locale, new Date(changeFrom)) })}
          </Text>
        )}

        {current === "welcome" && (
          <View className="gap-4">
            <TermsOfUse saving={false} />
            {(["terms", "privacy"] as const).some(
              (kind) => bundledVersion(kind) !== onboarding.currentVersions[kind],
            ) ? (
              <Text accessibilityLiveRegion="polite">{t("onboarding.consents.outdatedApp")}</Text>
            ) : (
              <Button
                disabled={busy}
                onPress={() => {
                  tap();
                  // The answers from the phone waited for these (`save-held.ts`).
                  void step(async () => {
                    await giveAgreements(agreementsOf(locale));
                    const saved = await saveWaitingAnswers();
                    if (saved !== null) setHomeShown(saved);
                  });
                }}
              >
                {t("signIn.agree.button")}
              </Button>
            )}
          </View>
        )}

        {current === "verified" && (
          <View className="gap-4">
            <StepTitle>{t("onboarding.verified.title")}</StepTitle>
            <Text>{t("onboarding.verified.body")}</Text>
            {/* Said only where it is so: a save that failed is asked again below. */}
            {arrived && onboarding.missing.every((one) => one === "photos") && (
              <Text>{t("onboarding.verified.saved")}</Text>
            )}
            <View className="gap-2">
              {(["onboarding.verified.bank", "onboarding.verified.adult"] as const).map((line) => (
                <View key={line} className="flex-row items-start gap-2">
                  <Icon as={Check} size={18} className="mt-1 text-foreground" />
                  <Text className="shrink">{t(line)}</Text>
                </View>
              ))}
            </View>
            <CardNote kind="age" />
            <Button
              onward
              disabled={busy}
              onPress={() => {
                tap();
                setVerified(true);
              }}
            >
              {t("onboarding.continue")}
            </Button>
          </View>
        )}

        {current === "invitation" && invitationReward && (
          <InvitationStep reward={invitationReward} onDone={() => setInvitation("done")} />
        )}

        {current === "upload" && upload && (
          <View className="gap-4">
            <StepTitle>{t("onboarding.upload.title")}</StepTitle>
            {upload.running ? (
              <Text accessibilityLiveRegion="polite">
                {t("onboarding.upload.progress", { photo: upload.at + 1, total: upload.total })}
              </Text>
            ) : (
              <>
                <Text accessibilityLiveRegion="polite">
                  {t("onboarding.upload.some", { refused: upload.failed.length })}
                </Text>
                <Button
                  onPress={() => {
                    tap();
                    void sendPhotos(upload.failed);
                  }}
                >
                  {t("load.retry")}
                </Button>
                {/* The photos screen is next while two are not up, and takes new ones. */}
                <Button
                  variant="outline"
                  onPress={() => {
                    tap();
                    forgetPhotos();
                    setUpload(null);
                  }}
                >
                  {t("onboarding.continue")}
                </Button>
              </>
            )}
          </View>
        )}

        {current === "name" && (
          <View className="gap-4">
            <StepTitle>{t("onboarding.name.title")}</StepTitle>
            <NameEditor
              value={draft.displayName}
              onChange={(displayName) => update({ displayName })}
            />
            <CardNote kind="always" />
            <Button
              onward
              disabled={busy || profile.saving || draft.displayName.trim().length === 0}
              onPress={() => {
                tap();
                void saveProfileStep();
              }}
            >
              {t("onboarding.continue")}
            </Button>
          </View>
        )}

        {current === "gender" && (
          <View className="gap-4">
            <StepTitle>{t("onboarding.gender.title")}</StepTitle>
            <Text>{t("onboarding.gender.explain")}</Text>
            <GenderChips chosen={gender} onChoose={setGender} />
            <CardNote kind="always" />
            <Button
              onward
              disabled={busy || gender === null}
              onPress={() => {
                tap();
                if (!gender) return;
                // The label is offered after a non-binary gender only, by design (ADR-019 §1).
                setLabelPending(gender === "non_binary");
                void step(() => saveGender(gender));
              }}
            >
              {t("onboarding.continue")}
            </Button>
          </View>
        )}

        {current === "identityLabel" && (
          <View className="gap-4">
            <StepTitle>{t("onboarding.identityLabel.title")}</StepTitle>
            <Text>{t("onboarding.identityLabel.explain")}</Text>
            <IdentityLabelChips
              chosen={draft.fields.identityLabel}
              onChange={(label) => setField("identityLabel", label)}
            />
            <Button
              onward
              disabled={busy || profile.saving || draft.fields.identityLabel === undefined}
              onPress={() => {
                tap();
                setLabelPending(false);
                void saveProfileStep();
              }}
            >
              {t("onboarding.continue")}
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onPress={() => {
                tap();
                setField("identityLabel", undefined);
                setLabelPending(false);
              }}
            >
              {t("onboarding.identityLabel.skip")}
            </Button>
          </View>
        )}

        {current === "seeks" && (
          <View className="gap-4">
            <StepTitle>{t("onboarding.seeks.title")}</StepTitle>
            <Text>{t("onboarding.seeks.explain")}</Text>
            <SeeksChips chosen={chosenSeeks} onChange={setSeeks} />
            {/* Article 9: the consent on the screen that collects the answer (ADR-019 §4). */}
            <SensitiveConsent
              checked={specialConsented}
              disabled={busy || specialConsented}
              outdated={specialOutdated}
              onChange={(on) => {
                // Recorded as soon as it is given; Settings withdraws it.
                if (on && !specialConsented) {
                  void step(() =>
                    giveConsent(
                      "special_category",
                      bundledVersion("special_category"),
                      consentLocale(locale),
                    ),
                  );
                }
              }}
            />
            <CardNote kind="nobody" />
            {/* Saved on leaving the screen (ADR-010 §13): an app closed before the ages keeps it. */}
            <Button
              onward
              disabled={busy || chosenSeeks.length === 0 || !specialConsented}
              onPress={() => {
                tap();
                void step(async () => {
                  await savePreferences({ seeks: chosenSeeks });
                  setSeeksHeld(false);
                });
              }}
            >
              {t("onboarding.continue")}
            </Button>
          </View>
        )}

        {current === "age" && ages && (
          <View className="gap-4">
            <StepTitle>{t("onboarding.age.title")}</StepTitle>
            <AgeWindowPicker ages={ages} onChange={setAges} />
            <CardNote kind="nobody" />
            <Button
              onward
              disabled={busy}
              onPress={() => {
                tap();
                void step(() => savePreferences({ ageWindow: ages }));
              }}
            >
              {t("onboarding.continue")}
            </Button>
          </View>
        )}

        {current === "intent" && (
          <View className="gap-4">
            <StepTitle>{t("onboarding.intent.title")}</StepTitle>
            <Text>{t("onboarding.intent.explain")}</Text>
            <FieldEditor field="intent" draft={draft} update={update} alone untitled />
            <Button
              onward
              disabled={busy || profile.saving || draft.fields.intent === undefined}
              onPress={() => {
                tap();
                void saveProfileStep();
              }}
            >
              {t("onboarding.continue")}
            </Button>
          </View>
        )}

        {current === "home" && (
          <View className="gap-4">
            <StepTitle>{t("onboarding.home.title")}</StepTitle>
            <Text>{t("profile.place.explain")}</Text>
            <PlacePicker
              busy={busy}
              refused={failedCode === "postal_code_unknown"}
              onPick={(postalCode) => void saveHomeStep({ postalCode })}
            />
          </View>
        )}

        {/* Local, as the identity label is: an app closed here leaves the town, and the profile's row still offers this. */}
        {current === "homeShown" && homeShown && (
          <View className="gap-4">
            <PlaceChoice
              heading="h1"
              home={homeShown}
              busy={busy}
              onChoose={(showArea) => void saveHomeStep({ showArea })}
            />
            {/* Through `step`, so that a choice that failed is not said on the step after. */}
            <Button
              onward
              disabled={busy}
              onPress={() => {
                tap();
                void step(async () => setHomeShown(null));
              }}
            >
              {t("onboarding.continue")}
            </Button>
          </View>
        )}
      </KeyboardScrollView>
    </SafeAreaView>
  );
}
