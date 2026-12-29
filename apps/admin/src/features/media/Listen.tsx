import { voiceQuestion } from "@kuutti/i18n";
import { useT } from "@kuutti/i18n/react";
import type { VoiceQuestionKey } from "@kuutti/schema";
import { Volume2 } from "lucide-react";
import { Alert } from "../../components/ui/alert.tsx";
import { Button } from "../../components/ui/button.tsx";
import { useVoiceOnRequest } from "../safety/index.ts";

/**
 * A voice answer, fetched and played only when a moderator asks (ADR-086 §4):
 * in its queue, on a person's page and beside the report about it. The player
 * is the browser's own, so its controls answer to the keyboard and to a
 * screen reader as every other player does.
 */
export function Listen({
  question,
  describedBy,
  request,
  onPlaying,
}: {
  question: VoiceQuestionKey;
  /** The line that says which recording it is. */
  describedBy: string;
  request: Parameters<typeof useVoiceOnRequest>[0];
  onPlaying?: () => void;
}) {
  const { t } = useT();
  const { url, failed, pending, show, player, broken } = useVoiceOnRequest(request);
  if (url) {
    return (
      // biome-ignore lint/a11y/useMediaCaption: nobody's words are written out (ADR-086 §3), so there are no captions to give.
      <audio
        ref={player}
        // Every browser lets the player take the focus; said, so that it is in the page's order too.
        tabIndex={0}
        controls
        // A person's voice is listened to here and saved nowhere.
        controlsList="nodownload"
        autoPlay
        src={url}
        aria-label={t("admin.voices.player", { question: voiceQuestion(t, question) })}
        onPlaying={onPlaying}
        onError={broken}
        className="w-full max-w-md"
      />
    );
  }
  return (
    <>
      {failed && <Alert>{t("admin.voices.listenFailed")}</Alert>}
      <Button
        variant="outline"
        className="self-start"
        aria-describedby={describedBy}
        aria-busy={pending || undefined}
        onClick={() => void show()}
      >
        <Volume2 aria-hidden="true" />
        {t("admin.voices.listen")}
      </Button>
    </>
  );
}
