import { formatDate } from "@kuutti/i18n";
import {
  type Gender,
  type InvitationReward,
  type OnboardingStatus,
  type OnboardingStep,
  PROMPTS_FOR_COMPLETENESS,
  type ProfileFields,
} from "@kuutti/schema";
import { useRouter } from "expo-router";
import Check from "lucide-react-native/icons/check";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { type ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CardNote } from "@/components/CardNote";
import { LoadFailedScreen, LoadingScreen } from "@/components/LoadFailed";
import { useSpokenOnIos } from "@/components/Notice";
import { StepFoot, StepFrame, type Way } from "@/components/step-frame";
import { Card, CardContent } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { OwnPhoto, PhotosScreen, setPhotoCaption, uploadPhoto } from "@/features/media";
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
  profileErrorText,
  promptsProgress,
  SeeksChips,
  saveGender,
  saveHome,
  savePreferences,
  useProfile,
  usePrompts,
  withHeight,
  writtenIn,
} from "@/features/profile";
import { fetchInvitations, InvitationStep } from "@/features/rewards";
import { useT } from "@/lib/locale";
import { isCurrentSession, sessionGeneration } from "@/lib/session";
import { within } from "@/lib/within";
import { UNSPOKEN } from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";
import { HARD_SHADOW, useHardShadow } from "@/theme/shadow";
import { useReducedMotion } from "@/theme/useReducedMotion";
import { After } from "../after/After";
import { afterAt } from "../after/mark";
import type { AfterAt } from "../after/steps";
import { giveAgreements } from "../agreements";
import type { HeldPhoto } from "../held-answers";
import { SensitiveConsent } from "../SensitiveConsent";
import { AcceptLine, TermsOfUse } from "../TermsOfUse";
import { neededOf, STEP_FIELDS } from "../walk/steps";
import { bundledVersion, consentLocale, giveConsent } from "./client";
import { letIn, wasLetIn } from "./let-in";
import { OtherOptions } from "./OtherOptions";
import { ProfileReady } from "./ProfileReady";
import {
  forgetHeldPhotos,
  forgetStrayFiles,
  givenBeforeBank,
  heldPhotosWait,
  onBrought,
  returnHeldPhotos,
  SAVING_WAIT_MS,
  saveWaitingAnswers,
  sendHeldVoice,
  takeArrival,
  takeHeldPhotos,
} from "./save-held";
import { useOnboarding } from "./useOnboarding";

/**
 * What can be asked here: what the API says is missing, and having kids,
 * wanting them and smoking, which the phone alone waits for (#958). The API
 * never names those: every account from before would be sent back here.
 */
type Asked = OnboardingStep | "kids" | "smoking";

type Step =
  | Exclude<Asked, "terms" | "privacy" | "age_window">
  | "welcome"
  | "verified"
  | "invitation"
  | "upload"
  | "identityLabel"
  | "after"
  | "stuck"
  | "done";

