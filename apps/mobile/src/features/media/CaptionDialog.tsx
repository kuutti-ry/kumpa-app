import { PHOTO_CAPTIONS, type PhotoCaption } from "@kuutti/schema";
import { ScrollView, useWindowDimensions, View } from "react-native";
import { Choice } from "@/components/Choice";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";
import { captionKey } from "./captions";

/**
 * The caption of a photo (#296): one line from a closed list, or none. A key
 * is stored, never the person's words, so nothing is checked and every viewer
 * reads the line in their own language. The list scrolls, since sixteen lines
 * at a large text size outgrow a phone's screen.
 */
export function CaptionDialog({
  photo,
  position,
  onChoose,
  onClose,
}: {
  /** The photo whose caption is being chosen, uploaded or still on the phone; null keeps the dialog closed. */
  photo: { caption?: PhotoCaption | null } | null;
  /** 1-based, for the title. */
  position: number;
  onChoose: (caption: PhotoCaption | null) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  const { height } = useWindowDimensions();
  const title = t("photos.caption.title", { position });
  const choices: ReadonlyArray<PhotoCaption | null> = [null, ...PHOTO_CAPTIONS];
  return (
    <Dialog open={photo !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent closeLabel={t("photos.dialog.close")}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <ScrollView style={{ maxHeight: height / 2 }} alwaysBounceVertical={false}>
          <View accessibilityRole="radiogroup" accessibilityLabel={title} className="gap-2">
            {choices.map((caption) => {
              return (
                <Choice
                  key={caption ?? "none"}
                  row
                  label={caption ? t(captionKey(caption)) : t("photos.caption.none")}
                  chosen={(photo?.caption ?? null) === caption}
                  onPress={() => {
                    tap();
                    onChoose(caption);
                  }}
                />
              );
            })}
          </View>
        </ScrollView>
      </DialogContent>
    </Dialog>
  );
}
