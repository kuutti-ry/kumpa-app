import type { PhotoCaption } from "@kuutti/schema";
import { Image } from "expo-image";
import Plus from "lucide-react-native/icons/plus";
import { useEffect, useState } from "react";
import { Animated, Pressable, useWindowDimensions, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { MINIMUM_TARGET, UNSPOKEN } from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";
import { PRESS_FILL } from "@/theme/looks";
import { useMotionDuration } from "@/theme/useReducedMotion";
import { CaptionDialog } from "./CaptionDialog";
import { captionKey } from "./captions";
import { placed } from "./drag";
import { type PickedPhoto, pickPhotos, prepareChecked } from "./pick";
import { RemoveCorner } from "./RemoveCorner";
import { useDragOrder } from "./useDragOrder";
import { useMoveActions } from "./useMoveActions";

/** A place in the grid, three to a row: all six are in sight at once, so a photo can be dragged to any. */
const PLACE = "w-[31%]";
/** The same, two to a row: a third of a phone's width holds no caption at a large text size. */
const WIDE_PLACE = "w-[48%]";
const WIDE_FONT_SCALE = 1.3;
/** What stands in a place, as tall as the tallest of its row: a long caption makes the frame taller, never its photo smaller. */
const FRAME = "w-full grow rounded-[12px] border-2 border-stroke";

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
 * off the list. That asks nothing: no copy of it has left the phone. Its
 * caption (#296) is picked here too, inside its frame, as the card shows it
 * (the maintainer, 28/12/2026). `onTrouble` says that the phone could not open
 * the photos, or use or keep one that was picked, for the caller to offer a way
 * on without them (#922).
 */
export function PickedPhotos<Kept extends PickedPhoto & { caption?: PhotoCaption }>({
  photos,
  max,
  busy,
  onAdd,
  onRemove,
  onOrder,
  onCaption,
  onDragging,
  onTrouble,
}: {
  photos: readonly Kept[];
  max: number;
  busy: boolean;
  /** Keeps the photos, and answers how many of them it kept. */
  onAdd: (photos: PickedPhoto[]) => Promise<number>;
  onRemove: (index: number) => void;
  /** The same photos in another order. */
  onOrder: (photos: Kept[]) => void;
  /** The line chosen for a photo, or null for none. */
  onCaption: (index: number, caption: PhotoCaption | null) => void;
  /** A photo is held, or put down: the page under it is not to scroll meanwhile. */
  onDragging: (dragging: boolean) => void;
  onTrouble: () => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  /** The photo whose caption is being chosen, by its file: a place is another photo's after a move. */
  const [captioning, setCaptioning] = useState<string | null>(null);
  const captioningAt = photos.findIndex((photo) => photo.uri === captioning);
  const wide = useWindowDimensions().fontScale >= WIDE_FONT_SCALE;
  const place = wide ? WIDE_PLACE : PLACE;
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
      if (picked.kind === "denied") {
        setNotice({ kind: "denied" });
        onTrouble();
      }
      if (picked.kind !== "picked") return;
      const ready: PickedPhoto[] = [];
      for (const asset of picked.assets) {
        try {
          const prepared = await prepareChecked(asset);
          if (prepared.kind === "picked") ready.push(prepared.photo);
        } catch {
          // A picture the phone could not read or resize is one that cannot be
          // used: counted with those the check refused, and the others go on.
        }
      }
      // One the caller could not keep is not on the list either: the line under it counts it.
      const kept = ready.length > 0 ? await onAdd(ready).catch(() => 0) : 0;
      const refused = picked.assets.length - kept;
      if (refused > 0) {
        setNotice({ kind: "refused", refused, picked: picked.assets.length });
        onTrouble();
      }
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
              className={place}
              style={{ zIndex: tile.zIndex }}
              onLayout={tile.onLayout}
              accessible={false}
              testID={`photo-tile-${index + 1}`}
              {...tile.responder}
            >
              <Animated.View style={{ flexGrow: 1, transform: tile.transform }}>
                <View className={cn(FRAME, "overflow-hidden border-solid bg-card")}>
                  <Pressable
                    accessibilityRole="image"
                    accessibilityLabel={t("onboarding.photos.picked", {
                      position: index + 1,
                      total: photos.length,
                    })}
                    accessibilityActions={moves}
                    onAccessibilityAction={(event) => {
                      if (still) return;
                      move(
                        index,
                        index + (event.nativeEvent.actionName === "moveEarlier" ? -1 : 1),
                      );
                    }}
                    className="aspect-square w-full"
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
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("photos.caption.open", { position: index + 1 })}
                    accessibilityValue={{
                      text: t(photo.caption ? captionKey(photo.caption) : "photos.caption.none"),
                    }}
                    accessibilityState={{ disabled: still }}
                    disabled={still}
                    className={cn(
                      "grow items-center justify-center border-t-2 border-solid border-stroke p-[4px]",
                      PRESS_FILL,
                    )}
                    style={MINIMUM_TARGET}
                    onPress={() => {
                      tap();
                      setCaptioning(photo.uri);
                    }}
                  >
                    <Text
                      wholeWords
                      className={cn("text-center text-caption", still && "text-muted-foreground")}
                    >
                      {t(photo.caption ? captionKey(photo.caption) : "photos.caption.add")}
                    </Text>
                  </Pressable>
                </View>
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
        {Array.from({ length: room }, (_, empty) => (
          <View key={photos.length + empty} className={place}>
            {/* The same press as the button under the places, which a screen reader meets once. */}
            <Pressable
              {...UNSPOKEN}
              accessible={false}
              testID="photo-place"
              disabled={still}
              className={cn(FRAME, "justify-center border-dashed", PRESS_FILL)}
              onPress={() => void add()}
            >
              {/* The wireframe's shape, on a view inside: on the frame itself it would widen one its row makes taller. */}
              <View className="aspect-[3/4] w-full items-center justify-center">
                <View className="size-[32px] items-center justify-center rounded-full bg-primary">
                  <Icon as={Plus} size={18} strokeWidth={3} className="text-primary-foreground" />
                </View>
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
      <CaptionDialog
        photo={photos[captioningAt] ?? null}
        position={captioningAt + 1}
        onChoose={(caption) => {
          setCaptioning(null);
          onCaption(captioningAt, caption);
        }}
        onClose={() => setCaptioning(null)}
      />
    </View>
  );
}