/** The questions the profile's own document answers: none can be drawn or saved while it cannot be read. */
const OF_THE_PROFILE: readonly Asked[] = [
  "name",
  "height",
  "education",
  "languages",
  "kids",
  "smoking",
  "intent",
  "prompts",
];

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
   * A first walk: answers came with this sign-in from the phone, the account
   * was made by it, or nobody has come through here on it yet.
   */
  first: boolean;
  /** "Identity verified" has been read and left. */
  verified: boolean;
  /**
   * The steps this person is not asked, missing or not (#922): what they had
   * answered before the bank, which the phone goes on saving by itself, and
   * what they went on without after it could not be saved.
   */
  passed: ReadonlySet<Asked>;
  /** What the phone alone waits for and this new account has no answer to (#958). */
  phoneAsks: readonly Asked[];
  /** Where a new account stands in the screens after the bank, until they are through (`after/mark.ts`); null for everybody else. */
  after: AfterAt | null;
  /** Came through before in this session: only the terms and the privacy notice are asked again. */
  letIn: boolean;
  /** The photos from the phone are still going up, or some did not; null with none on their way. */
  upload: "running" | "failed" | null;
  invitation: InvitationOffer;
  /** A non-binary gender was just declared: the label is offered once, before the next step. */
  labelPending: boolean;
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
 * given before the bank did not land or a text has changed since (ADR-010 §15,
 * §26); on a first walk, that the identity is verified, once; a friend's invitation
 * code once, on a first walk, never required (#107); then the questions nobody
 * answered before the bank, in their order there, and the photos screen while
 * two are not up; then, for a new account, what nobody has to answer (#958),
 * with the photos from the phone going up behind it, and the wait for those
 * where they are not up by its end. Photos that did not go up are said before
 * it, while the phone still has them. An app closed among those screens opens
 * on the same one, before anything that is missing. What was answered and did
 * not save is not asked again (#922): home opens and says what is missing. The
 * ages are in no step: every account has some (#958). A step of the contract
 * this screen has no question for is "stuck".
 */
function nextStep(status: OnboardingStatus, local: LocalAnswers): Step {
  if (status.missing.includes("terms") || status.missing.includes("privacy")) return "welcome";
  if (local.after !== null && local.after !== "start") return "after";
  if (local.letIn) return "done";
  const missing = new Set<Asked>(
    [...status.missing, ...local.phoneAsks].filter(
      (step) => step !== "age_window" && !local.passed.has(step),
    ),
  );
  if (local.first && !local.verified) return "verified";
  // A walk resumed in another run of the app goes on where it was, and
  // Settings takes the code (ADR-044).
  if (local.first && local.invitation !== "done") return "invitation";
  if (local.upload === "failed" || (local.upload === "running" && local.after === null))
    return "upload";
  if (missing.has("name")) return "name";
  if (missing.has("gender")) return "gender";
  if (local.labelPending) return "identityLabel";
  if (missing.has("height")) return "height";
  if (missing.has("home")) return "home";
  if (missing.has("education")) return "education";
  if (missing.has("languages")) return "languages";
  if (missing.has("kids")) return "kids";
  if (missing.has("smoking")) return "smoking";
  if (missing.has("seeks") || local.seeksHeld) return "seeks";
  if (missing.has("intent")) return "intent";
  if (missing.has("photos") || local.photosHeld) return "photos";
  if (missing.has("prompts")) return "prompts";
  if (missing.size > 0) return "stuck";
  return local.after === null ? "done" : "after";
}

/**
 * The first minutes after the bank login (#46, #146, #681, #863, ADR-010):
 * the questions were asked before it and saved as it ended (`save-held.ts`),
 * so a first walk reads that the identity is verified and may type a friend's
 * code, while its photos go up through the API (rule 4). A new account is then
 * asked what nobody has to answer (`After`, #958); anybody else waits for the
 * photos. Somebody who signed in with no answers on the phone is asked here
 * what onboarding waits for, one question per screen, the question its heading
 * (#581), every answer a button, none of them numbered. Nothing that fails to
 * save keeps anybody here (#922): what was answered before the bank is not
 * asked again, a question whose save fails has "Continue without this", and
 * home opens either way, once the terms and the privacy notice are in; the
 * terms are asked again as links to the newest texts, the article 9 consent
 * stands on the screen that collects whom one seeks, and the photos step is the
 * photos screen itself. The API decides what is still missing, but for having
 * kids, wanting them and smoking, which only a new account is asked; this
 * screen shows the next thing and leaves when nothing is. The profile's own
 * draft carries the name and every answer of the profile (#47). A walk that
 * asked a question and left nothing missing ends on `ProfileReady`. Whoever
 * does not want to agree finds the ways out behind "Other options" (#911,
 * ADR-010 §26).
 */
export function OnboardingScreen() {
  const { t, locale } = useT();
  const router = useRouter();
  const tap = useHapticTap();
  const { state, busy, failed, failedCode, reload, step, dismiss } = useOnboarding();
  const profile = useProfile();
  const [invitation, setInvitation] = useState<InvitationOffer>("unasked");
  const [invitationReward, setInvitationReward] = useState<InvitationReward | null>(null);
  const [seeks, setSeeks] = useState<Gender[] | null>(null);
  const [seeksHeld, setSeeksHeld] = useState(false);
  const [photosHeld, setPhotosHeld] = useState(false);
  const [labelPending, setLabelPending] = useState(false);
  const [home, setHome] = useState<HomeAnswer | null>(null);
  const [arrived, setArrived] = useState(false);
  // What the bank login brought from the phone (#863): that it brought answers
  // at all, and the photos, which wait in memory to go up. A sign-in still under
  // way hands them over to a screen already open, and has it read the status
  // again (#898). With no photos on their way there are none to keep: files left
  // by an app the system ended on its way here go.
  const photosWait = useSyncExternalStore(onBrought, heldPhotosWait);
  const given = useSyncExternalStore(onBrought, givenBeforeBank);
  const [passed, setPassed] = useState<ReadonlySet<Asked>>(new Set());
  /** Whether they came through before in this session; null until the phone has said so. */
  const [through, setThrough] = useState<boolean | null>(null);
  useEffect(() => {
    void wasLetIn().then(setThrough);
  }, []);
  /** Where a new account stands in the screens after the bank (#958); null for everybody else, undefined until the phone has said so. */
  const [after, setAfter] = useState<AfterAt | null | undefined>(undefined);
  /** They are on the screen, and stand until their end: a status read behind them, or one that fails, takes nothing typed away. */
  const [afterOpen, setAfterOpen] = useState(false);
  const afterNow = useRef(afterOpen);
  afterNow.current = afterOpen;
  useEffect(() => {
    const look = () => {
      if (takeArrival()) setArrived(true);
      // Again with each: this screen can open before the sign-in has said that it made the account.
      void afterAt().then(setAfter);
      // A save that lands late tells this too, and a voice answer may be being recorded by then.
      if (!afterNow.current) forgetStrayFiles();
    };
    look();
    return onBrought(() => {
      look();
      void reload();
    });
  }, [reload]);
  const [gender, setGender] = useState<Gender | null>(null);
  const [verified, setVerified] = useState(false);
  const [upload, setUpload] = useState<Upload | null>(null);
  // Whether this is a first walk, decided once, by the first status that has
  // the terms: the phone brought answers, the sign-in made the account and its
  // screens after the bank have not begun, or the account was never through
  // here and this phone knows nothing of how it came to be.
  const [first, setFirst] = useState<boolean | null>(null);
  const termsIn =
    state.status === "ready" &&
    !state.onboarding.missing.includes("terms") &&
    !state.onboarding.missing.includes("privacy");
  const registered = state.status === "ready" && state.onboarding.state === "registered";
  const photosMissing = state.status === "ready" && state.onboarding.missing.includes("photos");
  useEffect(() => {
    if (!termsIn || first !== null || after === undefined) return;
    setFirst(arrived || after === "start" || (after === null && registered));
  }, [termsIn, first, arrived, after, registered]);
  // Known a moment after the terms are. Until then there is no step: one
  // worked out without it would pass "Identity verified", and the photos
  // step, reached that way before the upload starts, would stand (it stands
  // until its Continue) for somebody whose photos then go up.
  const deciding =
    !afterOpen && termsIn && (first === null || through === null || after === undefined);
  // Until the profile is read they count as open, and its loading is what shows.
  const answered: ProfileFields = profile.status === "ready" ? profile.saved.fields : {};
  const phoneAsks = (["kids", "smoking"] as const).filter((asked) =>
    neededOf(asked).some((field) => answered[field] === undefined),
  );
  const current: Step | null = afterOpen
    ? "after"
    : state.status === "ready" && !deciding
      ? nextStep(state.onboarding, {
          first: first === true,
          verified,
          passed: new Set<Asked>([...given, ...passed]),
          phoneAsks: after === "start" ? phoneAsks : [],
          after: after ?? null,
          letIn: through === true,
          upload: upload === null ? null : upload.running ? "running" : "failed",
          invitation,
          labelPending,
          seeksHeld,
          photosHeld,
        })
      : null;
  const lacking = state.status === "ready" && state.onboarding.missing.length > 0;
  useEffect(() => {
    if (current !== "after" || afterOpen) return;
    setAfterOpen(true);
    // What onboarding waits for is behind them: an app closed from here on asks
    // none of it again, and home says what is missing (#922).
    if (lacking) void letIn();
  }, [current, afterOpen, lacking]);
  /** The last status that could be read, which the screens after the bank go by. */
  const known = useRef<OnboardingStatus | null>(null);
  if (state.status === "ready") known.current = state.onboarding;
  /**
   * Sends the photos up one after another, in the order the card is to show
   * them, each with the caption picked for it right behind it. One the API
   * does not take is kept for another try, its caption with it; when all are
   * up their files go from the phone. They are one person's: each upload takes
   * the session of the moment it starts, so once the session these began in is
   * over no more of them goes up, and the files are left alone, since the phone
   * may hold the next person's by then (#880).
   */
  // Photos the API did not take can be sent again from this screen while it is
  // open; one that closes hands them back, for the next to send (#898), with
  // the session they were sent in.
  const unsent = useRef<{ owner: number; photos: HeldPhoto[] } | null>(null);
  const up = useRef(true);
  useEffect(() => {
    up.current = true;
    return () => {
      up.current = false;
      if (unsent.current) returnHeldPhotos(unsent.current.owner, unsent.current.photos);
    };
  }, []);
  const sendPhotos = useCallback(
    async (photos: HeldPhoto[]) => {
      const owner = sessionGeneration();
      unsent.current = null;
      const failed: HeldPhoto[] = [];
      for (const [at, photo] of photos.entries()) {
        if (!isCurrentSession(owner)) return;
        setUpload({ at, total: photos.length, running: true, failed: [] });
        try {
          const { id } = await uploadPhoto(photo);
          if (photo.caption && isCurrentSession(owner)) {
            // The photo is up whatever becomes of its caption, which the photos page still offers.
            await setPhotoCaption(id, photo.caption).catch(() => undefined);
          }
        } catch {
          // Refused or not sent: said under the count, with another try while the file is here.
          failed.push(photo);
        }
      }
      if (!isCurrentSession(owner)) return;
      // Once more, where the voice answer did not get through beside them.
      void sendHeldVoice();
      if (failed.length === 0) forgetHeldPhotos();
      else if (up.current) unsent.current = { owner, photos: failed };
      else returnHeldPhotos(owner, failed);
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
  // the person is reading: until they are up they are in memory alone, and a
  // screen that closes before that leaves them to the next. Only an account
  // that lacks photos takes them, as with every other answer.
  useEffect(() => {
    if (!termsIn || !photosWait) return;
    const photos = takeHeldPhotos();
    if (photos.length === 0) return;
    if (photosMissing) void sendPhotos(photos);
    else forgetHeldPhotos();
  }, [termsIn, photosWait, photosMissing, sendPhotos]);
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
  // A walk that asked a question ends on a celebration, and home waits for its
  // button. Somebody sent here with nothing missing saw no step, and somebody
  // who only agreed to a new text made no profile now: they go home at once.
  // So does somebody with something missing, whose profile is not ready: home
  // opens for them, as this phone remembers (#922), and says what is missing.
  const [walked, setWalked] = useState(false);
  useEffect(() => {
    if (current !== null && current !== "welcome" && current !== "done") setWalked(true);
  }, [current]);
  const still = useReducedMotion();
  const [celebrated, setCelebrated] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const ready = current === "done" && walked && !celebrated && !lacking;
  useEffect(() => {
    if (current !== "done" || ready) return;
    void (lacking ? letIn() : Promise.resolve()).then(() => router.replace("/"));
  }, [current, ready, lacking, router]);
  const prompts = usePrompts(profile.draft.prompts, (next) => profile.update({ prompts: next }));
  // Each step starts at its top: the ScrollView kept the last step's offset,
  // so a new step's title began under the status bar (10/10/2026); so does
  // each ten of the questions, and the cards of those picked.
  const scroll = useRef<ScrollView>(null);
  useEffect(() => {
    if (current) scroll.current?.scrollTo({ y: 0, animated: false });
  }, [current, prompts.open, prompts.at]);
  // What stands in the wheel's band is the answer, turned or not, as in the
  // walk: the draft takes it once, as the step opens.
  const heightAsked = current === "height" && profile.status === "ready";
  useEffect(() => {
    if (heightAsked) profile.update({ fields: withHeight(profile.draft.fields) });
  }, [heightAsked]);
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
  // From when a refused change of gender is possible (#147).
  const changeFrom = state.status === "ready" ? state.onboarding.nextChange.gender : null;

  /** A profile step: the draft is saved, then the status read again. */
  const saveProfileStep = () => step(() => profile.save());
  /** The code the API's list lacks, sent last: no answer to send again. */
  const [sentCode, setSentCode] = useState<string | null>(null);
  const refusedCode = failedCode === "postal_code_unknown" ? sentCode : null;

  const profileFailed = profile.notice?.kind === "error";
  // A change refused for its cadence is said as that (#147), an answer refused
  // for its consent too (ADR-010 §16), a refused profile save in the profile's
  // own words (#223), the rest as a step that did not go through. A code the
  // list lacks (ADR-061 §4) is said by its field, as any digits it lacks, for as
  // long as they stand in it. iOS has no live regions, so it is spoken.
  const failure = !(failed || profileFailed)
    ? null
    : failedCode === "change_too_soon"
      ? t("errors.change_too_soon")
      : failedCode === "consent_required"
        ? t("errors.special_category_locked")
        : failedCode === "postal_code_unknown"
          ? null
          : failed
            ? t("onboarding.failed")
            : profileErrorText(profile.notice, t);
  useSpokenOnIos(failure);
  // A question whose answer did not save may be left without one, from then on
  // (#922): the step a save was sent from, since a refusal can come once the
  // next one stands.
  const sentFrom = useRef<Step | null>(null);
  const [tripped, setTripped] = useState<Step | null>(null);
  useEffect(() => {
    if (failed || profileFailed) setTripped(sentFrom.current);
  }, [failed, profileFailed]);
  /** On from questions without their answers: home says what is missing. */
  const goWithout = (steps: readonly Asked[]) => {
    tap();
    // What was typed goes too: with it every later save of the profile could be refused.
    profile.update(profile.saved);
    dismiss();
    setLabelPending(false);
    setSeeksHeld(false);
    setPhotosHeld(false);
    setPassed((before) => new Set([...before, ...steps]));
  };

  if (current === "after" && after && known.current) {
    return (
      <After
        at={after}
        status={known.current}
        onEnd={() => {
          setAfter(null);
          setAfterOpen(false);
        }}
      />
    );
  }
  const ofTheProfile =
    current === "identityLabel" || OF_THE_PROFILE.some((asked) => asked === current);
  if (
    state.status === "loading" ||
    (ofTheProfile && profile.status === "loading") ||
    deciding ||
    // The invitation's own heading comes only with the answer that offers it.
    (current === "invitation" && !(invitation === "offered" && invitationReward))
  ) {
    return <LoadingScreen />;
  }
  if (state.status === "error" || current === null || current === "after" || current === "stuck") {
    return (
      <LoadFailedScreen
        // A status that has no step for this person (`stuck`) is no failed
        // read: it reads as "other".
        error={state.status === "error" ? state.error : null}
        onRetry={() => {
          void reload();
          void profile.reload();
        }}
      />
    );
  }
  if (ofTheProfile && profile.status === "error") {
    return (
      <LoadFailedScreen
        error={profile.error}
        onRetry={() => void profile.reload()}
        other={{ label: t("onboarding.without"), onPress: () => goWithout(OF_THE_PROFILE) }}
      />
    );
  }
  // Home takes over at once (the effect above), and says what comes next.
  if (current === "done") {
    return ready ? (
      <ProfileReady
        still={still}
        onContinue={() => setCelebrated(true)}
        you={<OwnPhoto label={t("queue.hello.you")} inReview />}
      />
    ) : (
      <SafeAreaView className="flex-1 bg-background" />
    );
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
          onWithout: () => goWithout(["photos"]),
        }}
      />
    );
  }
  if (leaving && (current === "welcome" || current === "seeks")) {
    return <OtherOptions onBack={() => setLeaving(false)} />;
  }
  /** For who does not want to agree: the ways out, a page of their own (#911). */
  const otherOptions: Way = {
    label: t("onboarding.otherOptions"),
    disabled: busy,
    onPress: () => {
      tap();
      setLeaving(true);
    },
  };
  const chosenSeeks = seeks ?? [];
  const specialConsented =
    onboarding.consents.specialCategory === bundledVersion("special_category");
  const specialOutdated =
    bundledVersion("special_category") !== onboarding.currentVersions.special_category;

  const refusal = [
    failure,
    failed && failedCode === "change_too_soon" && changeFrom
      ? t("onboarding.changeFrom", { date: formatDate(locale, new Date(changeFrom)) })
      : null,
  ].filter((words) => words !== null);
  const common = { scroll, refusal: refusal.length > 0 ? refusal.join(" ") : null };
  /** The way on from a step, once what it asks is answered. */
  const onward = (go: () => void, ready = true): Way => ({
    label: t("onboarding.continue"),
    disabled: busy || !ready,
    onPress: () => {
      tap();
      sentFrom.current = current;
      go();
    },
  });
  /** The way past a question whose answer did not save, or cannot, under the way on. */
  const without = (cannotSave = false): Way[] =>
    cannotSave || tripped === current
      ? [
          {
            label: t("onboarding.without"),
            disabled: busy || profile.saving,
            onPress: () => goWithout([current as Asked]),
          },
        ]
      : [];

  /** A step of the profile's own answers, drawn as the walk draws it: it waits for those it needs, the rest may be left. */
  const fieldsStep = (
    asked: "identityLabel" | "height" | "education" | "languages" | "kids" | "smoking" | "intent",
    title: string,
    own: { skip?: Way; go?: () => void } = {},
  ) => {
    const fields = STEP_FIELDS[asked] ?? [];
    const [only] = fields;
    const alone = fields.length === 1 ? only : undefined;
    const needed = neededOf(asked);
    const answers = draft.fields as Record<string, unknown>;
    const given = needed.filter((field) => answers[field] !== undefined).length;
    return (
      <StepFrame
        {...common}
        title={title}
        // Of several questions each says its own.
        explain={alone && captionOf(t, alone)}
        skip={own.skip}
        note={
          alone ? (
            <CardLine field={alone} draft={draft} update={update} />
          ) : (
            asked === "education" && <NeededNote />
          )
        }
        foot={
          <StepFoot
            onward={onward(
              own.go ?? (() => void saveProfileStep()),
              !profile.saving &&
                given === needed.length &&
                !carriesContact(...writtenIn(draft.fields)),
            )}
            answered={
              needed.length > 1
                ? { answered: given, total: needed.length, needed: true }
                : undefined
            }
            others={without()}
          />
        }
      >
        {fields.map((field) => (
          <FieldEditor
            key={field}
            field={field}
            draft={draft}
            update={update}
            untitled={field === alone}
            lineApart={field === alone}
            needed={asked === "education" && field === only}
          />
        ))}
      </StepFrame>
    );
  };

  switch (current) {
    case "welcome": {
      const asked = (["terms", "privacy"] as const).filter((kind) =>
        onboarding.missing.includes(kind),
      );
      return (
        <StepFrame
          {...common}
          title={t("signIn.agree.title")}
          // Somebody past the registration agreed to these before.
          explain={
            onboarding.state === "registered"
              ? undefined
              : t("onboarding.agree.changed", {
                  which: asked.length > 1 ? "both" : (asked[0] ?? "both"),
                })
          }
          note={<AcceptLine />}
          foot={
            <StepFoot
              onward={{
                // The answers from the phone waited for these (`save-held.ts`).
                ...onward(
                  () =>
                    void step(async () => {
                      await giveAgreements({ locale: consentLocale(locale) });
                      await within(SAVING_WAIT_MS, saveWaitingAnswers());
                    }),
                ),
                label: t("signIn.agree.button"),
              }}
              others={[otherOptions]}
            />
          }
        >
          <TermsOfUse />
        </StepFrame>
      );
    }

    case "verified":
      return (
        <StepFrame
          {...common}
          art={<Medal />}
          title={t("onboarding.verified.title")}
          explain={t("onboarding.verified.body")}
          foot={<StepFoot onward={onward(() => setVerified(true))} />}
        >
          {/* Said only where it is so: what did not save is said on home. */}
          {arrived && onboarding.missing.every((one) => one === "photos") && (
            <Text variant="muted" className="text-option">
              {t("onboarding.verified.saved")}
            </Text>
          )}
          <Card>
            <CardContent className="gap-[12px]">
              {(["onboarding.verified.bank", "onboarding.verified.adult"] as const).map((line) => (
                <View key={line} className="flex-row items-start gap-[10px]">
                  <Icon as={Check} size={18} strokeWidth={3} className="mt-[2px] text-foreground" />
                  <Text className="shrink">{t(line)}</Text>
                </View>
              ))}
            </CardContent>
          </Card>
          <CardNote kind="age" />
        </StepFrame>
      );

    case "invitation":
      return invitationReward ? (
        <InvitationStep reward={invitationReward} onDone={() => setInvitation("done")} />
      ) : null;

    case "upload":
      if (!upload) return null;
      return upload.running ? (
        <StepFrame {...common} title={t("onboarding.upload.title")}>
          <Text accessibilityLiveRegion="polite">
            {t("onboarding.upload.progress", { photo: upload.at + 1, total: upload.total })}
          </Text>
        </StepFrame>
      ) : (
        <StepFrame
          {...common}
          title={t("onboarding.upload.title")}
          foot={
            <StepFoot
              onward={{
                label: t("load.retry"),
                onPress: () => {
                  tap();
                  void sendPhotos(upload.failed);
                },
              }}
              // Home, which says that photos are missing; the profile takes new ones.
              others={[
                {
                  label: t("onboarding.continue"),
                  onPress: () => {
                    tap();
                    unsent.current = null;
                    forgetHeldPhotos();
                    setUpload(null);
                  },
                },
              ]}
            />
          }
        >
          <Text accessibilityLiveRegion="polite">
            {t("onboarding.upload.some", { refused: upload.failed.length })}
          </Text>
        </StepFrame>
      );

    case "name":
      return (
        <StepFrame
          {...common}
          title={t("onboarding.name.title")}
          explain={captionOf(t, "name")}
          note={<CardNote kind="always" />}
          foot={
            <StepFoot
              onward={onward(
                () => void saveProfileStep(),
                !profile.saving &&
                  draft.displayName.trim().length > 0 &&
                  !carriesContact(draft.displayName),
              )}
              others={without()}
            />
          }
        >
          <NameEditor
            value={draft.displayName}
            onChange={(displayName) => update({ displayName })}
          />
        </StepFrame>
      );

    case "gender":
      return (
        <StepFrame
          {...common}
          title={t("onboarding.gender.title")}
          explain={captionOf(t, "gender")}
          note={<CardNote kind="always" />}
          foot={
            <StepFoot
              onward={onward(() => {
                if (!gender) return;
                // The label is offered after a non-binary gender only, by design (ADR-019 §1).
                setLabelPending(gender === "non_binary");
                void step(() => saveGender(gender));
              }, gender !== null)}
              others={without()}
            />
          }
        >
          <GenderChips chosen={gender} onChoose={setGender} />
        </StepFrame>
      );

    case "identityLabel":
      return fieldsStep("identityLabel", t("onboarding.identityLabel.title"), {
        skip: {
          label: t("onboarding.identityLabel.skip"),
          disabled: busy,
          onPress: () => {
            tap();
            const { identityLabel: _label, ...rest } = draft.fields;
            update({ fields: rest });
            setLabelPending(false);
          },
        },
        go: () => {
          setLabelPending(false);
          void saveProfileStep();
        },
      });

    case "height":
      return fieldsStep("height", t("onboarding.height.title"));

    case "home":
      return (
        <StepFrame
          {...common}
          title={t("onboarding.home.title")}
          explain={captionOf(t, "home")}
          foot={
            <StepFoot
              onward={onward(
                () => {
                  if (!home) return;
                  setSentCode(home.postalCode);
                  void step(() => saveHome(home));
                },
                home !== null && home.postalCode !== refusedCode,
              )}
              others={without()}
            />
          }
        >
          <HomeEditor home={home} busy={busy} refused={refusedCode} onChange={setHome} />
        </StepFrame>
      );

    case "education":
      return fieldsStep("education", t("onboarding.about.education"));

    case "languages":
      return fieldsStep("languages", t("onboarding.languages.title"));

    case "kids":
      return fieldsStep("kids", t("onboarding.about.kids"));

    case "smoking":
      return fieldsStep("smoking", t("onboarding.about.smoking"));

    case "seeks":
      return (
        <StepFrame
          {...common}
          title={t("onboarding.seeks.title")}
          explain={captionOf(t, "seeks")}
          note={<CardNote kind="nobody" />}
          foot={
            // Saved on leaving the screen (ADR-010 §13): an app closed before the next one keeps it.
            <StepFoot
              onward={onward(
                () =>
                  void step(async () => {
                    await savePreferences({ seeks: chosenSeeks });
                    setSeeksHeld(false);
                  }),
                chosenSeeks.length > 0 && specialConsented,
              )}
              // An app whose wording is older cannot send the consent at all.
              others={[...without(specialOutdated), ...(specialOutdated ? [otherOptions] : [])]}
            />
          }
        >
          <SeeksChips chosen={chosenSeeks} onChange={setSeeks} />
          {/* Article 9: the consent on the screen that collects the answer (ADR-019 §4). */}
          <SensitiveConsent
            checked={specialConsented}
            disabled={busy || specialConsented}
            outdated={specialOutdated}
            onChange={(on) => {
              // Recorded as soon as it is given; Settings withdraws it.
              if (on && !specialConsented) {
                sentFrom.current = current;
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
        </StepFrame>
      );

    case "intent":
      return fieldsStep("intent", t("onboarding.intent.title"));

    case "prompts": {
      const { answered, total } = promptsProgress(draft.prompts);
      return prompts.over ? (
        <StepFrame
          {...common}
          back={{ label: t("signIn.stage.back"), onPress: prompts.close }}
          corner={prompts.corner}
          title={prompts.title}
        >
          {prompts.choices}
        </StepFrame>
      ) : (
        <StepFrame
          {...common}
          corner={prompts.open ? prompts.corner : undefined}
          title={t("profile.section.prompts.title")}
          explain={captionOf(t, "prompts")}
          note={<CardNote kind="words" />}
          foot={
            <StepFoot
              onward={onward(
                () => void saveProfileStep(),
                !profile.saving &&
                  answered >= PROMPTS_FOR_COMPLETENESS &&
                  !carriesContact(...draft.prompts.map((prompt) => prompt.answer)),
              )}
              answered={{ answered, total, needed: true }}
              others={without()}
            />
          }
        >
          {prompts.open ? prompts.choices : prompts.cards}
        </StepFrame>
      );
    }
  }
}

/** The tick over "Identity verified": decoration, since the words under it say it. */
function Medal() {
  return (
    <View
      className="mb-[10px] mt-[20px] size-[94px] items-center justify-center self-center rounded-full border-2 border-solid border-stroke bg-primary"
      style={useHardShadow(HARD_SHADOW.control)}
      {...UNSPOKEN}
    >
      <Icon as={Check} size={46} strokeWidth={3} className="text-primary-foreground" />
    </View>
  );
}
