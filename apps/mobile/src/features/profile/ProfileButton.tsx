import type { Photo } from "@kuutti/schema";
import { useFocusEffect, useRouter } from "expo-router";
import User from "lucide-react-native/icons/user-round";
import { useCallback, useState } from "react";
import { Pressable, View, type ViewStyle } from "react-native";
import { Icon } from "@/components/ui/icon";
import { listPhotos, PhotoImage } from "@/features/media";
import { useT } from "@/lib/locale";
import { onSessionChange } from "@/lib/session";
import { DECORATIVE, TOUCH_TARGET } from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";
import { HARD_SHADOW, useHardShadow } from "@/theme/shadow";

type Shown = Pick<Photo, "id" | "blurhash">;

/** The photo as it was last read, so that the next screen starts with it; whoever signs in next starts with none. */
let last: Shown | null = null;
onSessionChange((session) => {
  if (session === null) last = null;
});

/** The first photo others see, or one still being checked: it is the person's own. */
const ownPhoto = (photos: readonly Photo[]): Shown | null =>
  photos.find((each) => each.state === "approved" && !each.hidden) ??
  photos.find((each) => each.state === "pending" || each.state === "queued") ??
  null;

const CIRCLE: ViewStyle = {
  width: TOUCH_TARGET,
  height: TOUCH_TARGET,
  borderRadius: TOUCH_TARGET / 2,
};
const SUNK: ViewStyle = {
  transform: [{ translateX: HARD_SHADOW.control.x }, { translateY: HARD_SHADOW.control.y }],
};
const FILL = { width: "100%", height: "100%" } as const;

/**
 * The person's own photo in a circle at the top right of the main screens, and
 * the one way to their profile from any of them (the maintainer, 01/01/2027);
 * never on the profile's own screens, where it would lead to itself. A person's
 * outline stands in it until the photo is read, where there is none, and where it
 * could not be read: the way on works all the same.
 */
export function ProfileButton() {
  const { t } = useT();
  const router = useRouter();
  const tap = useHapticTap();
  const shadow = useHardShadow(HARD_SHADOW.control);
  const [photo, setPhoto] = useState(last);
  const [pressed, setPressed] = useState(false);
  // Read again whenever the screen is back in front: the photos may have changed meanwhile.
  useFocusEffect(
    useCallback(() => {
      let live = true;
      listPhotos().then(
        ({ photos }) => {
          // An answer that comes after the screen may be the last person's: they signed out meanwhile.
          if (!live) return;
          last = ownPhoto(photos);
          setPhoto(last);
        },
        () => undefined, // What was shown stays; the button needs no photo to work.
      );
      return () => {
        live = false;
      };
    }, []),
  );
  const label = t("profile.home.open");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        tap();
        router.push("/profile");
      }}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={[CIRCLE, pressed ? SUNK : shadow]}
    >
      <View
        className="items-center justify-center overflow-hidden border-2 border-solid border-stroke bg-card"
        style={CIRCLE}
      >
        {photo ? (
          // The button says where it leads, once.
          <View style={FILL} {...DECORATIVE}>
            <PhotoImage
              id={photo.id}
              variant="thumb"
              blurhash={photo.blurhash}
              accessibilityLabel={label}
              style={FILL}
            />
          </View>
        ) : (
          <Icon as={User} size={24} strokeWidth={2.5} />
        )}
      </View>
    </Pressable>
  );
}
