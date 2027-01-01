import { useRouter } from "expo-router";
import Settings from "lucide-react-native/icons/settings";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LoadFailed } from "@/components/LoadFailed";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Ink } from "@/components/ui/ink";
import { Text } from "@/components/ui/text";
import { ChatsButton } from "@/features/chat";
import { useOnboardingGate, useSession } from "@/features/identity";
import { ChoicesButton, QueueButton } from "@/features/matching";
import { Notices, PushOffer } from "@/features/notifications";
import { GateCard, PondCard } from "@/features/pond";
import { MissingFromProfile, ProfileButton, SeekButton } from "@/features/profile";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";
import { StoreRating } from "./StoreRating";

// The mark is black ink on transparency (assets/logo-mark.png, made by
// scripts/logo from docs/design/logo), tinted with the foreground token.
const MARK = require("../../../assets/logo-mark.png");

/**
 * The home screen of a signed-in person (#143): whether matching is open and the
 * way to the people, the conversations and how many people have completed their
 * profiles last (#54, #581); over them the settings at the left, and at the
 * right the way to What you seek and the person's own photo, the way to their
 * profile (which holds the photos and the later questions, #239). An
 * account that has not
 * finished onboarding (#46) is sent there first; until the status is known
 * and complete, nothing that needs a finished account shows. Somebody whose
 * answer did not save after the bank comes here all the same, and the matching
 * card says what is missing (#922).
 */
export function HomeScreen() {
  const { t } = useT();
  const router = useRouter();
  const tap = useHapticTap();
  const gate = useOnboardingGate();
  const session = useSession();
  const [notices, setNotices] = useState(false);
  const [offer, setOffer] = useState(false);
  const finished = gate.status === "complete" || gate.status === "let-in";

  return (
    <SafeAreaView className="flex-1 bg-background">
      {/* The gear where other screens have their way back, and at the right What
          you seek and the person's own photo, the way to their profile (the
          maintainer, 01/01/2027). */}
      <View className="flex-row items-center justify-between px-[20px] py-[10px]">
        <Button
          variant="outline"
          size="icon"
          accessibilityLabel={t("home.settings.open")}
          onPress={() => {
            tap();
            router.push("/settings");
          }}
        >
          <Icon as={Settings} />
        </Button>
        {finished && (
          <View className="flex-row items-center gap-[14px]">
            <SeekButton />
            <ProfileButton />
          </View>
        )}
      </View>
      <ScrollView
        contentContainerClassName="flex-grow items-center justify-center gap-4 p-[20px]"
        alwaysBounceVertical={false}
      >
        <Ink source={MARK} className="h-24 w-24 text-foreground" />
        <Text variant="h1" accessibilityRole="header">
          {t("home.title")}
        </Text>
        {/* The login that ended a break (#170): said once, for as long as this sign-in's outcome is in memory. */}
        {session.status === "signed-in" && session.outcome === "unpaused" && (
          <Text accessibilityLiveRegion="polite" className="w-full max-w-md text-center">
            {t("home.welcomeBack")}
          </Text>
        )}

        {gate.status === "checking" && (
          <Text accessibilityLiveRegion="polite">{t("load.loading")}</Text>
        )}
        {gate.status === "unknown" && (
          <View className="w-full max-w-md gap-3">
            <LoadFailed error={gate.error} onRetry={gate.retry} />
          </View>
        )}

        {finished && (
          <View className="w-full max-w-md gap-4">
            {/* What must reach the person even without a push, unread, first (#176). */}
            <Notices onShown={setNotices} />
            {/* Whether matching is open for the person (#500); once it is, the way to the
                queue (#379), the way to Your choices while it shows somebody
                (#575), and the one offer of notifications, since now there is something to
                tell (#102, ADR-055 §9). While the profile lacks something, what it
                lacks and the way to the profile, in the card (#745). */}
            <GateCard
              // Read again once an answer that was waiting on the phone is saved.
              key={gate.landed}
              whenOpen={
                <>
                  <QueueButton />
                  <ChoicesButton />
                  <PushOffer onShown={setOffer} />
                </>
              }
              whenIncomplete={(sentence) => <MissingFromProfile>{sentence}</MissingFromProfile>}
              // Once nothing is lacking, the photo in the corner is the way there.
              toProfile={(inCard) =>
                inCard && (
                  <Button
                    accessibilityLabel={t("profile.home.open")}
                    onPress={() => {
                      tap();
                      router.push("/profile");
                    }}
                  >
                    <Text>{t("profile.home.open")}</Text>
                  </Button>
                )
              }
            />
            {/* The conversations a match opens, with what is unread (#348). */}
            <ChatsButton />
            {/* How many people are on Kuutti (#54): last, under the things to do (#581). */}
            <PondCard />
            {/* The phone's star dialog, back from a match opened, twice at most (#886). */}
            <StoreRating waiting={notices || offer} />
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
