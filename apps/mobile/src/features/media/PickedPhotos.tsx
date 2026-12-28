import { Image } from "expo-image";
import Plus from "lucide-react-native/icons/plus";
import { useEffect, useState } from "react";
import { Animated, Pressable, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { MINIMUM_TARGET, UNSPOKEN } from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";
import { PRESS_FILL } from "@/theme/looks";
import { useMotionDuration } from "@/theme/useReducedMotion";
import { placed } from "./drag";
import { type PickedPhoto, pickPhotos, prepareChecked } from "./pick";
import { RemoveCorner } from "./RemoveCorner";
import { useDragOrder } from "./useDragOrder";
import { useMoveActions } from "./useMoveActions";

/** A place in the grid, three to a row: all six are in sight at once, so a photo can be dragged to any. */
const PLACE = "w-[31%]";
/** What stands in a place, whole: its shape is its own, since a row that wraps gives a place's ratio no height. */
const SHAPE = "aspect-[3/4] w-full rounded-[12px] border-2 border-stroke";

/** What the last pick ended with, when it is something to say. */
type Notice = { kind: "denied" } | { kind: "refused"; refused: number; picked: number } | null;

/**
 * The photos a person picks before there is an account to upload them to
 * (#863, ADR-010 §23): the library's picker, the on-device check and the
 * resize on each (`prepareChecked`), exactly as before an upload, and then
 * nothing is sent. The picker's own copies are deleted there too (#884). The
 * pictures are the caller's to keep and to give back here; this draws them in
 * the order the card will show them, as the designers' wireframe does, a place
 * for each photo there is room for. A photo held is dragged to another place,
 * the same moves being accessibility actions, and has a button that takes it
 * off the list. That asks nothing: no copy of it has left the phone.
 */
export function PickedPhotos<Kept extends PickedPhoto>({
  photos,
  max,
  busy,
  onAdd,
  onRemove,
  onOrder,
  onDragging,
}: {
  photos: readonly Kept[];
  max: number;
  busy: boolean;
  onAdd: (photos: PickedPhoto[]) => Promise<void> | void;
  onRemove: (index: number) => void;
  /** The same photos in another order. */
  onOrder: (photos: Kept[]) => void;
  /** A photo is held, or put down: the page under it is not to scroll meanwhile. */
  onDragging: (dragging: boolean) => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const room = max - photos.length;
  const moves = useMoveActions();
  const move = (from: number, to: number) => {
    if (to >= 0 && to < photos.length) onOrder(placed(photos, from, to));
  };
  const drag = useDragOrder({
    count: photos.length,
    duration: useMotionDuration(150),
    onDrop: move,
  });
  const dragging = drag.active !== null;
  useEffect(() => onDragging(dragging), [dragging, onDragging]);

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

  const still = busy || picking;

  return (
    <View className="gap-[12px]">
      <Text variant="muted">{t("photos.explain")}</Text>
      <View className="flex-row flex-wrap justify-between gap-y-[11px]">
        {photos.map((photo, index) => {
          const tile = drag.tile(index);
          return (
            // The place: measured for the drag, and the view that holds the touch once the photo is lifted.
            <View
              key={photo.uri}
              className={PLACE}
              style={{ zIndex: tile.zIndex }}
              onLayout={tile.onLayout}
              accessible={false}
              testID={`photo-tile-${index + 1}`}
              {...tile.responder}
            >
              <Animated.View style={{ transform: tile.transform }}>
                <Pressable
                  accessibilityRole="image"
                  accessibilityLabel={t("onboarding.photos.picked", {
                    position: index + 1,
                    total: photos.length,
                  })}
                  accessibilityActions={moves}
                  onAccessibilityAction={(event) => {
                    if (still) return;
                    move(index, index + (event.nativeEvent.actionName === "moveEarlier" ? -1 : 1));
                  }}
                  className={cn(SHAPE, "overflow-hidden border-solid")}
                  style={MINIMUM_TARGET}
                  onLongPress={() => {
                    if (still) return;
                    tap();
                    tile.onLongPress();
                  }}
                  onPressOut={tile.onPressOut}
                >
                  <Image
                    source={{ uri: photo.uri }}
                    contentFit="cover"
                    // Drawn from the file each time: no second copy in the image library's own cache.
                    cachePolicy="memory"
                    style={{ width: "100%", height: "100%" }}
                  />
                </Pressable>
                <RemoveCorner
                  label={t("onboarding.photos.removeLabel", { position: index + 1 })}
                  disabled={still}
                  onPress={() => {
                    tap();
                    onRemove(index);
                  }}
                />
              </Animated.View>
            </View>
          );
        })}
        {Array.from({ length: room }, (_, place) => (
          <View key={photos.length + place} className={PLACE}>
            {/* The same press as the button under the places, which a screen reader meets once. */}
            <Pressable
              {...UNSPOKEN}
              accessible={false}
              testID="photo-place"
              disabled={still}
              className={cn(SHAPE, "items-center justify-center border-dashed", PRESS_FILL)}
              onPress={() => void add()}
            >
              <View className="size-[32px] items-center justify-center rounded-full bg-primary">
                <Icon as={Plus} size={18} strokeWidth={3} className="text-primary-foreground" />
              </View>
            </Pressable>
          </View>
        ))}
      </View>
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
