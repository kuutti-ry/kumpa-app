import type { PlainMessageKey } from "@kuutti/i18n";
import { useT } from "@kuutti/i18n/react";
import {
  type ModeratorRejectionReason,
  type ModeratorVoiceReason,
  PHOTOS_FOR_COMPLETENESS,
  PhotoDecisionResponse,
  VoiceDecisionResponse,
} from "@kuutti/schema";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import type { z } from "zod";
import { Alert } from "../../components/ui/alert.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Label } from "../../components/ui/label.tsx";
import { NativeSelect } from "../../components/ui/native-select.tsx";
import { api } from "../../lib/api.ts";
import { Dialog } from "../../lib/dialog.tsx";
import { RejectionReasonOptions, VoiceReasonOptions } from "../media/index.ts";
import { type Answer, type Refusals, useSend } from "./use-send.ts";

// Taking down one approved photo (#477, ADR-006 §2): a person's rejection of
// a photo others already see, the decision route's take_down. It is not a
// sanction, and nothing is deleted. Its confirm step says the effect in words
// and asks for a reason chosen on purpose, nothing preset (#250): the one the
// owner is told. Beside each approved photo on a person's page, and beside the
// photo a card's report points at (#476), where the page updates from the
// answer. A voice answer others hear is taken down the same way (ADR-086 §4).
// English only (TD-17); keyboard first.

/** What a take-down is of: its words, its request and its reasons. */
type Kind<R extends string, A> = {
  title: PlainMessageKey;
  effect: PlainMessageKey;
  refusals: Refusals;
  answer: z.ZodType<A>;
  /** A function: this slice and the media slice load each other, so the options are read when drawn. */
  reasons: () => ReactNode;
  send: (id: string, reason: R) => Promise<Answer>;
};

const PHOTO: Kind<ModeratorRejectionReason, PhotoDecisionResponse> = {
  title: "admin.takeDown.title",
  effect: "admin.takeDown.effect",
  refusals: {
    codes: {
      photo_not_approved: "admin.takeDown.error.photo_not_approved",
      not_found: "admin.takeDown.error.not_found",
    },
    failed: "admin.takeDown.error.failed",
  },
  answer: PhotoDecisionResponse,
  reasons: () => <RejectionReasonOptions />,
  send: (id, reason) =>
    api.POST("/admin/photos/{id}/decision", {
      params: { path: { id } },
      body: { decision: "take_down", reason },
    }),
};

const VOICE: Kind<ModeratorVoiceReason, VoiceDecisionResponse> = {
  title: "admin.takeDown.voice.title",
  effect: "admin.takeDown.voice.effect",
  refusals: {
    codes: {
      voice_not_approved: "admin.takeDown.voice.error.voice_not_approved",
      not_found: "admin.takeDown.voice.error.not_found",
    },
    failed: "admin.takeDown.error.failed",
  },
  answer: VoiceDecisionResponse,
  reasons: () => <VoiceReasonOptions />,
  send: (id, reason) =>
    api.POST("/admin/voices/{id}/decision", {
      params: { path: { id } },
      body: { decision: "take_down", reason },
    }),
};

type Shared<A> = {
  /** The photo's own line, so that with several photos the buttons tell apart. */
  describedBy: string;
  /** The step opens: the line that said the last change is cleared, so the next one is heard. */
  onOpen: () => void;
  /** Taken down: the photo, or the voice answer, as the take-down left it. */
  onDone: (answer: A) => Promise<void>;
};

/** The button beside an approved photo, and its confirm step. */
export function TakeDown({
  photoId,
  ...rest
}: Shared<PhotoDecisionResponse> & {
  photoId: string;
  /** Fewer approved photos than a complete profile needs would be left: the step says what follows. */
  leavesTooFew: boolean;
}) {
  return <TakeDownOf kind={PHOTO} id={photoId} {...rest} />;
}

/** The button beside an approved voice answer, and its confirm step. */
export function TakeDownVoice({
  voiceId,
  ...rest
}: Shared<VoiceDecisionResponse> & { voiceId: string }) {
  return <TakeDownOf kind={VOICE} id={voiceId} leavesTooFew={false} {...rest} />;
}

function TakeDownOf<R extends string, A>({
  kind,
  id,
  describedBy,
  leavesTooFew,
  onOpen,
  onDone,
}: Shared<A> & { kind: Kind<R, A>; id: string; leavesTooFew: boolean }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  if (done) return null;
  return (
    <>
      <Button
        variant="outline"
        className="self-start"
        aria-describedby={describedBy}
        onClick={() => {
          onOpen();
          setOpen(true);
        }}
      >
        {t("admin.takeDown.action")}
      </Button>
      {open && (
        <TakeDownStep
          kind={kind}
          id={id}
          leavesTooFew={leavesTooFew}
          onCancel={() => setOpen(false)}
          onDone={async (answer) => {
            setOpen(false);
            setDone(true);
            await onDone(answer);
          }}
        />
      )}
    </>
  );
}

function TakeDownStep<R extends string, A>({
  kind,
  id,
  leavesTooFew,
  onCancel,
  onDone,
}: {
  kind: Kind<R, A>;
  id: string;
  leavesTooFew: boolean;
  onCancel: () => void;
  onDone: (answer: A) => Promise<void>;
}) {
  const { t } = useT();
  const ids = useId();
  const [reason, setReason] = useState<R | "">("");
  // A 403 is the shell's to say (#302): the step closes with no words of its own.
  const { sending, refused, send, cancel } = useSend({
    answer: kind.answer,
    refusals: kind.refusals,
    onShell: onCancel,
    onCancel,
    onDone,
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (reason === "") return;
    void send(() => kind.send(id, reason));
  };

  return (
    <Dialog title={t(kind.title)} onClose={cancel}>
      <form className="grid gap-4" onSubmit={submit}>
        <p>{t(kind.effect)}</p>
        {leavesTooFew && (
          <p className="font-medium">
            {t("admin.takeDown.tooFew", { photos: PHOTOS_FOR_COMPLETENESS })}
          </p>
        )}
        {refused && <Alert>{t(refused)}</Alert>}
        <div className="grid gap-2">
          <Label htmlFor={`${ids}-reason`}>{t("admin.queue.reason.label")}</Label>
          <NativeSelect
            id={`${ids}-reason`}
            required
            value={reason}
            onChange={(event) => setReason(event.target.value as R)}
          >
            {kind.reasons()}
          </NativeSelect>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button
            type="submit"
            variant="destructive"
            disabled={reason === ""}
            aria-busy={sending || undefined}
          >
            {t("admin.takeDown.confirm")}
          </Button>
          <Button variant="outline" aria-disabled={sending || undefined} onClick={cancel}>
            {t("admin.queue.cancel")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
