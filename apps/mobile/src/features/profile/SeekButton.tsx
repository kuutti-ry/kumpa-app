import { useRouter } from "expo-router";
import Sliders from "lucide-react-native/icons/sliders-horizontal";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";
import { SEEK_PATH } from "./seek/SeekScreen";

/**
 * The way to What you seek from where its answers decide who comes up, home and
 * People, just left of the person's own photo (the maintainer, 01/01/2027: it
 * was three screens down). Heard by the name of the screen it opens.
 */
export function SeekButton() {
  const { t } = useT();
  const router = useRouter();
  const tap = useHapticTap();
  return (
    <Button
      variant="outline"
      size="icon"
      accessibilityLabel={t("profile.seek.title")}
      onPress={() => {
        tap();
        router.push(SEEK_PATH);
      }}
    >
      <Icon as={Sliders} />
    </Button>
  );
}
