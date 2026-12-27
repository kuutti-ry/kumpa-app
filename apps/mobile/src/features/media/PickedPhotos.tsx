import { File, Paths } from "expo-file-system";
import { Image } from "expo-image";
import Trash2 from "lucide-react-native/icons/trash-2";
import { useState } from "react";
import { Platform, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";
import { type PickedPhoto, pickPhotos, prepareChecked } from "./pick";

/**
 * The picker's own copy of a picked picture, in full size in the app's cache,
 * removed once the resized one is made or the picture is refused: what the
 * list holds is then all that is left of a pick, and it goes with the answers
 * (ADR-010 §23). Only a file in the app's own cache is touched, never a
 * picture in the person's library.
 */
function dropPickersCopy(uri: string): void {
  if (Platform.OS === "web") return;
  try {
    if (uri.startsWith(Paths.cache.uri)) new File(uri).delete();
  } catch {
    // Left in the cache, which no backup takes and the phone clears itself.
  }
}

/** What the last pick ended with, when it is something to say. */
type Notice = { kind: "denied" } | { kind: "refused"; refused: number; picked: number } | null;

/**
 * The photos a person picks before there is an account to upload them to
 * (#863, ADR-010 §23): the library's picker, the on-device check and the
 * resize on each (`prepareChecked`), exactly as before an upload, and then
 * nothing is sent. The pictures are the caller's to keep and to give back
 * here; this draws them in the card's order, the first the main photo, each
 * with a way to the first place and a way off the list, as buttons. Removing
 * one asks nothing: no copy of it has left the phone.
 */
export function PickedPhotos({
  photos,
  max,
  busy,
  onAdd,
  onRemove,
  onMakeMain,
}: {
  photos: readonly PickedPhoto[];
  max: number;
  busy: boolean;
  onAdd: (photos: PickedPhoto[]) => Promise<void> | void;
  onRemove: (index: number) => void;
  onMakeMain: (index: number) => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const room = max - photos.length;

  const add = async () => {
    tap();
    setNotice(null);
    setPicking(true);
    try {
      const picked = await pickPhotos(room);
      if (picked.kind === "denied") setNotice({ kind: "denied" });
      if (picked.kind !== "picked") return;
      let ready: PickedPhoto[] = [];
      for (const asset of picked.assets) {
        try {
          const prepared = await prepareChecked(asset);
          if (prepared.kind === "picked") ready.push(prepared.photo);
        } catch {
          // A picture the phone could not read or resize is one that cannot be
          // used: counted with those the check refused, and the others go on.
        } finally {
          dropPickersCopy(asset.uri);
        }
      }
      try {
        if (ready.length > 0) await onAdd(ready);
      } catch {
        // The caller could not keep them: none is on the list, and the line under it says so.
        ready = [];
      }
      const refused = picked.assets.length - ready.length;
      if (refused > 0) setNotice({ kind: "refused", refused, picked: picked.assets.length });
    } finally {
      setPicking(false);
    }
  };

  return (
    <View className="gap-3">
      {photos.map((photo, index) => (
        <View key={photo.uri} className="flex-row items-center gap-3">
          <Image
            source={{ uri: photo.uri }}
            contentFit="cover"
            // Drawn from the file each time: no second copy in the image library's own cache.
            cachePolicy="memory"
            // Without it an image is no element to a screen reader, whatever its label says.
            accessible
            accessibilityRole="image"
            accessibilityLabel={t("onboarding.photos.picked", {
              position: index + 1,
              total: photos.length,
            })}
            style={{ width: 72, aspectRatio: 3 / 4, borderRadius: 12 }}
          />
          <View className="flex-1 items-start">
            {index === 0 ? (
              <Text variant="small">{t("photos.main")}</Text>
            ) : (
              <Button
                variant="outline"
                disabled={busy || picking}
                accessibilityLabel={t("onboarding.photos.makeMainLabel", { position: index + 1 })}
                onPress={() => {
                  tap();
                  onMakeMain(index);
                }}
              >
                <Text>{t("photos.makeMain")}</Text>
              </Button>
            )}
          </View>
          <Button
            variant="ghost"
            size="icon"
            disabled={busy || picking}
            accessibilityLabel={t("onboarding.photos.removeLabel", { position: index + 1 })}
            onPress={() => {
              tap();
              onRemove(index);
            }}
          >
            <Icon as={Trash2} />
          </Button>
        </View>
      ))}
      {notice?.kind === "denied" && (
        <Text accessibilityLiveRegion="assertive">{t("photos.error.permission")}</Text>
      )}
      {notice?.kind === "refused" && (
        <Text accessibilityLiveRegion="assertive">
          {notice.picked === 1
            ? t("photos.refused.local")
            : t("photos.refused.localSome", { refused: notice.refused })}
        </Text>
      )}
      {room > 0 && (
        <Button variant="outline" disabled={busy || picking} onPress={() => void add()}>
          {t("photos.add")}
        </Button>
      )}
      <Text variant="muted" accessibilityLiveRegion="polite">
        {t("photos.count", { photos: photos.length, max })}
      </Text>
    </View>
  );
}
