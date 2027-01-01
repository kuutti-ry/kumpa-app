import type { PhotoCaption, PhotoRejectionReason } from "@kuutti/schema";
import { Image } from "expo-image";
import Plus from "lucide-react-native/icons/plus";
import { useEffect, useRef, useState } from "react";
import { Animated, Pressable, View } from "react-native";
import { sayAloud } from "@/components/Notice";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { MINIMUM_TARGET, UNSPOKEN } from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";
import { PRESS_FILL } from "@/theme/looks";
import { useMotionDuration } from "@/theme/useReducedMotion";
import { checkBeforeBank, photosCheckedBeforeBank } from "./before-bank";
import { CaptionDialog } from "./CaptionDialog";
import { captionKey } from "./captions";
import { useCropper } from "./crop";
import { placed } from "./drag";
import { PhotoButton } from "./PhotoButton";
import {
  dropPhotoCopy,
  type PickedPhoto,
  pickPhotos,
  prepareChecked,
  withoutThoseThere,
} from "./pick";
import { type RefusedPhoto, RefusedPhotos } from "./RefusedPhotos";
import { REJECTED_TEXT } from "./rejections";
import { useDragOrder } from "./useDragOrder";
import { useMoveActions } from "./useMoveActions";

/** A place in the grid, three to a row: all six are in sight at once, so a photo can be dragged to any. */
const PLACE = "w-[31%]";
/** What stands in a place: the photo in the shape the card draws it, or the empty place of the same shape. */
const FRAME = "w-full rounded-[12px] border-2 border-stroke";

/** What the last pick or crop ended with, when it is something to say. */
type Notice =
  | { kind: "denied" }
  | { kind: "refused"; refused: number; picked: number }
  /** Pictures that are on the list already, which are not added again. */
  | { kind: "already"; already: number }
  /** What was cut from a photo on the list was refused; the photo stays as it was. */
  | { kind: "crop_refused"; reason: PhotoRejectionReason }
  | { kind: "crop_failed" }
  | null;

/**
 * The photos a person picks before there is an account to upload them to
 * (#863, ADR-010 §23): the library's picker, the on-device check and the
 * resize on each (`prepareChecked`), exactly as before an upload. The picker's
 * own copies are deleted there too (#884). Where the API checks photos before
 * the bank (ADR-090), each then goes to it, which looks, answers and keeps
 * nothing; the page says so before any is sent. One it refuses is not on the
 * list: it stands over the grid with the reason, to be cropped and checked
 * again or taken away, and nobody is asked to look at it (the maintainer,
 * 31/12/2026). The pictures are the caller's to keep and to give back here;
 * this draws them in the order the card will show them, as the designers'
 * wireframe does, a place for each photo there is room for. What can be done
 * with a photo stands on it as icons, with no words (the maintainer,
 * 31/12/2026): one takes it off the list, which asks nothing, since Kumpa holds
 * no copy of it; one crops or turns it (#959); and the plus adds its caption
 * (#296). A picture that is on the list already is not added again (the
 * maintainer, 01/01/2027). A photo held is dragged to another place, the same moves being
 * accessibility actions. `onTrouble` says that the phone could not open the photos, or
 * use or keep one that was picked, for the caller to offer a way on without
 * them (#922); a photo the API refused is no such trouble. `onWorking` says
 * that photos are on their way, for the way on to wait for them.
 */
