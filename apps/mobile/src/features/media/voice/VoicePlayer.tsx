import { View } from "react-native";
import { Notice } from "@/components/Notice";
import { useT } from "@/lib/locale";
import { fetchVoiceUrl } from "./client";
import { SoundRow } from "./SoundRow";
import { usePlayer } from "./usePlayer";

/**
 * A voice answer that is up, one's own or on somebody's card (ADR-086): the
 * link is asked for on the press and never before, so that nobody is said to
 * have been listened to who was not. `question` is in the reader's words. One
 * of another person or another recording is given a key of its own.
 */
export function VoicePlayer({
  id,
  durationMs,
  question,
}: {
  id: string;
  durationMs: number;
  question: string;
}) {
  const { t } = useT();
  const player = usePlayer(async () => {
    const { url, expiresAt } = await fetchVoiceUrl(id);
    return { uri: url, expiresAt };
  });
  const total = Math.floor(durationMs / 1000);
  return (
    <View className="gap-[8px]">
      <SoundRow
        sign={player.playing ? "pause" : "play"}
        label={player.playing ? t("voice.pause") : t("voice.play", { question })}
        at={Math.min(total, Math.floor(player.at))}
        total={total}
        onPress={() => void player.toggle()}
      />
      {player.failed && <Notice refused words={t("voice.error.play")} />}
    </View>
  );
}
