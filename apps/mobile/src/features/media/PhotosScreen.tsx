import type { PlainMessageKey } from "@kuutti/i18n";
import {
  PHOTOS_FOR_COMPLETENESS,
  type Photo,
  type PhotoRejectionReason,
  type PhotoState,
} from "@kuutti/schema";
import { useRouter } from "expo-router";
import type { LucideIcon } from "lucide-react-native";
import EyeOff from "lucide-react-native/icons/eye-off";
import Hourglass from "lucide-react-native/icons/hourglass";
import { useEffect, useRef, useState } from "react";
import { Animated, Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Notice, sayAloud } from "@/components/Notice";
import { ScreenHeader } from "@/components/ScreenHeader";
import { StepFoot, StepFrame } from "@/components/step-frame";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { usePhotoDescriptionText } from "@/lib/photo-descriptions";
import { MINIMUM_TARGET } from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";
import { useMotionDuration } from "@/theme/useReducedMotion";
import { CaptionDialog } from "./CaptionDialog";
import { captionKey } from "./captions";
import { PhotoDescriptionText } from "./PhotoDescriptionText";
import { PhotoImage } from "./PhotoImage";
import { RemoveCorner } from "./RemoveCorner";
import { PhotoTip } from "./tips";
import { UPLOAD_REFUSALS } from "./uploadRefusals";
import { useDragOrder } from "./useDragOrder";
import { useMoveActions } from "./useMoveActions";
import { type PhotosNotice, usePhotos } from "./usePhotos";

/** A rejected photo says why, in words from a list (#49): a moderator's choice, the check's (#206), or the night's (#376); never a label name. */
const REJECTED_TEXT: Record<PhotoRejectionReason, PlainMessageKey> = {
  nudity: "photos.rejected.nudity",
  no_person: "photos.rejected.no_person",
  several_people: "photos.rejected.several_people",
  minor: "photos.rejected.minor",
  violence: "photos.rejected.violence",
  contact_details: "photos.rejected.contact_details",
  other: "photos.rejected.other",
  not_reviewed: "photos.rejected.not_reviewed",
};

/** Waiting for the check or a person (#376): one sign on the photo says so for both (#581). */
const inReview = (state: PhotoState) => state === "pending" || state === "queued";

/** A refused photo says why where it can; one that is through says nothing, the silence being the word for it (#581). */
const refusalText = (photo: Photo, t: ReturnType<typeof useT>["t"]): string =>
  t(photo.rejectionReason ? REJECTED_TEXT[photo.rejectionReason] : "photos.state.rejected");

/**
 * The API's refusals the screen has its own words for; a Map so a code like
 * `toString` finds nothing rather than a prototype member.
 */
const ERROR_TEXT: ReadonlyMap<string, PlainMessageKey> = new Map([
  ...UPLOAD_REFUSALS,
  ["photo_limit", "photos.error.photo_limit"],
  ["photo_not_appealable", "photos.error.photo_not_appealable"],
  ["photo_order_invalid", "photos.error.photo_order_invalid"],
  ["photo_budget_exceeded", "photos.error.photo_budget_exceeded"],
]);

function noticeText(notice: PhotosNotice, t: ReturnType<typeof useT>["t"]): string {
  if (notice.kind === "refused_local") {
    return notice.refused === undefined
      ? t("photos.refused.local")
      : t("photos.refused.localSome", { refused: notice.refused });
  }
  if (notice.kind === "permission") return t("photos.error.permission");
  if (notice.kind === "caption_failed") return t("load.failed.press");
  if (notice.kind === "not_hideable") return t("photos.error.photo_not_hideable");
  return t(ERROR_TEXT.get(notice.code ?? "") ?? "load.failed.press");
}

/**
 * What only the photo's owner sees, and why, on the photo itself: that it is
 * in review, or that they hid it (the maintainer, 28/12/2026). The photo is
 * dimmed under a mark and its words, never colour alone, and it stands beside
 * the photo's press, so that a screen reader reads the words.
 */
function PhotoSign({ icon, words, testID }: { icon: LucideIcon; words: string; testID: string }) {
  return (
    <View
      testID={testID}
      pointerEvents="none"
      className="absolute inset-0 items-center justify-center rounded-[12px] bg-background/60 p-[8px]"
    >
      <View className="max-w-full flex-row items-center gap-[6px] rounded-full border-2 border-solid border-stroke bg-card px-[12px] py-[6px]">
        <Icon as={icon} size={18} />
        <Text className="shrink font-bold text-caption">{words}</Text>
      </View>
    </View>
  );
}

