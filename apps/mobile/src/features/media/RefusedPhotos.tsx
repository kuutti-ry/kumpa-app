import type { PhotoRejectionReason } from "@kuutti/schema";
import { Image } from "expo-image";
import { View } from "react-native";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { PhotoButton } from "./PhotoButton";
import type { PickedPhoto } from "./pick";
import { REJECTED_TEXT } from "./rejections";

export type RefusedPhoto = { photo: PickedPhoto; reason: PhotoRejectionReason };

/**
 * The photos the check before the bank refused (ADR-090), each with why. They
 * are on no list and go nowhere: a crop may mend one, and otherwise it is taken
 * away and another picked. Nobody is asked to look at one (the maintainer,
 * 31/12/2026).
 */
export function RefusedPhotos({
  refusals,
  disabled,
  onCrop,
  onRemove,
}: {
  refusals: readonly RefusedPhoto[];
  disabled: boolean;
  /** None where a crop could not help: no cropper, or no room for the photo. */
  onCrop?: (refusal: RefusedPhoto) => void;
  onRemove: (refusal: RefusedPhoto) => void;
}) {
  const { t } = useT();
  return refusals.map((refusal, index) => {
    const position = index + 1;
    return (
      <View
        key={refusal.photo.uri}
        testID={`photo-refused-${position}`}
        className="flex-row items-center gap-[12px]"
      >
        <View className="w-[31%] overflow-hidden rounded-[12px] border-2 border-dashed border-stroke">
          <Image
            source={{ uri: refusal.photo.uri }}
            accessible
            accessibilityRole="image"
            accessibilityLabel={t("onboarding.photos.refused.photo", { position })}
            contentFit="cover"
            cachePolicy="memory"
            style={{ width: "100%", aspectRatio: 3 / 4 }}
          />
          <PhotoButton
            kind="remove"
            label={t("onboarding.photos.refused.removeLabel", { position })}
            disabled={disabled}
            onPress={() => onRemove(refusal)}
          />
          {onCrop && (
            <PhotoButton
              kind="crop"
              label={t("onboarding.photos.refused.cropLabel", { position })}
              disabled={disabled}
              onPress={() => onCrop(refusal)}
            />
          )}
        </View>
        <Text className="shrink grow basis-0" accessibilityLiveRegion="assertive">
          {t(REJECTED_TEXT[refusal.reason])}
        </Text>
      </View>
    );
  });
}