export function PickedPhotos<Kept extends PickedPhoto & { caption?: PhotoCaption }>({
  photos,
  max,
  busy,
  onAdd,
  onRemove,
  onOrder,
  onCaption,
  onReplace,
  onDragging,
  onTrouble,
  onWorking,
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
  /** Keeps what was cut from a photo in its place; false where it could not, and the photo stays. */
  onReplace: (photo: Kept, cut: PickedPhoto) => Promise<boolean>;
  /** A photo is held, or put down: the page under it is not to scroll meanwhile. */
  onDragging: (dragging: boolean) => void;
  onTrouble: () => void;
  onWorking: (working: boolean) => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  const cropper = useCropper();
  const [picking, setPicking] = useState(false);
  /** The API checks photos here: none is sent before this is known, and said. */
  const [checked, setChecked] = useState(false);
  /** How many photos the API is looking at now. */
  const [checking, setChecking] = useState(0);
  const [refusals, setRefusals] = useState<RefusedPhoto[]>([]);
  const [notice, setNotice] = useState<Notice>(null);
  /** The photo whose caption is being chosen, by its file: a place is another photo's after a move. */
  const [captioning, setCaptioning] = useState<string | null>(null);
  const captioningAt = photos.findIndex((photo) => photo.uri === captioning);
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
  useEffect(() => {
    onWorking(picking);
    return () => onWorking(false);
  }, [picking, onWorking]);

  // The grid shows how many there are; each change of it is said (#581).
  const count = t("photos.count", { photos: photos.length, max });
  const countSaid = useRef(count);
  useEffect(() => {
    if (countSaid.current !== count) sayAloud(count);
    countSaid.current = count;
  }, [count]);

  // The refused photos' files are this screen's own: they go when it does.
  const held = useRef(refusals);
  held.current = refusals;
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    void photosCheckedBeforeBank().then((on) => here.current && setChecked(on));
    return () => {
      here.current = false;
      for (const { photo } of held.current) dropPhotoCopy(photo.uri);
    };
  }, []);

  /** Those of the photos the check lets through; the others stand over the grid, each with its reason. */
  const letThrough = async (ready: PickedPhoto[]): Promise<PickedPhoto[]> => {
    if (!checked || ready.length === 0) return ready;
    const through: PickedPhoto[] = [];
    const refused: RefusedPhoto[] = [];
    setChecking(ready.length);
    try {
      // One after another: the API looks at a few at a time for everybody, and
      // one it has no room for goes unchecked.
      for (const photo of ready) {
        const reason = await checkBeforeBank(photo);
        if (reason === null) through.push(photo);
        else refused.push({ photo, reason });
      }
    } finally {
      setChecking(0);
    }
    if (here.current) setRefusals((now) => [...now, ...refused]);
    else for (const { photo } of refused) dropPhotoCopy(photo.uri);
    return through;
  };

  /** What was cut from a photo, made ready as a picked one is, or null: nothing to go on with. */
  const cut = async (photo: PickedPhoto): Promise<PickedPhoto | null> => {
    const result = await cropper.crop(photo);
    if (result.kind === "cancelled") return null;
    if (result.kind === "cropped") {
      // The same picture of the library still, whatever was cut from it.
      const prepared = await prepareChecked({ ...result.asset, source: photo.source }).catch(
        () => null,
      );
      if (prepared?.kind === "picked") return prepared.photo;
    }
    setNotice({ kind: "crop_failed" });
    return null;
  };

  /** Holds every button while `work` runs, with what was said before gone. */
  const working = async (work: () => Promise<void>) => {
    tap();
    setNotice(null);
    setPicking(true);
    try {
      await work();
    } finally {
      setPicking(false);
    }
  };

  /** Crops a photo of the list. One the check refuses changes nothing: the photo was let through as it is. */
  const crop = (photo: Kept) =>
    working(async () => {
      const next = await cut(photo);
      if (!next) return;
      if (checked) {
        setChecking(1);
        const reason = await checkBeforeBank(next).finally(() => setChecking(0));
        if (reason !== null) {
          dropPhotoCopy(next.uri);
          setNotice({ kind: "crop_refused", reason });
          return;
        }
      }
      if (!(await onReplace(photo, next).catch(() => false))) setNotice({ kind: "crop_failed" });
    });

  const forgetRefusal = (gone: RefusedPhoto) => {
    dropPhotoCopy(gone.photo.uri);
    setRefusals((now) => now.filter((one) => one !== gone));
  };
  /** Crops a refused photo, which then is checked again as a new one. */
  const cropRefused = (refusal: RefusedPhoto) =>
    working(async () => {
      const next = await cut(refusal.photo);
      if (!next) return;
      forgetRefusal(refusal);
      const through = await letThrough([next]);
      if (through.length > 0 && (await onAdd(through).catch(() => 0)) === 0) {
        setNotice({ kind: "refused", refused: 1, picked: 1 });
        onTrouble();
      }
    });

  const add = () =>
    working(async () => {
      const picked = await pickPhotos(room);
      if (picked.kind === "denied") {
        setNotice({ kind: "denied" });
        onTrouble();
      }
      if (picked.kind !== "picked") return;
      const { fresh, already } = withoutThoseThere(
        picked.assets,
        [...photos, ...refusals.map(({ photo }) => photo)].map(({ source }) => source),
      );
      const ready: PickedPhoto[] = [];
      for (const asset of fresh) {
        try {
          const prepared = await prepareChecked(asset);
          if (prepared.kind === "picked") ready.push(prepared.photo);
        } catch {
          // A picture the phone could not read or resize is one that cannot be
          // used: counted with those the check refused, and the others go on.
        }
      }
      const through = await letThrough(ready);
      // One the caller could not keep is not on the list either: the line under it counts it.
      const kept = through.length > 0 ? await onAdd(through).catch(() => 0) : 0;
      const refused = fresh.length - ready.length + through.length - kept;
      if (refused > 0) {
        setNotice({ kind: "refused", refused, picked: fresh.length });
        onTrouble();
      } else if (already > 0) setNotice({ kind: "already", already });
    });

  const still = busy || picking;

  return (
    <View className="gap-[12px]">
      {checked && <Text variant="muted">{t("onboarding.photos.checked")}</Text>}
      {/* Over the grid: under it a small phone would hide why a photo is not there. */}
      {checking > 0 && (
        <Text accessibilityLiveRegion="polite">
          {t("onboarding.photos.checking", { photos: checking })}
        </Text>
      )}
      <RefusedPhotos
        refusals={refusals}
        disabled={still}
        // With no room left there is nowhere for what is cut to go.
        onCrop={cropper.can && room > 0 ? (refusal) => void cropRefused(refusal) : undefined}
        onRemove={(refusal) => {
          tap();
          forgetRefusal(refusal);
        }}
      />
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
                    className="aspect-[3/4] w-full"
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
                </View>
                <PhotoButton
                  kind="remove"
                  label={t("onboarding.photos.removeLabel", { position: index + 1 })}
                  disabled={still}
                  onPress={() => {
                    tap();
                    onRemove(index);
                  }}
                />
                {cropper.can && (
                  <PhotoButton
                    kind="crop"
                    label={t("photos.crop.label", { position: index + 1 })}
                    disabled={still}
                    onPress={() => void crop(photo)}
                  />
                )}
                <PhotoButton
                  kind="caption"
                  label={t("photos.caption.open", { position: index + 1 })}
                  value={t(photo.caption ? captionKey(photo.caption) : "photos.caption.none")}
                  done={photo.caption !== undefined}
                  disabled={still}
                  onPress={() => {
                    tap();
                    setCaptioning(photo.uri);
                  }}
                />
              </Animated.View>
            </View>
          );
        })}
        {Array.from({ length: room }, (_, empty) => (
          <View key={photos.length + empty} className={PLACE}>
            {/* Every place adds photos; a screen reader meets one button for it, the first. */}
            <Pressable
              {...(empty === 0
                ? {
                    accessibilityRole: "button" as const,
                    accessibilityLabel: t("photos.add"),
                    accessibilityState: { disabled: still },
                  }
                : { ...UNSPOKEN, accessible: false })}
              testID="photo-place"
              style={MINIMUM_TARGET}
              disabled={still}
              className={cn(
                FRAME,
                "aspect-[3/4] items-center justify-center border-dashed",
                PRESS_FILL,
              )}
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
      {notice?.kind === "already" && (
        <Text accessibilityLiveRegion="assertive">
          {t("photos.already", { already: notice.already })}
        </Text>
      )}
      {notice?.kind === "crop_failed" && (
        <Text accessibilityLiveRegion="assertive">{t("load.failed.press")}</Text>
      )}
      {notice?.kind === "crop_refused" && (
        <Text accessibilityLiveRegion="assertive">{t(REJECTED_TEXT[notice.reason])}</Text>
      )}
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
