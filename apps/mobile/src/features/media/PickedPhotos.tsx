import { Image } from "expo-image";
import Plus from "lucide-react-native/icons/plus";
import { useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { UNSPOKEN } from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";
import { PRESS_FILL } from "@/theme/looks";
import { type PickedPhoto, pickPhotos, prepareChecked } from "./pick";
import { RemoveCorner } from "./RemoveCorner";

/** From this text size on a third of a phone breaks the longest word under a photo ("pääkuvaksi"). */
const TWO_COLUMNS_FROM = 1.3;

/** What the last pick ended with, when it is something to say. */
type Notice = { kind: "denied" } | { kind: "refused"; refused: number; picked: number } | null;

/**
 * The photos a person picks before there is an account to upload them to
 * (#863, ADR-010 §23): the library's picker, the on-device check and the
 * resize on each (`prepareChecked`), exactly as before an upload, and then
 * nothing is sent. The picker's own copies are deleted there too (#884). The
 * pictures are the caller's to keep and to give back here; this draws them in
 * the card's order as the designers' wireframe does, a place for each photo
 * there is room for, the first the main photo, each with a way to the first
 * place and a way off the list, as buttons. Removing one asks nothing: no copy
 * of it has left the phone.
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
  const { fontScale } = useWindowDimensions();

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

  // A place for each photo there is room for, so the rows are always full.
  const columns = fontScale > TWO_COLUMNS_FROM ? 2 : 3;
  const rows = Array.from({ length: Math.ceil(max / columns) }, (_, row) =>
    Array.from({ length: columns }, (_, column) => row * columns + column),
  );
  const still = busy || picking;

  return (
    <View className="gap-[12px]">
      {rows.map((row) => (
        <View key={row[0]} className="flex-row gap-[11px]">
          {row.map((index) => {
            const photo = photos[index];
            if (index >= max) return <View key={index} className="flex-1" />;
            return photo ? (
              <View key={photo.uri} className="flex-1">
                <View className="aspect-[3/4] overflow-hidden rounded-[12px] border-2 border-solid border-stroke">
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
                    style={{ width: "100%", height: "100%" }}
                  />
                </View>
                <RemoveCorner
                  label={t("onboarding.photos.removeLabel", { position: index + 1 })}
                  disabled={still}
                  onPress={() => {
                    tap();
                    onRemove(index);
                  }}
                />
                {index === 0 ? (
                  <Text className="pt-[6px] text-center font-semibold text-caption">
                    {t("photos.main")}
                  </Text>
                ) : (
                  <Button
                    variant="link"
                    className="px-0"
                    disabled={still}
                    accessibilityLabel={t("onboarding.photos.makeMainLabel", {
                      position: index + 1,
                    })}
                    onPress={() => {
                      tap();
                      onMakeMain(index);
                    }}
                  >
                    <Text className="text-center text-caption">{t("photos.makeMain")}</Text>
                  </Button>
                )}
              </View>
            ) : (
              // The same press as the button under the places, which a screen reader meets once.
              <Pressable
                key={index}
                {...UNSPOKEN}
                accessible={false}
                disabled={still}
                className={cn(
                  "aspect-[3/4] flex-1 items-center justify-center self-start rounded-[12px] border-2 border-dashed border-stroke",
                  PRESS_FILL,
                )}
                onPress={() => void add()}
              >
                <View className="size-[32px] items-center justify-center rounded-full bg-primary">
                  <Icon as={Plus} size={18} strokeWidth={3} className="text-primary-foreground" />
                </View>
              </Pressable>
            );
          })}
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
        <Button variant="outline" size="lg" disabled={still} onPress={() => void add()}>
          {t("photos.add")}
        </Button>
      )}
      <Text variant="muted" accessibilityLiveRegion="polite">
        {t("photos.count", { photos: photos.length, max })}
      </Text>
    </View>
  );
}
