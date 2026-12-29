import { formatDateTime, type PlainMessageKey, voiceQuestion } from "@kuutti/i18n";
import { useT } from "@kuutti/i18n/react";
import {
  type ModeratorVoiceReason,
  type VoiceDecisionRequest,
  type VoiceDoubt,
  type VoiceReviewItem,
  VoiceReviewQueue,
} from "@kuutti/schema";
import { Check, X } from "lucide-react";
import { useId, useState } from "react";
import { Link } from "react-router";
import { Alert } from "../../components/ui/alert.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Card, CardContent } from "../../components/ui/card.tsx";
import { Label } from "../../components/ui/label.tsx";
import { NativeSelect } from "../../components/ui/native-select.tsx";
import { Loading } from "../../components/ui/spinner.tsx";
import { api } from "../../lib/api.ts";
import { RefreshButton } from "../../lib/refresh-button.tsx";
import { ScreenTitle } from "../../lib/screen-title.tsx";
import { useList } from "../../lib/use-list.ts";
import { short } from "../../lib/utils.ts";
import { useStatusFocus } from "../safety/index.ts";
import { Listen } from "./Listen.tsx";
import { VoiceReasonOptions } from "./VoiceReasonOptions.tsx";

// The voice answers the check was not sure of (ADR-086 §4), the photo queue's
// way (#49): what it was unsure of, the recording played on a press, and a
// decision, which waits until the recording has played. What was said is
// written nowhere, so a person listens. English only (TD-17).

const DOUBTS: Record<VoiceDoubt, PlainMessageKey> = {
  contact_details: "admin.voices.doubt.contact_details",
  word: "admin.voices.doubt.word",
  nothing_heard: "admin.voices.doubt.nothing_heard",
  language: "admin.voices.doubt.language",
  unclear: "admin.voices.doubt.unclear",
  not_checked: "admin.voices.doubt.not_checked",
};

export function VoiceQueue() {
  const { t } = useT();
  const { state, reload, settle } = useList({
    fetchPage: () => api.GET("/admin/voices/queue", { params: { query: { limit: 20 } } }),
    parse: (data) => VoiceReviewQueue.parse(data),
    what: "voice queue",
  });
  return (
    <section aria-labelledby="voices-title" className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <ScreenTitle id="voices-title">{t("admin.voices.title")}</ScreenTitle>
        <RefreshButton onClick={() => void reload()}>{t("admin.queue.refresh")}</RefreshButton>
      </header>
      {state.kind === "loading" && <Loading>{t("load.loading")}</Loading>}
      {state.kind === "error" && <Alert>{t("admin.loadFailed")}</Alert>}
      {state.kind === "ready" && (
        <>
          <p aria-live="polite" className="text-muted-foreground">
            {t("admin.queue.total", { total: state.total })}
          </p>
          <ul className="grid gap-4">
            {state.items.map((item) => (
              <QueueItem key={item.voiceId} item={item} onDecided={settle} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

type ItemState =
  | { kind: "idle" }
  // No reason until one is chosen on purpose, as for a photo (#250).
  | { kind: "rejecting"; reason: ModeratorVoiceReason | null }
  | { kind: "saving" }
  | { kind: "decided"; decision: "approved" | "rejected" }
  | { kind: "failed" };

function QueueItem({ item, onDecided }: { item: VoiceReviewItem; onDecided: () => void }) {
  const { t, locale } = useT();
  const line = useId();
  const [state, setState] = useState<ItemState>({ kind: "idle" });
  const [heard, setHeard] = useState(false);
  const status = useStatusFocus(state.kind === "decided");

  const decide = async (body: Exclude<VoiceDecisionRequest, { decision: "take_down" }>) => {
    if (state.kind === "saving") return;
    setState({ kind: "saving" });
    const answer = await api
      .POST("/admin/voices/{id}/decision", { params: { path: { id: item.voiceId } }, body })
      .catch(() => null);
    // A 403 is the shell's to say (#302).
    if (answer?.response.status === 403) return setState({ kind: "idle" });
    if (!answer?.data) return setState({ kind: "failed" });
    setState({ kind: "decided", decision: body.decision === "approve" ? "approved" : "rejected" });
    onDecided();
  };

  if (state.kind === "decided") {
    const Mark = state.decision === "approved" ? Check : X;
    return (
      <li aria-live="polite">
        <Card className="bg-muted">
          <CardContent className="flex-row items-center gap-2 font-medium">
            <Mark aria-hidden="true" className="size-4" />
            <p ref={status} tabIndex={-1}>
              {t("admin.queue.decided", { decision: state.decision })}
            </p>
          </CardContent>
        </Card>
      </li>
    );
  }

  return (
    <li>
      <Card>
        <CardContent className="gap-4">
          <div>
            <h3 id={line} className="font-semibold">
              {voiceQuestion(t, item.question)}
            </h3>
            <p className="text-sm text-muted-foreground">
              {t("admin.voices.length", { seconds: Math.floor(item.durationMs / 1000) })}
              {" · "}
              {t("admin.voices.recorded", {
                time: formatDateTime(locale, new Date(item.createdAt)),
              })}
            </p>
            <Link className="target text-sm" to={`/accounts/${item.accountId}`}>
              {t("admin.queue.account", { account: short(item.accountId) })}
            </Link>
          </div>
          <div className="space-y-1">
            <h4 className="font-semibold">{t("admin.voices.doubts")}</h4>
            <ul className="list-disc space-y-0.5 ps-5">
              {item.doubts.map((doubt) => (
                <li key={doubt}>{t(DOUBTS[doubt])}</li>
              ))}
            </ul>
          </div>
          <Listen
            question={item.question}
            describedBy={line}
            request={() =>
              api.GET("/admin/voices/{id}/url", { params: { path: { id: item.voiceId } } })
            }
            onPlaying={() => setHeard(true)}
          />
          <div className="flex flex-wrap items-end gap-3 border-t pt-4">
            {state.kind === "failed" && <Alert>{t("admin.queue.decisionFailed")}</Alert>}
            {state.kind === "rejecting" ? (
              <form
                className="flex w-full flex-wrap items-end gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (state.reason) void decide({ decision: "reject", reason: state.reason });
                }}
              >
                <Label className="grid w-full gap-2 sm:w-auto">
                  {t("admin.queue.reason.label")}
                  <NativeSelect
                    required
                    value={state.reason ?? ""}
                    onChange={(event) =>
                      setState({
                        kind: "rejecting",
                        reason: event.target.value as ModeratorVoiceReason,
                      })
                    }
                  >
                    <VoiceReasonOptions />
                  </NativeSelect>
                </Label>
                <Button type="submit" variant="destructive" disabled={!state.reason}>
                  {t("admin.voices.confirmReject")}
                </Button>
                <Button variant="outline" onClick={() => setState({ kind: "idle" })}>
                  {t("admin.queue.cancel")}
                </Button>
              </form>
            ) : (
              <>
                <Button
                  disabled={state.kind === "saving" || !heard}
                  onClick={() => void decide({ decision: "approve" })}
                >
                  <Check aria-hidden="true" />
                  {t("admin.queue.approve")}
                </Button>
                <Button
                  variant="outline"
                  disabled={state.kind === "saving"}
                  onClick={() => setState({ kind: "rejecting", reason: null })}
                >
                  <X aria-hidden="true" />
                  {t("admin.queue.reject")}
                </Button>
                {!heard && (
                  <p className="text-sm text-muted-foreground">{t("admin.voices.listenFirst")}</p>
                )}
              </>
            )}
          </div>
        </CardContent>
      </Card>
    </li>
  );
}
