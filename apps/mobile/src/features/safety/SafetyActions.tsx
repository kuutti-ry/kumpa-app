import type { PlainMessageKey } from "@kuutti/i18n";
import {
  type PhotoId,
  type PhotoVariant,
  REPORT_NOTE_MAX,
  type SanctionReason,
  type VoiceId,
} from "@kuutti/schema";
import Ellipsis from "lucide-react-native/icons/ellipsis";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, ScrollView, useWindowDimensions, View } from "react-native";
import { Choice } from "@/components/Choice";
import { ChoiceMark } from "@/components/ChoiceMark";
import { sayOnIos } from "@/components/Notice";
import { SupportLink } from "@/components/SupportLink";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { CachedPhoto } from "@/features/media";
import { codeOf } from "@/lib/api";
import { useT } from "@/lib/locale";
import { focusOnMount } from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";
import { blockConversation, blockPerson, reportConversation, reportPerson } from "./client";

/** #106's six reasons in the order a person reads them; the values are the contract's. */
const REASONS: ReadonlyArray<{ value: SanctionReason; label: PlainMessageKey }> = [
  { value: "harassment", label: "safety.report.reason.harassment" },
  { value: "misrepresentation", label: "safety.report.reason.misrepresentation" },
  { value: "under_age", label: "safety.report.reason.under_age" },
  { value: "commercial_use", label: "safety.report.reason.commercial_use" },
  { value: "scraping", label: "safety.report.reason.scraping" },
  { value: "other", label: "safety.report.reason.other" },
];

/**
 * Where the dialog stands: the choice, the block's confirmation, the report,
 * the end of a conversation's confirmation, what went through, or a card the
 * API no longer has.
 */
type Step = "choose" | "block" | "report" | "unmatch" | "blocked" | "reported" | "gone";
type Notice = "failed" | "limited" | "late" | null;

/** What went through, for the screen: a block, a report, an ended conversation, or nothing to act on any more. */
export type SafetyOutcome = "blocked" | "reported" | "unmatched" | "gone";

/** A report's reason and, if the person wrote one, the note. */
type ReportBody = { reason: SanctionReason; note?: string };

/**
 * One of a card's own photos, offered by its report step (#476): named as the
 * card names it, and drawn from the phone's cache, never signed again.
 */
export type ReportPhoto = {
  id: PhotoId;
  /** The variant the card painted it in, which the phone's cache holds. */
  variant: PhotoVariant;
  blurhash: string;
  /** What a screen reader hears, as on the card: its place, the owner's caption, then what the check saw. */
  label: string;
  /** What is seen beside the picture: its place and the owner's caption. */
  text: string;
};

/** What of the card a report is about, where the person said so: one of its photos, or its voice answer (ADR-086). */
type Pointed = { photoId: PhotoId } | { voiceId: VoiceId };

/** The steps after which the card leaves the screen. */
const FINAL: ReadonlySet<Step> = new Set(["blocked", "reported", "gone"]);

/** The picture beside a photo's choice, in points; its button is taller than the 44-point target. */
const CHOICE_PHOTO = { width: 48, height: 48, borderRadius: 8 };

/**
 * The dialog is bounded by the window, so its middle scrolls rather than
 * overflows (2x text); on Android, by the space above the keyboard while it
 * is up (the dialog primitive, #351).
 */
const WINDOW_SHARE = 0.9;

/**
 * Block or report the person of someone else's card (#84, ADR-030 §11): an
 * icon button labelled in words, then one dialog, whose first step only chooses:
 * the step each choice opens says what it does before anything goes (#581). A
 * block is confirmed in words that say it is final, holds through either
 * person's deletion and is not told; a report asks for one of #106's reasons and,
 * if the person likes, a few lines, and says it blocks too, as finally, and that
 * they are not told who reported them. It may name one of the
 * card's own photos (#476, ADR-030 §13): "Is your report about a specific photo?", "No specific
 * photo" chosen first, each photo heard as the card names it and drawn from
 * the phone's cache, so nothing new is signed or counted (ADR-008); a card with
 * a voice answer asks about both in one question, and offers it by name
 * (ADR-086); a card with neither asks nothing. Each is a button, never a swipe. Once one
 * went through, closing the dialog hands the card to `onGone`, and the
 * screen takes it away; a card the API no longer has is
 * said so and handed back too. The day's cap on reports is said in words,
 * with a Block under it, so nobody is left facing the card. Nothing chosen
 * or typed is lost to a failure or to a stray dismissal: only Cancel and a
 * report that went through forget it. A failure that lands after the dialog
 * was closed opens it again where it was. Live regions speak each outcome on
 * Android; iOS has none, so the outcome is announced there, and the focus
 * moves to each step's title. What went through ends on the way to the support
 * page (#510), above Done.
 */