/** From here half a phone's width breaks a caption's longest word in the middle ("kuvateksti", at 390 pt and less). */
const ONE_COLUMN_FONT_SCALE = 1.3;

/**
 * The person's photos (#48, rules/mobile.md Images): a grid of thumbs in the
 * order their card shows them, reordered by holding a tile and dragging it
 * (#179), the same moves as accessibility actions on every tile; each has a
 * button to remove it after a confirmation, and an approved one a way out of
 * others' sight and back, while two stay in it (the maintainer, 28/12/2026).
 * Tapping a photo opens the zoom
 * screen, the one place the full variant is requested. A new photo goes
 * through the on-device check and the pre-resize before the upload, whose
 * progress is in words. The count is drawn only at the limit, where Add a photo
 * stops and needs a reason; below it the grid shows the count, and each change
 * of it is said to a screen reader, the one word that a photo landed (#581).
 * Opened from the profile, it has the arrow back at the top that other screens
 * have, and Done at the end (#616): the route has no back gesture, which the
 * grid's drag would start. It is onboarding's photos step too (#146, #581):
 * under that step's heading and line, with no arrow and the step's
 * Continue in place of Done, the step's only end.
 */
export function PhotosScreen({
  step,
}: {
  /**
   * Onboarding's step, when this is it: whether the status its Continue asked
   * for is still being read, and that Continue, the way on once two photos
   * count as the API counts them. After the bank no step is numbered (#681).
   * `onWithout` is the way on without them, once the list could not be read or
   * a photo did not go up (#922).
   */
  step?: { reading: boolean; onContinue: () => void; onWithout: () => void };
}) {
  const { t } = useT();
  const router = useRouter();
  const tap = useHapticTap();
  const photos = usePhotos();
  // What the check saw in each photo (#296): in its label after the caption, and under it when the setting asks.
  const described = usePhotoDescriptionText();
  const [removing, setRemoving] = useState<Photo | null>(null);
  // The photo whose caption is being chosen (#296), read from the list so the dialog marks the line as it stands.
  const [captioningId, setCaptioningId] = useState<string | null>(null);

  const list = photos.list;
  // Once is enough: the way past the step stands from then on, whatever is tried next.
  const [trouble, setTrouble] = useState(false);
  const { notice, status } = photos;
  const failedNow =
    status === "error" ||
    (notice !== null && notice.kind !== "caption_failed" && notice.kind !== "not_hideable");
  useEffect(() => {
    if (failedNow) setTrouble(true);
  }, [failedNow]);
  const captioningIndex = list?.photos.findIndex((photo) => photo.id === captioningId) ?? -1;
  const captioning = captioningIndex >= 0 ? (list?.photos[captioningIndex] ?? null) : null;
  const captionText = (photo: Photo) =>
    photo.caption ? t(captionKey(photo.caption)) : t("photos.caption.none");
  const total = list?.photos.length ?? 0;
  // The first photo others see, in the owner's order, as the card and the tips
  // read it (ADR-009 §4): one still in review is not it (#239), nor one hidden.
  const firstId = list?.photos.find((photo) => photo.state === "approved" && !photo.hidden)?.id;
  const { fontScale } = useWindowDimensions();
  const busy = photos.busy.kind !== "idle";
  const atMax = list !== null && total >= list.maxPhotos;
  // The API's rule for the step: a refused photo does not count, nor a hidden one; one in review does.
  const enough =
    (list?.photos.filter((photo) => photo.state !== "rejected" && !photo.hidden).length ?? 0) >=
    PHOTOS_FOR_COMPLETENESS;
  const count = list && t("photos.count", { photos: total, max: list.maxPhotos });
  const countSaid = useRef<string | null>(null);
  useEffect(() => {
    if (count === null) return;
    if (countSaid.current !== null) sayAloud(count);
    countSaid.current = count;
  }, [count]);

  const drag = useDragOrder({
    count: total,
    duration: useMotionDuration(150),
    onDrop: (from, to) => void photos.moveTo(from, to),
  });
  const moves = useMoveActions();
  const act = (photo: Photo, action: string) => {
    if (busy) return;
    if (action === "moveEarlier") void photos.move(photo.id, -1);
    if (action === "moveLater") void photos.move(photo.id, 1);
  };

  const uploading = photos.busy.kind === "uploading" ? photos.busy : null;
  const busyText = !uploading
    ? null
    : uploading.index !== undefined && uploading.count !== undefined
      ? t("photos.uploading.many", {
          index: uploading.index,
          photos: uploading.count,
          percent: uploading.percent,
        })
      : t("photos.uploading", { percent: uploading.percent });

  const content = (
    <>
      {list && <Text variant="muted">{t("photos.explain")}</Text>}

      {photos.notice && photos.notice.kind !== "not_hideable" && (
        <Card>
          <CardHeader>
            {/* The words carry the state; nothing here is colour alone. */}
            <CardDescription accessibilityLiveRegion="assertive">
              {noticeText(photos.notice, t)}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" onPress={photos.dismissNotice}>
              {t("photos.notice.dismiss")}
            </Button>
          </CardContent>
        </Card>
      )}

      {/* By the photos it is about (#287): one advisory tip, the first photo's before the rest. */}
      {list && (
        <PhotoTip
          tips={list.tips}
          fishSpecies={list.fishSpecies}
          firstId={firstId ?? null}
          photoIds={list.photos.map((photo) => photo.id)}
        />
      )}

      <View className="flex-row flex-wrap justify-between gap-y-[18px]">
        {list?.photos.map((photo, index) => {
          const tile = drag.tile(index);
          const words = described.under(photo.description);
          return (
            // The slot: laid out by the grid, measured for the drag, and the
            // view that holds the touch once the tile is lifted. Nothing for
            // a screen reader to land on; the tile inside is the control.
            <View
              key={photo.id}
              className={fontScale >= ONE_COLUMN_FONT_SCALE ? "w-full" : "w-[48%]"}
              style={{ zIndex: tile.zIndex }}
              onLayout={tile.onLayout}
              accessible={false}
              testID={`photo-tile-${index + 1}`}
              {...tile.responder}
            >
              <Animated.View style={{ transform: tile.transform }}>
                <View className="gap-[8px]">
                  <View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("photos.open", { position: index + 1 })}
                      accessibilityActions={moves}
                      onAccessibilityAction={(event) => act(photo, event.nativeEvent.actionName)}
                      className="overflow-hidden rounded-[12px] border-2 border-solid border-stroke bg-muted"
                      style={MINIMUM_TARGET}
                      onPress={() => {
                        tap();
                        router.push({
                          pathname: "/photos/[id]",
                          params: {
                            id: photo.id,
                            blurhash: photo.blurhash,
                            position: String(index + 1),
                            total: String(total),
                            ...(photo.caption ? { caption: photo.caption } : {}),
                            ...(photo.description
                              ? { description: JSON.stringify(photo.description) }
                              : {}),
                          },
                        });
                      }}
                      onLongPress={() => {
                        if (busy) return;
                        tap();
                        tile.onLongPress();
                      }}
                      onPressOut={tile.onPressOut}
                    >
                      <PhotoImage
                        id={photo.id}
                        variant="thumb"
                        blurhash={photo.blurhash}
                        accessibilityLabel={described.label(
                          photo.caption
                            ? t("photos.imageLabelCaption", {
                                position: index + 1,
                                total,
                                caption: t(captionKey(photo.caption)),
                              })
                            : t("photos.imageLabel", { position: index + 1, total }),
                          photo.description,
                        )}
                        style={{ width: "100%", aspectRatio: 1 }}
                        onRefused={(code) => {
                          if (code === "photo_budget_exceeded") photos.reportRefusal(code);
                        }}
                      />
                    </Pressable>
                    {inReview(photo.state) && (
                      <PhotoSign
                        icon={Hourglass}
                        words={t("photos.state.pending")}
                        testID={`photo-in-review-${index + 1}`}
                      />
                    )}
                    {photo.hidden && (
                      <PhotoSign
                        icon={EyeOff}
                        words={t("photos.state.hidden")}
                        testID={`photo-hidden-${index + 1}`}
                      />
                    )}
                    <RemoveCorner
                      label={t("photos.remove")}
                      disabled={busy}
                      onPress={() => {
                        tap();
                        setRemoving(photo);
                      }}
                    />
                  </View>
                  {(photo.state === "rejected" || words !== null) && (
                    <View className="gap-[2px]">
                      {photo.state === "rejected" && (
                        <Text variant="muted">{refusalText(photo, t)}</Text>
                      )}
                      {words && <PhotoDescriptionText text={words} />}
                    </View>
                  )}
                  {/* The owner's line under the photo (#296): the button says the line, or asks for one. */}
                  <Button
                    variant="outline"
                    className="px-[12px]"
                    accessibilityLabel={t("photos.caption.open", { position: index + 1 })}
                    accessibilityValue={{ text: captionText(photo) }}
                    disabled={busy}
                    onPress={() => {
                      tap();
                      setCaptioningId(photo.id);
                    }}
                  >
                    {photo.caption ? t(captionKey(photo.caption)) : t("photos.caption.add")}
                  </Button>
                  {photo.state === "approved" && (
                    <Button
                      variant="link"
                      accessibilityLabel={t(
                        photo.hidden ? "photos.showLabel" : "photos.hideLabel",
                        {
                          position: index + 1,
                        },
                      )}
                      disabled={busy}
                      onPress={() => {
                        tap();
                        void photos.hide(photo.id, !photo.hidden);
                      }}
                    >
                      {t(photo.hidden ? "photos.show" : "photos.hide")}
                    </Button>
                  )}
                  {photos.notice?.kind === "not_hideable" && photos.notice.id === photo.id && (
                    <Notice refused words={noticeText(photos.notice, t)} />
                  )}
                  {photo.state === "rejected" && photo.appealable && (
                    <Button
                      variant="outline"
                      className="px-[12px]"
                      accessibilityLabel={t("photos.appeal.label", { position: index + 1 })}
                      disabled={busy}
                      onPress={() => {
                        tap();
                        void photos.appeal(photo.id);
                      }}
                    >
                      {t("photos.appeal")}
                    </Button>
                  )}
                </View>
              </Animated.View>
            </View>
          );
        })}
      </View>

      {busyText && (
        <Card>
          <CardContent>
            <Text accessibilityLiveRegion="polite">{busyText}</Text>
          </CardContent>
        </Card>
      )}

      {/* Why Add a photo stops, beside it. */}
      {atMax && <Text variant="muted">{count}</Text>}
      <Button
        variant="outline"
        size="lg"
        disabled={busy || atMax || photos.status !== "ready"}
        onPress={() => {
          tap();
          void photos.add();
        }}
      >
        {t("photos.add")}
      </Button>
    </>
  );
  const dialogs = (
    <>
      <CaptionDialog
        photo={captioning}
        position={captioningIndex + 1}
        onChoose={(line) => {
          const photo = captioning;
          setCaptioningId(null);
          if (photo) void photos.caption(photo.id, line);
        }}
        onClose={() => setCaptioningId(null)}
      />

      <ConfirmDialog
        open={removing !== null}
        closeLabel={t("photos.dialog.close")}
        title={t("photos.remove.title")}
        body={t("photos.remove.body")}
        cancel={t("photos.remove.cancel")}
        confirm={t("photos.remove.confirm")}
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const photo = removing;
          setRemoving(null);
          if (photo) void photos.remove(photo.id);
        }}
      />
    </>
  );

  if (step) {
    return (
      <>
        <StepFrame
          title={t("onboarding.photos.title")}
          explain={t("onboarding.photos.explain")}
          scrollEnabled={drag.active === null}
          foot={
            <StepFoot
              onward={{
                label: t("onboarding.continue"),
                // A failed read shows the upload's fallback above, and this reads the list again.
                disabled: busy || step.reading || (photos.status !== "error" && !enough),
                onPress: () => {
                  tap();
                  // A photo refused since the list was read keeps the step here: the tile says why.
                  photos.dismissNotice();
                  void photos.reload();
                  step.onContinue();
                },
              }}
              others={
                trouble && !enough
                  ? [
                      {
                        label: t("onboarding.without"),
                        disabled: busy || step.reading,
                        onPress: step.onWithout,
                      },
                    ]
                  : undefined
              }
            />
          }
        >
          {content}
        </StepFrame>
        {dialogs}
      </>
    );
  }
  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScreenHeader title={t("photos.title")} backLabel={t("photos.back")} />
      <ScrollView
        contentContainerClassName="gap-[14px] px-[20px] pb-[24px] pt-[12px]"
        alwaysBounceVertical={false}
        scrollEnabled={drag.active === null}
      >
        {content}
        {/* The end of the scroll's way back, beside the arrow at the top (#616). */}
        <Button
          variant="outline"
          onPress={() => {
            tap();
            router.back();
          }}
        >
          {t("photos.done")}
        </Button>
      </ScrollView>
      {dialogs}
    </SafeAreaView>
  );
}
