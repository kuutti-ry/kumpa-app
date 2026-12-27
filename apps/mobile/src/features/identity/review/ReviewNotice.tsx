import type { PlainMessageKey } from "@kuutti/i18n";
import { useState } from "react";
import { Platform, View } from "react-native";
import { Notice, useSaid } from "@/components/Notice";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { inReview } from "@/lib/api-url";
import { useT } from "@/lib/locale";
import { leaveReview } from "@/lib/review";
import { useHapticTap } from "@/theme/haptics";
import { dropHeldAnswers } from "../held-answers";
import { useSession } from "../session";

/**
 * On a phone the reviewers' password turned to the test environment (#560,
 * ADR-081): the card of the signed-out screens that says so, that every
 * person there is invented, and how to go on, with the way back to Kumpa
 * itself. Nothing on any other phone, and nothing where somebody is signed
 * in or a sign-in is under way (#870), whatever screen draws it: the way back
 * is taken with no session, so none is left behind in the test environment,
 * alive and in nobody's hands.
 */
export function ReviewNotice() {
  const { t } = useT();
  const tap = useHapticTap();
  const [busy, setBusy] = useState(false);
  const { said, say } = useSaid<PlainMessageKey>();
  const { status, signingIn } = useSession();
  if (status !== "signed-out" || signingIn || !inReview()) return null;
  const leaveWords = t("signIn.review.notice.leave");

  const leave = async () => {
    tap();
    setBusy(true);
    say(null);
    let words: PlainMessageKey;
    try {
      // What was answered here before a sign-in was answered for the test
      // environment: it goes first, so that no bank login saves it in Kumpa itself.
      await dropHeldAnswers();
      // Restarting: the button stays dimmed until this JavaScript is gone.
      if (await leaveReview()) return;
      words = "signIn.review.restart";
    } catch {
      // The mark is still there: the button is there to press again. So it
      // is when the keychain still holds a session that has ended.
      words = "load.failed.press";
    }
    say(words);
    setBusy(false);
  };

  let offset = 0;
  return (
    <Card className="w-full max-w-md">
      <View accessibilityLabel={t("signIn.review.notice.title")} className="gap-6">
        <CardHeader>
          <CardTitle>{t("signIn.review.notice.title")}</CardTitle>
          <CardDescription>{t("signIn.review.notice.body")}</CardDescription>
        </CardHeader>
      </View>
      <CardContent className="gap-3">
        <Button
          variant="outline"
          disabled={busy}
          accessibilityLabel={leaveWords}
          onPress={() => void leave()}
        >
          {/* Word by word, as a heading is once a line ends inside one (#467,
              #757): at the largest text the card's button is narrower than a
              Finnish word, which shrinks alone and never breaks. Each word
              keeps its space, which grows with the text. One text on the web
              target, as a heading is there: its text keeps one size, and a
              one-line text loses the space at its end. */}
          {Platform.OS === "web" ? (
            leaveWords
          ) : (
            <View className="flex-row flex-wrap justify-center">
              {leaveWords.split(/(?<= )/).map((word) => {
                // A word's place in the text is its key, so a word said twice is two words.
                const key = offset;
                offset += word.length;
                return (
                  <Text key={key} numberOfLines={1} adjustsFontSizeToFit>
                    {word}
                  </Text>
                );
              })}
            </View>
          )}
        </Button>
        {said !== null && <Notice words={t(said.notice)} refused answer={said.answer} />}
      </CardContent>
    </Card>
  );
}