export function SafetyActions({
  accountId,
  photos,
  voiceId,
  open,
  onOpenChange,
  onGone,
}: {
  /** The card's person; sent to the API, never shown. */
  accountId: string;
  /** The card's own photos, in its order, which the report may name one of. */
  photos: readonly ReportPhoto[];
  /** The card's voice answer, where it has one: the report may be about it. */
  voiceId?: VoiceId;
  /** Held by the card, whose accessibility action opens the dialog too. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A block or a report went through, or the card is gone: the screen takes it away. */
  onGone: (accountId: string) => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  return (
    <>
      {/* Top right of the card's header, as far from like and pass as the card allows (D19). */}
      <Button
        variant="ghost"
        size="icon"
        accessibilityLabel={t("safety.actions.title")}
        onPress={() => {
          tap();
          onOpenChange(true);
        }}
      >
        <Icon as={Ellipsis} />
      </Button>
      <SafetyDialog
        open={open}
        onOpenChange={onOpenChange}
        offers={{ report: true, block: true, unmatch: false }}
        words={{
          title: "safety.actions.title",
          blockBody: "safety.block.body",
          reportSays: ["safety.report.alsoBlocks"],
        }}
        photos={photos}
        voiceId={voiceId}
        requests={{
          block: () => blockPerson(accountId),
          // Nothing specific leaves the key out: the contract is strict and takes no null.
          report: (body, pointed) => reportPerson({ accountId, ...body, ...pointed }),
        }}
        settle="dialog"
        onOutcome={() => onGone(accountId)}
      />
    </>
  );
}

/**
 * Report, block or end a conversation (#351, ADR-030 §12): "More" in the
 * conversation's header, labelled and at least 44 points, opens the card's
 * dialog with the conversation's three choices, each behind its confirmation
 * in words: a report (the card's reasons and note, which also says that the
 * moderators get a copy of the conversation and that it blocks), a block
 * (which ends the conversation for both), and End conversation (an unmatch,
 * which blocks nobody, and which either can still report for a while). The
 * report says that it ends the conversation only while it has not ended. In
 * an ended conversation the report alone is offered, while `reportable` says
 * the window holds; with nothing to offer there is no button, and no dialog
 * unless one is open: a dialog open when its offers went (the report's block
 * takes the conversation away before its answer lands, #351) keeps its words
 * and its outcome. Once one went through, the dialog closes and `onDone`
 * takes the person back to the list, which says what happened; a
 * conversation the API no longer has is handed back as `gone`. A report
 * refused because the window closed meanwhile is said in words, and
 * `onStale` has the screen read the conversation again, so More stops
 * offering it.
 */
export function ConversationActions({
  conversationId,
  ended,
  reportable,
  button,
  unmatch,
  open,
  onOpenChange,
  onDone,
  onStale,
}: {
  conversationId: string;
  /** The conversation is closed: only a report may be offered. */
  ended: boolean;
  /** The API takes a report from it now (the window after a close). */
  reportable: boolean;
  /** Whether More is in the header: not while the screen says the conversation is gone. */
  button: boolean;
  /** Ends the conversation for both, the chat slice's route. */
  unmatch: () => Promise<void>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: (outcome: SafetyOutcome) => void;
  /** A refusal that says what the screen shows is out of date: it reads the conversation again. */
  onStale: () => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  const offers = { report: reportable, block: !ended, unmatch: !ended };
  const offered = offers.report || offers.block || offers.unmatch;
  if (!offered && !open) return null;
  return (
    <>
      {button && offered && (
        <Button
          variant="ghost"
          size="icon"
          accessibilityLabel={t("chat.actions.open")}
          onPress={() => {
            tap();
            onOpenChange(true);
          }}
        >
          <Icon as={Ellipsis} />
        </Button>
      )}
      <SafetyDialog
        open={open}
        onOpenChange={onOpenChange}
        offers={offers}
        words={{
          title: "chat.actions.title",
          blockBody: "chat.block.body",
          reportSays: conversationReportSays(ended),
        }}
        requests={{
          block: () => blockConversation(conversationId),
          report: (body) => reportConversation(conversationId, body),
          unmatch,
        }}
        settle="screen"
        onOutcome={onDone}
        onStale={onStale}
      />
    </>
  );
}

/** A conversation's report step says that the moderators get a copy, then what its block does there. */
function conversationReportSays(ended: boolean): PlainMessageKey[] {
  // The report ends the conversation too, unless it has ended already.
  return ["chat.report.copy", ended ? "safety.report.alsoBlocks" : "chat.report.alsoEnds"];
}

/**
 * Report this photo (#476, ADR-030 §13): under a photo the other person sent,
 * shown full size, while the conversation takes a report. A labelled button,
 * at least 44 points, opens the conversation's report step at once, the photo
 * set: its first line says that the report points the moderators to this
 * photo, then the copy and the block, as from More, and the report names the
 * photo's place in the conversation (`seq`). Behind the day's cap a Block is
 * offered in its place while the conversation has not ended. As with More, a
 * dialog open when the button went (`reportable` turned false: a refusal for
 * the window, or the photo no longer shown) keeps its words and its outcome,
 * and the button stays away once it closes. The outcome is handed to the
 * screen at once (`onDone`); a refusal for the window to `onStale`.
 */
export function ConversationPhotoReport({
  conversationId,
  seq,
  ended,
  reportable,
  onDone,
  onStale,
}: {
  conversationId: string;
  /** The photo's place in the conversation, which the report names. */
  seq: number;
  /** The conversation is closed: the report blocks, and has nothing to end. */
  ended: boolean;
  /** Whether the button is offered: the conversation takes a report, and the photo is shown. */
  reportable: boolean;
  onDone: (outcome: SafetyOutcome) => void;
  /** A report refused because the window closed meanwhile: the screen offers it no more. */
  onStale: () => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  const [open, setOpen] = useState(false);
  // The dialog stays mounted when the button goes, closed or not: a report
  // sent before it went still says its failure, by opening the dialog again.
  return (
    <>
      {reportable && (
        <Button
          variant="outline"
          onPress={() => {
            tap();
            setOpen(true);
          }}
        >
          {t("chat.photo.report")}
        </Button>
      )}
      <SafetyDialog
        open={open}
        onOpenChange={setOpen}
        start="report"
        offers={{ report: true, block: !ended, unmatch: false }}
        words={{
          title: "chat.actions.title",
          blockBody: "chat.block.body",
          reportSays: ["chat.report.photo", ...conversationReportSays(ended)],
        }}
        requests={{
          block: () => blockConversation(conversationId),
          report: (body) => reportConversation(conversationId, { ...body, seq }),
        }}
        settle="screen"
        onOutcome={onDone}
        onStale={onStale}
      />
    </>
  );
}

/**
 * The one dialog of every door. `settle` says where an outcome is said: in
 * the dialog, whose Done hands it on (a card, which stays on the screen
 * until then), or by the screen it is handed to at once (a conversation,
 * which the person leaves for the list). `start` is where it opens and where
 * Cancel leaves it: the choice, or the report itself (a photo's door).
 */
function SafetyDialog({
  open,
  onOpenChange,
  start = "choose",
  offers,
  words: texts,
  photos = [],
  voiceId,
  requests,
  settle,
  onOutcome,
  onStale,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  start?: "choose" | "report";
  offers: { report: boolean; block: boolean; unmatch: boolean };
  /** The report step's lines say what it does, above the reasons. */
  words: {
    title: PlainMessageKey;
    blockBody: PlainMessageKey;
    reportSays: readonly PlainMessageKey[];
  };
  /** A card's own photos, which its report may name one of (#476); none, nothing asked. */
  photos?: readonly ReportPhoto[];
  /** A card's own voice answer, the same way. */
  voiceId?: VoiceId;
  requests: {
    block: () => Promise<void>;
    /** What the person pointed at, or nothing: only a card's report names a part of it. */
    report: (body: ReportBody, pointed: Pointed | null) => Promise<void>;
    unmatch?: () => Promise<void>;
  };
  settle: "dialog" | "screen";
  onOutcome: (outcome: SafetyOutcome) => void;
  /** A conversation's: a card meets no refusal that says it is out of date. */
  onStale?: () => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  const { height } = useWindowDimensions();
  const [step, setStep] = useState<Step>(start);
  const [reason, setReason] = useState<SanctionReason | null>(null);
  // None is No specific photo, or Nothing specific, chosen as the step opens.
  const [pointed, setPointed] = useState<Pointed | null>(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  // Whether the dialog is open when an answer lands: a block that went
  // through after it was closed takes the card at once, and anything else
  // opens it again to say so.
  const shown = useRef(open);
  useEffect(() => {
    shown.current = open;
  }, [open]);

  const go = (next: Step) => {
    tap();
    setNotice(null);
    setStep(next);
  };

  const forget = () => {
    setStep(start);
    setReason(null);
    setPointed(null);
    setNote("");
    setNotice(null);
  };

  /** Cancel: closes and forgets what was chosen and typed. */
  const cancel = () => {
    onOpenChange(false);
    forget();
  };

  /** The corner, the scrim, the back gesture: closes and keeps the draft, or hands the card back after an outcome. */
  const dismiss = () => {
    onOpenChange(false);
    if (FINAL.has(step)) {
      const outcome = step as Exclude<SafetyOutcome, "unmatched">;
      forget();
      onOutcome(outcome);
    }
  };

  /** Handed to the screen at once: the dialog closes, and the screen says what happened. */
  const handOver = (outcome: SafetyOutcome) => {
    onOpenChange(false);
    forget();
    onOutcome(outcome);
  };

  const send = async (
    outcome: "blocked" | "reported" | "unmatched",
    request: () => Promise<void>,
    failed: PlainMessageKey,
  ) => {
    tap();
    setNotice(null);
    setSending(true);
    sayOnIos(t("safety.sending"));
    try {
      await request();
      if (settle === "screen" || outcome === "unmatched") {
        handOver(outcome);
        return;
      }
      const words = t(outcome === "blocked" ? "safety.block.done" : "safety.report.done");
      if (shown.current) {
        setStep(outcome);
        sayOnIos(words);
      } else {
        // Closed meanwhile: the card goes, and no live region is there to say
        // why, so the words are announced on both platforms.
        AccessibilityInfo.announceForAccessibility(words);
        forget();
        onOutcome(outcome);
      }
    } catch (error) {
      const code = codeOf(error);
      if (code === "not_found") {
        // The card's person, the photos it showed, or the conversation are
        // gone meanwhile: trying again cannot help.
        if (settle === "screen") {
          handOver("gone");
          return;
        }
        setStep("gone");
        sayOnIos(t("safety.gone"));
      } else if (code === "report_budget_exceeded") {
        setNotice("limited");
        sayOnIos(t(limitedWords));
      } else if (code === "report_window_closed") {
        setNotice("late");
        sayOnIos(t("errors.report_window_closed"));
        // What the screen holds says it can be reported: read it again.
        onStale?.();
      } else {
        setNotice("failed");
        sayOnIos(t(failed));
      }
      if (!shown.current) onOpenChange(true);
    } finally {
      setSending(false);
    }
  };

  const block = () => send("blocked", requests.block, "safety.block.failed");
  const report = (chosen: SanctionReason) => {
    // A blank note is left out; the contract refuses an empty one.
    const words = note.trim();
    return send(
      "reported",
      () => requests.report({ reason: chosen, ...(words ? { note: words } : {}) }, pointed),
      "load.failed.press",
    );
  };
  const { unmatch: unmatchRequest } = requests;
  const unmatch = () => unmatchRequest && send("unmatched", unmatchRequest, "load.failed.press");

  // The day's cap with a Block in its place where one is offered; in an
  // ended conversation, which offers none, that the cap lifts at midnight,
  // promising nothing of this conversation, whose window may close first (#351).
  const limitedWords: PlainMessageKey = offers.block
    ? "errors.report_budget_exceeded"
    : "errors.enough_today";
  const working = sending && <Text accessibilityLiveRegion="polite">{t("safety.sending")}</Text>;
  const noteLabel = t("safety.report.noteLabel", { max: REPORT_NOTE_MAX });
  const partQuestion = t(voiceId ? "safety.report.part.question" : "safety.report.photo.question");

  return (
    /* Nothing but its own controls opens it, so a change is always a close. */
    <Dialog open={open} onOpenChange={dismiss}>
      <DialogContent
        closeLabel={t("safety.actions.close")}
        style={{ maxHeight: height * WINDOW_SHARE }}
      >
        {step === "choose" && (
          <>
            <DialogHeader>
              <DialogTitle ref={focusOnMount}>{t(texts.title)}</DialogTitle>
            </DialogHeader>
            <ScrollView
              // The list cuts what stands past its edge, and a button's shadow does.
              className="-mr-[3px]"
              style={{ flexShrink: 1 }}
              contentContainerClassName="gap-4 pb-[4px] pr-[3px]"
              alwaysBounceVertical={false}
            >
              {offers.block && (
                <Button variant="outline" onPress={() => go("block")}>
                  {t("safety.actions.block")}
                </Button>
              )}
              {offers.report && (
                <Button variant="outline" onPress={() => go("report")}>
                  {t("safety.actions.report")}
                </Button>
              )}
              {offers.unmatch && (
                <Button variant="outline" onPress={() => go("unmatch")}>
                  {t("chat.actions.unmatch")}
                </Button>
              )}
            </ScrollView>
            <DialogFooter>
              <Button variant="ghost" onPress={cancel}>
                {t("safety.actions.cancel")}
              </Button>
            </DialogFooter>
          </>
        )}

        {step === "block" && (
          <>
            <DialogHeader>
              <DialogTitle ref={focusOnMount}>{t("safety.block.title")}</DialogTitle>
            </DialogHeader>
            <ScrollView
              style={{ flexShrink: 1 }}
              contentContainerClassName="gap-4"
              alwaysBounceVertical={false}
            >
              <DialogDescription>{t(texts.blockBody)}</DialogDescription>
              {notice && (
                <Text accessibilityLiveRegion="assertive">{t("safety.block.failed")}</Text>
              )}
              {working}
            </ScrollView>
            <DialogFooter>
              <Button variant="outline" disabled={sending} onPress={cancel}>
                {t("safety.actions.cancel")}
              </Button>
              {/* The word carries the meaning; the colour only repeats it. */}
              <Button variant="destructive" disabled={sending} onPress={() => void block()}>
                {t("safety.actions.block")}
              </Button>
            </DialogFooter>
          </>
        )}

        {step === "unmatch" && (
          <>
            <DialogHeader>
              <DialogTitle ref={focusOnMount}>{t("chat.unmatch.title")}</DialogTitle>
            </DialogHeader>
            <ScrollView
              style={{ flexShrink: 1 }}
              contentContainerClassName="gap-4"
              alwaysBounceVertical={false}
            >
              <DialogDescription>{t("chat.unmatch.body")}</DialogDescription>
              {notice && <Text accessibilityLiveRegion="assertive">{t("load.failed.press")}</Text>}
              {working}
            </ScrollView>
            <DialogFooter>
              <Button variant="outline" disabled={sending} onPress={cancel}>
                {t("safety.actions.cancel")}
              </Button>
              <Button disabled={sending} onPress={() => void unmatch()}>
                {t("chat.actions.unmatch")}
              </Button>
            </DialogFooter>
          </>
        )}

        {step === "report" && (
          <>
            <DialogHeader>
              <DialogTitle ref={focusOnMount}>{t("safety.actions.report")}</DialogTitle>
            </DialogHeader>
            {/* What it does, six reasons and a text field outgrow a phone's screen at a large
                text size, and the keyboard takes the lower half: they scroll, a drag puts the
                keyboard away, and the field scrolls into view above it, its label with it. On
                iOS the scroll view insets itself; on Android the dialog shrinks into the space
                above the keyboard (the dialog primitive, #351), and the scroll view with it. */}
            <ScrollView
              style={{ flexShrink: 1 }}
              contentContainerClassName="gap-3"
              alwaysBounceVertical={false}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              automaticallyAdjustKeyboardInsets
            >
              {texts.reportSays.map((key) => (
                <DialogDescription key={key}>{t(key)}</DialogDescription>
              ))}
              {/* role, not accessibilityRole: the primitive sets role from its variant, and question has none. */}
              <Text variant="question" role="heading" aria-level="3">
                {t("safety.report.reasonLabel")}
              </Text>
              <View
                accessibilityRole="radiogroup"
                accessibilityLabel={t("safety.report.reasonLabel")}
                className="gap-2"
              >
                {REASONS.map(({ value, label }) => (
                  <Choice
                    key={value}
                    row
                    label={t(label)}
                    chosen={reason === value}
                    disabled={sending}
                    onPress={() => {
                      tap();
                      setReason(value);
                    }}
                  />
                ))}
              </View>
              {/* A card's photos (#476), No specific photo first and chosen: the report is about
                  the person unless they say otherwise. Each picture comes from the phone's
                  cache and is silent; its button says which photo it is, as the card does. */}
              {(photos.length > 0 || voiceId) && (
                <>
                  <Text variant="question" role="heading" aria-level="3">
                    {partQuestion}
                  </Text>
                  <View
                    accessibilityRole="radiogroup"
                    accessibilityLabel={partQuestion}
                    className="gap-2"
                  >
                    <Choice
                      row
                      label={t(voiceId ? "safety.report.part.none" : "safety.report.photo.none")}
                      chosen={pointed === null}
                      disabled={sending}
                      onPress={() => {
                        tap();
                        setPointed(null);
                      }}
                    />
                    {photos.map((option) => {
                      const chosen =
                        pointed !== null && "photoId" in pointed && pointed.photoId === option.id;
                      return (
                        <Button
                          key={option.id}
                          variant={chosen ? "chosen" : "option"}
                          size="row"
                          accessibilityRole="radio"
                          accessibilityState={{ checked: chosen }}
                          // react-native-web reads the ARIA prop, not accessibilityState.
                          aria-checked={chosen}
                          disabled={sending}
                          accessibilityLabel={
                            chosen ? t("settings.selected", { option: option.label }) : option.label
                          }
                          onPress={() => {
                            tap();
                            setPointed({ photoId: option.id });
                          }}
                        >
                          <ChoiceMark several={false} chosen={chosen} />
                          <CachedPhoto
                            id={option.id}
                            variant={option.variant}
                            blurhash={option.blurhash}
                            style={CHOICE_PHOTO}
                          />
                          <Text className="flex-1 font-bold text-control">{option.text}</Text>
                        </Button>
                      );
                    })}
                    {voiceId && (
                      <Choice
                        row
                        label={t("safety.report.part.voice")}
                        chosen={pointed !== null && "voiceId" in pointed}
                        disabled={sending}
                        onPress={() => {
                          tap();
                          setPointed({ voiceId });
                        }}
                      />
                    )}
                  </View>
                </>
              )}
              <Text variant="muted">{noteLabel}</Text>
              <Input
                accessibilityLabel={noteLabel}
                value={note}
                multiline
                textAlignVertical="top"
                maxLength={REPORT_NOTE_MAX}
                // A multiline field's return key would only add a line; here it puts the keyboard away.
                submitBehavior="blurAndSubmit"
                returnKeyType="done"
                editable={!sending}
                className="min-h-24"
                onChangeText={setNote}
              />
            </ScrollView>
            {notice === "limited" && (
              <View className="gap-2" accessibilityLiveRegion="assertive">
                <Text>{t(limitedWords)}</Text>
                {offers.block && (
                  <Button variant="outline" onPress={() => go("block")}>
                    {t("safety.actions.block")}
                  </Button>
                )}
              </View>
            )}
            {notice === "late" && (
              <Text accessibilityLiveRegion="assertive">{t("errors.report_window_closed")}</Text>
            )}
            {notice === "failed" && (
              <Text accessibilityLiveRegion="assertive">{t("load.failed.press")}</Text>
            )}
            {working}
            <DialogFooter>
              <Button variant="outline" disabled={sending} onPress={cancel}>
                {t("safety.actions.cancel")}
              </Button>
              <Button
                disabled={reason === null || sending || notice === "late"}
                onPress={() => reason && void report(reason)}
              >
                {t("safety.report.send")}
              </Button>
            </DialogFooter>
          </>
        )}

        {FINAL.has(step) && (
          <>
            <DialogHeader accessibilityLiveRegion="polite">
              <DialogTitle ref={focusOnMount}>
                {step === "blocked"
                  ? t("safety.block.done")
                  : step === "reported"
                    ? t("safety.report.done")
                    : t("safety.gone")}
              </DialogTitle>
            </DialogHeader>
            {/* Not for a card that was gone already: nothing went through. */}
            {step !== "gone" && <SupportLink onLeave={dismiss} />}
            <DialogFooter>
              <Button onPress={dismiss}>{t("safety.done")}</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
