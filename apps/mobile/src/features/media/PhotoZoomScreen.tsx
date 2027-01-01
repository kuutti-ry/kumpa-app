import type { PhotoCaption, PhotoDescription } from "@kuutti/schema";
import { useState } from "react";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ScreenHeader } from "@/components/ScreenHeader";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { usePhotoDescriptionText } from "@/lib/photo-descriptions";
import { captionKey } from "./captions";
import { PhotoDescriptionText } from "./PhotoDescriptionText";
import { PhotoImage, photoRefusalKey } from "./PhotoImage";

export type PhotoZoomParams = {
  id: string;
  blurhash: string;
  /** 1-based, for the label. */
  position: number;
  total: number;
  /** The owner's line (#296), read with the photo; none when absent. */
  caption?: PhotoCaption | null;
  /** What the check saw (#296), read after the caption and shown under the photo when the setting asks; none when absent. */
  description?: PhotoDescription | null;
};

/**
 * The screen that asks for the full variant of one's own photos
 * (rules/mobile.md Images); a photo sent in a conversation has the chat's
 * own, `ChatPhotoScreen` (#350). Everywhere else a photo is a thumb or a
 * card. Opened from the grid with what the label needs; nothing is fetched
 * here but the URL. Here the owner reads the automatic description of their
 * own photo, so they know what others may hear (#296). The arrow at the top
 * goes back, as on every other screen (the maintainer, 01/01/2027).
 */
export function PhotoZoomScreen({
  id,
  blurhash,
  position,
  total,
  caption,
  description,
}: PhotoZoomParams) {
  const { t } = useT();
  const described = usePhotoDescriptionText();
  const label = described.label(
    caption
      ? t("photos.zoom.labelCaption", { position, total, caption: t(captionKey(caption)) })
      : t("photos.zoom.label", { position, total }),
    description,
  );
  const words = described.under(description);
  // The API said no (#52): the person reads why under the placeholder, never a
  // silent gap; anything but the day's budget is a photo not shown, never an upload (#235).
  const [refusal, setRefusal] = useState<string | null>(null);
  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScreenHeader title={t("photos.zoom.title")} backLabel={t("photos.zoom.back")} />
      <View className="flex-1 bg-background">
        <PhotoImage
          id={id}
          variant="full"
          blurhash={blurhash}
          contentFit="contain"
          accessibilityLabel={label}
          style={{ flex: 1 }}
          onRefused={(code) => setRefusal(code ?? "unknown")}
        />
        {words && (
          <View className="px-4 py-3">
            <PhotoDescriptionText text={words} />
          </View>
        )}
        {refusal !== null && (
          <Text variant="muted" className="px-4 py-3 text-center">
            {t(photoRefusalKey(refusal))}
          </Text>
        )}
      </View>
    </SafeAreaView>
  );
}
