import {
  caseNumberLine,
  formatDate,
  type PlainMessageKey,
  realLocale,
  sanctionStatement,
} from "@kuutti/i18n";
import { CaseNumber, SanctionReason } from "@kuutti/schema";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, BackHandler, Platform, View } from "react-native";
import { Opening } from "@/components/Opening";
import { StepFoot, StepFrame } from "@/components/step-frame";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { forgetRecording } from "@/features/media";
import { apiBaseUrl, codeOf } from "@/lib/api";
import { useT } from "@/lib/locale";
import {
  isCurrentSession,
  loginMark,
  markLoginStarted,
  sessionGeneration,
  takeLoginStarted,
} from "@/lib/session";
import { within } from "@/lib/within";
import { useHapticTap } from "@/theme/haptics";
import { markAfter } from "./after/mark";
import {
  agreedOnThisPhone,
  bindAgreements,
  dropAgreements,
  dropUnboundAgreements,
  heldAgreements,
  holdAgreements,
  recordAgreements,
  takeAgreements,
} from "./agreements";
import { closeBrowser, openBrowser } from "./browser";
import {
  bindHeldAnswers,
  consentHeld,
  dropHeldAnswers,
  dropUnboundConsent,
  forgetPhoto,
  type HeldAnswers,
  heldAnswersNow,
  holdAnswers,
  readHeldAnswers,
  reclaimConsent,
  releaseConsent,
  takeHeldAnswers,
} from "./held-answers";
import { Intro } from "./Intro";
import { bundledVersion, consentLocale } from "./onboarding/client";
import {
  expectHeldAnswers,
  forgetStrayFiles,
  SAVING_WAIT_MS,
  saveHeldAnswers,
} from "./onboarding/save-held";
import { ReviewersWayIn } from "./review/ReviewersWayIn";
import { ReviewLock } from "./review/ReviewLock";
import { ReviewNotice } from "./review/ReviewNotice";
import { SensitiveConsent } from "./SensitiveConsent";
import { useSession } from "./session";
import { AcceptLine, TermsOfUse } from "./TermsOfUse";
import { challengeOf, newVerifier } from "./verifier";
import { answeredAll, walkDone } from "./walk/steps";
import { Walk } from "./walk/Walk";

/**
 * What the deep link `fi.kumpa://auth` may carry: a one-time code, or the
 * refusal's code, its date, and a suspension's or a ban's reason (#715) and
 * case number (#929).
 */
export type SignInParams = {
  code?: string;
  error?: string;
  until?: string;
  reason?: string;
  caseNumber?: string;
};

/** `stray`: the link answered no login of this phone's, so it has ended nothing here. */
type Failure = Omit<SignInParams, "code" | "error"> & { code: string; stray?: true };

/**
 * What a refusal's link comes to. Anybody can write one, so it is this phone's
 * only while a login it started is under way; any other says that alone, as a
 * code nobody here asked for does (#899). Somebody who was longer at the bank
 * than an attempt lives did ask: the API's word that it ran out keeps its
 * title, and ends nothing either.
 */
function refusalOf(failure: Failure): Failure {
  const login = loginMark();
  if (login === "under-way") return failure;
  const code =
    login === "late" && failure.code === "auth_state_mismatch" ? failure.code : "unexpected_link";
  return { code, stray: true };
}

type Phase = { kind: "idle" } | { kind: "exchanging" } | ({ kind: "error" } & Failure);

/**
 * Where a person signed out stands (#681, ADR-010 §22): what Kumpa is, the
 * questions, the terms, the bank. `review` is the reviewers' screen, behind
 * the lock of the first screen and of the bank's (#560, ADR-081).
 */
type Stage = "intro" | "questions" | "terms" | "identify" | "review";

/** A newcomer walks the questions; somebody with an account goes past them. */
type Path = "new" | "account";

/** The refusals a sanction explains (#715, ADR-073 §1): their reason, when the link carries one. */
const SANCTIONED = new Set(["auth_suspended", "auth_banned"]);

