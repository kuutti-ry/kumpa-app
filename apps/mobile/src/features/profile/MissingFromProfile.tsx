import type { CompletenessItem } from "@kuutti/schema";
import { useFocusEffect } from "expo-router";
import { type ReactNode, useCallback, useRef, useState } from "react";
import { View } from "react-native";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { fetchProfile } from "./client";
import { completenessText } from "./keys";
import { photosWaiting } from "./photos-waiting";

/**
 * What the profile still lacks before its card can be shown, a line each in the
 * profile screen's words (#239), for the home screen's matching card while that
 * says the profile is unfinished (#745), under the card's sentence, its
 * `children`. Read whenever the screen comes to the front, as the card's own
 * answer is, since the profile is finished on other screens. Until the answer is
 * there, and when it cannot be read, it adds nothing: the sentence and the way
 * to the profile say the rest, and the profile screen says why it could not be
 * read. A later read that fails takes nothing away that was known. Photos
 * that only wait for their check are said to be in review; with nothing else
 * missing the person has nothing left to do, so that stands in the sentence's
 * place (the maintainer, 28/12/2026).
 */
export function MissingFromProfile({ children }: { children?: ReactNode }) {
  const { t } = useT();
  const [missing, setMissing] = useState<readonly CompletenessItem[]>([]);
  const [waiting, setWaiting] = useState(false);
  const asked = useRef(0);

  useFocusEffect(
    useCallback(() => {
      asked.current += 1;
      const mine = asked.current;
      fetchProfile()
        .then(async ({ completeness }) => {
          const inReview = await photosWaiting(completeness.missing);
          // Of two reads under way the later one speaks.
          if (mine !== asked.current) return;
          setMissing(completeness.missing);
          setWaiting(inReview);
        })
        .catch(() => undefined);
    }, []),
  );

  if (waiting && missing.length === 1) return <Text>{t("profile.home.photosInReview")}</Text>;
  return (
    <>
      {children}
      {missing.length > 0 && (
        <View className="gap-1">
          {missing.map((item) => (
            <Text key={item}>{completenessText(t, item, waiting)}</Text>
          ))}
        </View>
      )}
    </>
  );
}
