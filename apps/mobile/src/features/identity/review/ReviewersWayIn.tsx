import type { PlainMessageKey } from "@kuutti/i18n";
import { REVIEW_PASSWORD_MAX } from "@kuutti/schema";
import ArrowLeft from "lucide-react-native/icons/arrow-left";
import { useState } from "react";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Backdrop } from "@/components/backdrop";
import { KeyboardScrollView } from "@/components/KeyboardScrollView";
import { Notice, useSaid } from "@/components/Notice";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { codeOf } from "@/lib/api";
import { useT } from "@/lib/locale";
import { turnToReview } from "@/lib/review";
import { useHapticTap } from "@/theme/haptics";
import { dropHeldAnswers } from "../held-answers";
import { checkReviewPassword } from "./client";

/** The API's two refusals with words of their own; anything else is that it cannot be opened now. */
const REFUSALS = new Map<string | undefined, PlainMessageKey>([
  ["review_refused", "signIn.review.wrong"],
  ["rate_limited", "signIn.review.tooMany"],
]);

/** What to say when the test environment did not open; null while it is opening. */
async function open(password: string): Promise<PlainMessageKey | null> {
  try {
    await checkReviewPassword(password);
  } catch (error) {
    return REFUSALS.get(codeOf(error)) ?? "signIn.review.unavailable";
  }
  try {
    // What was answered before a sign-in was answered for Kumpa itself: it
    // goes first, so that no bank login saves it in the test environment.
    await dropHeldAnswers();
    return (await turnToReview()) ? null : "signIn.review.restart";
  } catch {
    // The phone would not keep the mark, or its keychain still holds a
    // session that has ended: nothing was turned.
    return "signIn.review.unavailable";
  }
}

/**
 * The screen behind the signed-out screens' lock (#560, ADR-081). It says
 * whom it is for and what the password does, since nothing in the app is
 * hidden or left unexplained, and takes the long password of a store's
 * review notes. The build's own API says whether it is the one; on a yes the
 * phone is turned to the test environment and the app starts again there, on
 * a no the words say which no it was. What is typed is shown, not dotted, and
 * whole, in a field that wraps: it is nobody's own secret, and it is long.
 * Every space of it goes, a line break a copy put inside it too, which a
 * field that wraps would not show: the password holds none, since the API
 * keeps its passwords apart by one. Nothing of it is kept.
 */
export function ReviewersWayIn({ onBack }: { onBack: () => void }) {
  const { t } = useT();
  const tap = useHapticTap();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const { said, say } = useSaid<PlainMessageKey>();
  const password = typed.replace(/\s+/g, "");

  const send = async () => {
    // Nothing typed: the keyboard's key sends too. While the API is asked the
    // button is dimmed and the field takes nothing, so no second try starts.
    if (password === "") return;
    tap();
    setBusy(true);
    say(null);
    const words = await open(password);
    // Opening: the button stays dimmed until this JavaScript is gone.
    if (words === null) return;
    say(words);
    setBusy(false);
  };

  return (
    <SafeAreaView className="flex-1 bg-background">
      <Backdrop />
      <KeyboardScrollView contentContainerClassName="flex-grow items-center gap-4 p-6">
        <View className="w-full max-w-md">
          <Button
            variant="ghost"
            size="icon"
            accessibilityLabel={t("signIn.stage.back")}
            className="self-start"
            onPress={() => {
              tap();
              onBack();
            }}
          >
            <Icon as={ArrowLeft} />
          </Button>
        </View>
        <View className="w-full max-w-md gap-3">
          <Text variant="h1" accessibilityRole="header">
            {t("signIn.review.open")}
          </Text>
          <Text>{t("signIn.review.why")}</Text>
          <Text>{t("signIn.review.notYou")}</Text>
        </View>
        <View className="w-full max-w-md gap-3">
          <View className="gap-2">
            <Text variant="small">{t("signIn.review.password")}</Text>
            <Input
              accessibilityLabel={t("signIn.review.password")}
              value={typed}
              // Wraps, so that all of a long password is in sight; its return key sends, as a one-line field's does.
              multiline
              submitBehavior="blurAndSubmit"
              maxLength={REVIEW_PASSWORD_MAX}
              editable={!busy}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              spellCheck={false}
              importantForAutofill="no"
              returnKeyType="go"
              onChangeText={(text) => {
                say(null);
                setTyped(text);
              }}
              onSubmitEditing={() => void send()}
            />
          </View>
          <Button disabled={busy || password === ""} onPress={() => void send()}>
            {t("signIn.review.submit")}
          </Button>
          {said !== null && <Notice words={t(said.notice)} refused answer={said.answer} />}
        </View>
      </KeyboardScrollView>
    </SafeAreaView>
  );
}