/**
 * The refusals with a fact of their own, the API's through the deep link and
 * the app's own, each with its text. Anything else, a link gone stale or a
 * failure on the way, is one thing, it did not work, go again, which the card's
 * title and Try again say (#581). A Map, so a crafted link (`?error=toString`)
 * finds nothing rather than a prototype member. The sign-in's rate limit
 * refuses a start through the link and an exchange with a 429 (ADR-026 §4):
 * one text for both, since both ask for the same wait.
 */
const REFUSALS: ReadonlyMap<string, PlainMessageKey> = new Map([
  ["auth_under_18", "signIn.error.auth_under_18"],
  ["auth_banned", "signIn.error.auth_banned"],
  ["auth_suspended", "signIn.error.auth_suspended"],
  ["auth_cancelled", "signIn.error.auth_cancelled"],
  ["auth_rate_limited", "signIn.error.auth_rate_limited"],
  ["rate_limited", "signIn.error.auth_rate_limited"],
  ["unexpected_link", "signIn.error.unexpected_link"],
  ["attestation_refused", "signIn.error.attestation_refused"],
]);

/**
 * The refusals that rest on the person, not on the attempt: another try today
 * only repeats them, and every try is a bank identification (#466). Their
 * button says what it does rather than that trying again may help, and it
 * stays, since the phone may be somebody else's.
 */
const LASTING_REFUSALS: ReadonlySet<string> = new Set([
  "auth_under_18",
  "auth_banned",
  "auth_suspended",
  "auth_cooldown",
]);

/**
 * The way in for somebody signed out (#863, ADR-010 §23; #681 before it):
 * what Kumpa is (`Intro`), every question of the profile and the photos, held
 * on the phone (`Walk`), the terms and the privacy notice (`TermsOfUse`, with
 * the consent for sensitive answers where the run no longer has it), then the
 * bank login, which saves the answers. Somebody with an account goes from
 * the first screen to the bank, through the terms where this phone has not
 * recorded them; the lock's and a break's notices, a refusal and a code
 * coming back open on the bank's screen.
 *
 * The bank login's two halves on the phone (#36, rules/mobile.md Auth): the
 * button opens the API's /auth/start in a browser that is not the app's own
 * (never a WebView: what is typed at the bank and its cookies stay out of the
 * app), on an iPhone Safari's sheet inside the app and elsewhere the phone's
 * browser (`browser.ts`, ADR-080), and the return through the deep link lands
 * here with a one-time code that becomes this device's session. The sheet is
 * closed when that link arrives; a person who closes it themselves is on this
 * screen as they left it, with nothing said.
 * Only a code for a login this device started is exchanged, and never over a
 * session that exists: a link someone else minted is refused (login CSRF),
 * and a refusal is taken for this phone's only while such a login is under way.
 * The code is bound to this phone too: the start carries the SHA-256 of a
 * verifier kept with the mark, and the exchange sends the verifier, so a code
 * another app reads off the link is refused without it (ADR-027).
 * The bank chooser gets the app's selected language through /auth/start.
 * The bank is reached only past the terms and the privacy notice (#418,
 * ADR-010 §15): accepted in this run, or recorded by this phone before for
 * somebody with an account. The acceptances and the answers go with one
 * attempt, and become the account's rows right after the exchange, before the
 * screen goes home, where the account is first read (#681, ADR-010 §22).
 *
 * A store's reviewer has no bank to go to: the lock in the top corner of the
 * first screen and of the bank's opens the reviewers' screen, whose password
 * turns the phone to the test environment, and a phone so turned says it on
 * both screens (`review/`, ADR-081).
 */
export function SignInScreen({ code, error, until, reason, caseNumber }: SignInParams) {
  const { t, locale } = useT();
  const session = useSession();
  const router = useRouter();
  const tap = useHapticTap();
  const [phase, setPhase] = useState<Phase>(() =>
    error
      ? { kind: "error", ...refusalOf({ code: error, until, reason, caseNumber }) }
      : { kind: "idle" },
  );
  // A code is exchanged once, however often the screen re-renders with it.
  const exchanged = useRef<string | null>(null);
  const { signIn } = session;
  // A notice, a refusal or a code is about the bank: the screen opens there.
  const notice = session.status === "signed-out" ? session.notice : undefined;
  const [stage, setStage] = useState<Stage>(() => (code || error || notice ? "identify" : "intro"));
  const [path, setPath] = useState<Path>(() => (code || error || notice ? "account" : "new"));
  // A notice that comes while the screen is up (the lock's way out, a break
  // begun here) is about the bank too, and is never left behind the first screen.
  useEffect(() => {
    if (!notice) return;
    setStage("identify");
    setPath("account");
  }, [notice]);
  // Known as the screen opens, so that it never waits to draw (#867). A
  // refusal that lasts removes them (below), so there is nothing to read.
  const [held, setHeld] = useState<HeldAnswers | null>(() =>
    phase.kind === "error" && LASTING_REFUSALS.has(phase.code) ? null : heldAnswersNow(),
  );
  // The consent for sensitive answers given on the terms' screen, where the run no longer had it.
  const [consentAgain, setConsentAgain] = useState(false);
  // Back from the reviewers' screen opens the screen whose lock led there.
  const [reviewFrom, setReviewFrom] = useState<"intro" | "identify">("intro");
  const toReview = (from: "intro" | "identify") => {
    setReviewFrom(from);
    setStage("review");
  };
  // The bank's return opens a screen of its own (`/auth`): answers carried
  // into a bank attempt are then the person's who went there, and go with the
  // next try (#681). A phone that opens with nothing held keeps no picture
  // either: one an app the system ended on its way from the bank left behind
  // goes here.
  const opened = useRef({ back: code !== undefined || error !== undefined, held });
  useEffect(() => {
    const { back, held: answers } = opened.current;
    if (back && answers?.attempt !== undefined) setPath("new");
    if (!back && answers === null) forgetStrayFiles();
  }, []);
  // The store can lose the answers under this screen: their thirty days run
  // out, or the bank's screen over it removes them at a refusal that lasts, or
  // as somebody starts over there and gives answers of their own. Read again
  // when the screen has the focus and when the app has it back, and nothing of
  // the old ones shows once they went; this read also removes those thirty
  // days old. It brings nothing back once this screen has none, so one that
  // finishes after a removal is no matter. A consent dropped or turned off on
  // the bank's screen goes at once.
  const heldNow = useRef(held);
  heldNow.current = held;
  // An answer just held is shown at once: a read behind it would take it for another person's (`recheck`).
  const show = (kept: HeldAnswers) => {
    heldNow.current = kept;
    setHeld(kept);
  };
  const recheck = useCallback(() => {
    if (!consentHeld()) setHeld((now) => now && { ...now, specialCategory: undefined });
    void readHeldAnswers().then((answers) => {
      const shown = heldNow.current;
      if (shown === null || (answers !== null && answers.at <= shown.at)) return;
      setHeld(answers);
      setStage((now) => (now === "questions" ? "intro" : now));
    });
  }, []);
  useFocusEffect(recheck);
  // Acceptances and the consent for sensitive answers not yet carried to the
  // bank end when the app leaves the screen (#418, #681): whoever comes back
  // gives them. The answers are kept on the phone, within their thirty days.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") recheck();
      if (next !== "background") return;
      dropUnboundAgreements();
      dropUnboundConsent();
      setConsentAgain(false);
    });
    return () => subscription.remove();
  }, [recheck]);

  // The return has arrived as a link, and on an iPhone the bank's sheet is
  // still over the screen: it has done its part, and what the person should
  // see is "Signing you in…" or the refusal.
  useEffect(() => {
    if (code !== undefined || error !== undefined) void closeBrowser();
  }, [code, error]);

  // A refusal can arrive while this screen is shown: the button opens the
  // browser from here, and the link comes back to the same screen with its
  // answer, which the first state alone would miss.
  // A refusal also ends the acceptances held for that attempt (#418), and
  // one that lasts the answers too (#681): another try only repeats it. After
  // any other, the consent may go with the next try. A link that answers no
  // login of this phone's ends nothing: the acceptances, the consent, the
  // answers and the photos stay as they were (#899).
  useEffect(() => {
    if (!error) return;
    const refusal = refusalOf({ code: error, until, reason, caseNumber });
    setPhase({ kind: "error", ...refusal });
    setStage("identify");
    if (refusal.stray) return;
    dropAgreements();
    if (LASTING_REFUSALS.has(error)) {
      void dropHeldAnswers();
      setHeld(null);
    } else {
      releaseConsent();
      setHeld(heldAnswersNow());
    }
  }, [error, until, reason, caseNumber]);

  // A sign-in can end after its screen has gone: with a swipe back once the
  // session is there, or with a sign-out. Whoever is at the phone is elsewhere
  // by then, and is not sent home from there (#898).
  const up = useRef(true);
  useEffect(() => {
    up.current = true;
    return () => {
      up.current = false;
    };
  }, []);

  const status = session.status;
  useEffect(() => {
    if (!code || status === "loading" || exchanged.current === code) return;
    exchanged.current = code;
    setPhase({ kind: "exchanging" });
    setStage("identify");
    const reclaim = reclaimConsent();
    void (async () => {
      const verifier = await takeLoginStarted();
      if (!verifier || status === "signed-in") {
        setPhase({ kind: "error", code: "unexpected_link", stray: true });
        return;
      }
      const attempt = challengeOf(verifier);
      reclaim(attempt);
      const bringsNothing = expectHeldAnswers();
      try {
        // What nobody has to answer is asked of a new account alone (#958): said
        // before anything is waited for, since onboarding can open meanwhile.
        if ((await signIn(code, verifier)) === "created") void markAfter("start");
        const owner = sessionGeneration();
        // Both taken off the phone before the first request, which can hang past
        // a sign-out: by then the next person's could be held there (#880).
        const agreements = takeAgreements(attempt);
        const answers = await takeHeldAnswers(attempt);
        if (isCurrentSession(owner)) {
          // Before the status is read: home reads it only once it has the focus,
          // which the replace below gives it, so onboarding finds these saved.
          await within(
            SAVING_WAIT_MS,
            saveHeldAnswers(answers, agreements ? recordAgreements(agreements) : undefined),
          );
        } else {
          // Signed out before the phone had said what it holds: these photos and
          // the recording are nobody's to send, each by its name, beside the
          // next person's.
          bringsNothing();
          for (const photo of answers?.photos ?? []) forgetPhoto(photo);
          if (answers?.voice) forgetRecording(answers.voice);
        }
        // "Signing you in…" stands until the next screen takes over, home or the first open step (#581).
        if (up.current) router.replace("/");
      } catch (failure: unknown) {
        bringsNothing();
        // Another link can have the screen by now, with its code or its refusal,
        // and another attempt what is held (#870): a late failure ends its own.
        setPhase((shown) =>
          shown.kind === "exchanging" && exchanged.current === code
            ? { kind: "error", code: codeOf(failure) || "generic" }
            : shown,
        );
        dropAgreements(attempt);
        releaseConsent(attempt);
        setHeld(heldAnswersNow());
      }
    })();
  }, [code, status, signIn, router]);

  // Under a link that answered no login of this phone's, nothing says whose the
  // answers held here are, nor that whoever tapped it has an account: a next
  // try from there would drop them or save them as this person's. Its ways on
  // lead to the first screen, which asks (#899).
  const stray = phase.kind === "error" && phase.stray === true;
  const back = () => {
    if (stage === "review") {
      // The screen whose lock led there, as it was left: a refusal on the bank's screen stands.
      setStage(reviewFrom);
      return;
    }
    if (stage === "identify") setStage(path === "new" && !stray ? "terms" : "intro");
    else if (stage === "terms" && path === "new") setStage("questions");
    else setStage("intro");
    // A switch turned on at the terms and left there is no consent: the next visit asks with it off.
    setConsentAgain(false);
    setPhase({ kind: "idle" });
  };
  // Android's back key steps back through the screens before the bank, and leaves the app from the
  // first; no other platform has the key, and the web warns at a listener. While a code is
  // exchanged it does nothing, as the arrow is not drawn then: a sign-in under way is not left
  // (ADR-081 §5, #870). What is recorded for somebody signed in, after the exchange, has no time
  // limit of its own, so the key works again from there.
  const keyHeld = phase.kind === "exchanging" && status !== "signed-in";
  const backRef = useRef(back);
  backRef.current = keyHeld ? () => undefined : back;
  const stepsBack = stage === "terms" || stage === "identify" || stage === "review";
  useEffect(() => {
    if (!stepsBack || Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      backRef.current();
      return true;
    });
    return () => subscription.remove();
  }, [stepsBack]);

  /** Somebody with an account: the bank, through the terms unless this phone recorded them. */
  const haveAccount = async () => {
    setPath("account");
    setStage(heldAgreements() !== null || (await agreedOnThisPhone()) ? "identify" : "terms");
  };

  // One start at a time. On an iPhone the sheet rises a moment after the
  // press, and another press in that moment would replace the verifier of the
  // attempt the sheet carries, whose code would then be refused (ADR-027 §1).
  // It holds while the sheet is up; in the phone's browser, until that has
  // the page.
  const starting = useRef(false);
  const open = async () => {
    if (starting.current) return;
    starting.current = true;
    try {
      await start();
    } finally {
      starting.current = false;
    }
  };
  const start = async () => {
    tap();
    // Never past the terms: accepted in this run, or for somebody with an
    // account recorded by this phone before; otherwise back to them.
    const recorded = path === "account" && (await agreedOnThisPhone());
    // Nor past the consent for a newcomer's sensitive answers: whoever opens
    // the bank gives it, and without it they would not be saved.
    const unconsented = path === "new" && held !== null && held.specialCategory === undefined;
    if ((heldAgreements() === null && !recorded) || unconsented) {
      setStage("terms");
      setPhase({ kind: "idle" });
      return;
    }
    // The browser covers the screen as it opens, so a refusal shown just goes (#581).
    setPhase({ kind: "idle" });
    // What the last link said is put away, so that the next one is news even
    // when it says the same: the same refusal twice is two refusals.
    router.setParams({
      code: undefined,
      error: undefined,
      until: undefined,
      reason: undefined,
      case: undefined,
    });
    try {
      // A verifier for this attempt alone: a second tap replaces the first's,
      // and a code from the first's browser tab is refused (ADR-027).
      const verifier = newVerifier();
      const now = Date.now();
      // The acceptances go with this attempt; carried into another already,
      // they are asked again. Bound before anything is waited for, as they
      // were looked at above: the app can leave the screen while the keychain
      // answers, and the bank would open with none.
      const agreed = heldAgreements() === null || bindAgreements(challengeOf(verifier), now);
      // A newcomer's answers go with this attempt too: only its exchange saves
      // them. Somebody signing in to an account takes none, nor may an older
      // attempt's pass for theirs when the bank's return opens a screen anew
      // (`opened`). A consent another attempt carried, one whose sheet was
      // closed with no answer, is no longer held, and the terms ask it again:
      // the bank is never opened for sensitive answers that would not be saved.
      await bindHeldAnswers(path === "new" ? challengeOf(verifier) : null, now);
      const bound = await readHeldAnswers(now);
      setHeld(bound);
      const consentGone = path === "new" && bound !== null && bound.specialCategory === undefined;
      if (!agreed || consentGone) {
        if (!recorded || consentGone) setStage("terms");
        return;
      }
      await markLoginStarted(verifier, now);
      // The bank's chooser in the app's language, which can differ from the
      // phone's and so from the browser's (#55); en-XA asks for English, Stadi
      // for Finnish.
      const bankLocale = realLocale(locale);
      // Cancel on the sheet: leaving it is giving the attempt up, and the
      // screen under it is as it was, with no error and the button there.
      await openBrowser(
        `${apiBaseUrl()}/auth/start?platform=${Platform.OS}&locale=${bankLocale}&code_challenge=${challengeOf(verifier)}`,
        "cancel",
      );
    } catch {
      setPhase({ kind: "error", code: "generic" });
    }
  };
  const refusalText = (failure: Failure): string | null => {
    const day = failure.until ? new Date(failure.until) : null;
    const valid = day !== null && !Number.isNaN(day.getTime());
    if (failure.code === "auth_cooldown") {
      return t("signIn.error.auth_cooldown", { date: valid ? formatDate(locale, day) : "" });
    }
    // A suspension ends at the start of a day in Finland (ADR-024 §5): that
    // day, read in Finland's zone, so a phone abroad names the same one.
    // Without a day the plain sentence, as an older API sends it.
    if (failure.code === "auth_suspended" && valid) {
      return t("signIn.error.auth_suspended_until", {
        date: formatDate(locale, day, { timeZone: "Europe/Helsinki" }),
      });
    }
    const words = REFUSALS.get(failure.code);
    return words ? t(words) : null;
  };
  const refusal = phase.kind === "error" ? refusalText(phase) : null;
  // Why a suspension or a ban, the rule it rests on and how to contest it
  // (#715, ADR-073 §1), with the case number to quote (#929): only a reason of
  // the closed list and a number of its exact shape, so a crafted link shows
  // nothing more; a moderator always decided these two.
  const sanctionReason =
    phase.kind === "error" && SANCTIONED.has(phase.code)
      ? SanctionReason.safeParse(phase.reason)
      : null;
  const quoted = CaseNumber.safeParse(phase.kind === "error" ? phase.caseNumber : undefined);
  const statement = sanctionReason?.success
    ? sanctionStatement(t, sanctionReason.data, quoted.success)
    : [];
  const caseLine =
    sanctionReason?.success && quoted.success ? caseNumberLine(t, quoted.data) : null;

  const buttonText =
    phase.kind === "error" && !LASTING_REFUSALS.has(phase.code)
      ? t("load.retry")
      : t("signIn.button");

  if (stage === "intro") {
    return (
      <Intro
        resuming={held !== null}
        onStart={() => {
          setPath("new");
          setStage(walkDone(held) && answeredAll(held) ? "terms" : "questions");
        }}
        onStartOver={() => {
          // The next person on a shared phone too: nothing of the last one's is carried on.
          void dropHeldAnswers();
          dropAgreements();
          setHeld(null);
          setPath("new");
          setStage("questions");
        }}
        onHaveAccount={() => void haveAccount()}
        onReview={() => toReview("intro")}
      />
    );
  }
  if (stage === "review") return <ReviewersWayIn onBack={back} />;
  if (stage === "questions") {
    return (
      <Walk
        held={held}
        onHeld={show}
        onDone={() => setStage("terms")}
        onBack={() => setStage("intro")}
      />
    );
  }

  const backWay = {
    label: t("signIn.stage.back"),
    onPress: () => back(),
  };

  if (stage === "terms") {
    // A newcomer's answers are sensitive (whom one seeks, at the least), and
    // the consent for them is kept in memory alone: a walk that left the app
    // in between, for the photos on Android at the least, has it no longer,
    // and it is asked here, with the terms (#863, ADR-010 §23).
    const unconsented = path === "new" && held !== null && held.specialCategory === undefined;
    return (
      <StepFrame
        back={backWay}
        title={t("signIn.agree.title")}
        explain={path === "new" ? t("signIn.agree.save") : undefined}
        note={<AcceptLine />}
        foot={
          <StepFoot
            onward={{
              label: t("signIn.agree.button"),
              disabled: unconsented && !consentAgain,
              onPress: () => {
                tap();
                holdAgreements({ locale: consentLocale(locale) });
                if (unconsented) {
                  void holdAnswers({
                    specialCategory: {
                      version: bundledVersion("special_category"),
                      locale: consentLocale(locale),
                    },
                  }).then((kept) => {
                    // Null once the answers were started over from meanwhile: nothing is held to show.
                    if (kept !== null) show(kept);
                  });
                  setConsentAgain(false);
                }
                setStage("identify");
              },
            }}
          />
        }
      >
        <TermsOfUse />
        {unconsented && (
          <>
            <Text variant="muted">{t("onboarding.sensitive.again")}</Text>
            <SensitiveConsent checked={consentAgain} disabled={false} onChange={setConsentAgain} />
          </>
        )}
      </StepFrame>
    );
  }

  // Nothing leads away from a sign-in under way: no way back, no reviewers'
  // lock, no test environment's card.
  if (phase.kind === "exchanging") return <Opening>{t("signIn.exchanging")}</Opening>;

  return (
    <StepFrame
      back={backWay}
      // The reviewers' lock in the top corner, where the first screen has it (ADR-081).
      corner={<ReviewLock onOpen={() => toReview("identify")} />}
      title={t("signIn.identify.title")}
      foot={
        // The bank sends the browser back to the app's scheme, which a web
        // page does not have (AuthPlatform): no button that cannot work.
        Platform.OS === "web" ? (
          <Text className="text-center">{t("signIn.unavailable")}</Text>
        ) : (
          // Never past the terms: a refusal shown on a phone that has not
          // accepted them goes back to them first (`open`).
          <StepFoot
            onward={{
              label: buttonText,
              onPress: () => {
                if (stray && held !== null) back();
                else void open();
              },
            }}
          />
        )
      }
    >
      <ReviewNotice />
      {(["signIn.identify.why", "signIn.identify.notPayment", "signIn.identify.kept"] as const).map(
        (line) => (
          <Text key={line} variant="muted" className="text-option">
            {t(line)}
          </Text>
        ),
      )}

      {/* Right after the lock signed this phone out (#418): why, and that the lock is off now. */}
      {session.status === "signed-out" && session.notice === "lock" && (
        <Card>
          <View accessibilityLabel={t("signIn.lock.title")}>
            <CardHeader>
              <CardTitle>{t("signIn.lock.title")}</CardTitle>
              <CardDescription>{t("signIn.lock.body")}</CardDescription>
            </CardHeader>
          </View>
        </Card>
      )}

      {/* Right after a break began on this device (#170): why the sign-in is back. */}
      {session.status === "signed-out" && session.notice === "paused" && (
        <Card>
          <View accessibilityLabel={t("signIn.paused.title")}>
            <CardHeader>
              <CardTitle>{t("signIn.paused.title")}</CardTitle>
            </CardHeader>
          </View>
        </Card>
      )}

      {phase.kind === "error" && (
        <Card>
          {/* The words carry the state; the colour only repeats it. */}
          <View accessibilityLabel={t("signIn.error.title")}>
            <CardHeader>
              <CardTitle className="text-destructive">{t("signIn.error.title")}</CardTitle>
              {refusal !== null && <CardDescription>{refusal}</CardDescription>}
              {statement.map((line) => (
                <CardDescription key={line}>{line}</CardDescription>
              ))}
              {caseLine && (
                <CardDescription
                  selectable
                  className="font-semibold"
                  accessibilityLabel={caseLine.spoken}
                >
                  {caseLine.text}
                </CardDescription>
              )}
            </CardHeader>
          </View>
        </Card>
      )}
    </StepFrame>
  );
}
