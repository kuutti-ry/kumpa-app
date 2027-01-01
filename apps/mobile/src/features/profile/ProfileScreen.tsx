import { type PlainMessageKey, voiceQuestion } from "@kuutti/i18n";
import { PROFILE_PARTS, type ProfilePage, type ProfilePart } from "@kuutti/schema";
import { useFocusEffect, useRouter } from "expo-router";
import Eye from "lucide-react-native/icons/eye";
import { useCallback, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LoadFailedScreen, LoadingScreen } from "@/components/LoadFailed";
import { type Row, RowGroup } from "@/components/RowGroup";
import { ScreenHeader } from "@/components/ScreenHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { fetchVoice, listPhotos, photosInSight } from "@/features/media";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";
import { fetchOwnGender } from "./client";
import { GENDER_PATH } from "./gender/GenderScreen";
import { completenessText, genderKey, shownPlaceName } from "./keys";
import { lacksOf } from "./lacks";
import { FIRST_LATER_FIELD, laterPath, laterProgress } from "./later/LaterFieldScreen";
import { NeededNote } from "./NeededNote";
import { ProgressMark, progressWords } from "./ProgressMark";
import { isDone, type Progress, photoProgress, sectionProgress, seekProgress } from "./progress";
import {
  isNeeded,
  SECTION_HINTS,
  SECTION_TITLES,
  type SectionId,
  sectionItems,
  sectionPath,
} from "./sections";
import { SEEK_PATH } from "./seek/SeekScreen";
import { useProfile } from "./useProfile";
import { VOICE_PATH } from "./VoiceScreen";

/** What is given whole once it is given at all: the home and the gender. */
const GIVEN: Progress = { answered: 1, total: 1 };

/**
 * A row of the profile's list with how far its part is filled: the mark drawn,
 * the words heard, after the answer where the row shows one.
 */
function filled(
  t: ReturnType<typeof useT>["t"],
  row: Row,
  progress: Progress | null | undefined,
  words?: string,
): Row {
  if (!progress) return row;
  return {
    ...row,
    mark: <ProgressMark progress={progress} />,
    value: [row.summary, words ?? progressWords(t, progress)].filter(Boolean).join(", "),
  };
}

/** The four groups of rows, headed by onboarding's four parts (#912). */
const PART_TITLES: Readonly<Record<ProfilePart, PlainMessageKey>> = {
  about: "profile.part.about",
  seek: "profile.part.seek",
  more: "profile.part.more",
  words: "profile.part.words",
};
const PARTS = Object.keys(PROFILE_PARTS) as ProfilePart[];

/**
 * What a row reads of its own, beside the profile; undefined until known, and
 * when it could not be read: the row then shows its title alone, and its screen
 * says what failed. Read again whenever the list is back in front.
 */
function useRowRead<Value>(fetch: () => Promise<Value>): [Value | undefined, () => void] {
  const [value, setValue] = useState<Value>();
  const read = useCallback(() => {
    fetch().then(
      (now) => setValue(() => now),
      () => setValue(undefined),
    );
  }, [fetch]);
  return [value, read];
}

/** The photos others see, for the photos row's mark, and whether those in review would make them enough. */
const readInSight = async () => photosInSight((await listPhotos()).photos);
const readGender = async () => (await fetchOwnGender()).gender;

/**
 * The profile as a list (#227, ADR-009, ADR-019): the eye at the top that
 * opens the card as others see it, what the card still needs (said only
 * while something is missing, #239), then the profile in onboarding's four
 * parts and order (#912), a row for each of its pages, starred where a card
 * needs it and each with how far it is filled: a section (its own screen that
 * saves on leaving, and what it asks heard as the row's hint, never drawn,
 * #581), the photos, or the home (ADR-061) and the gender (#552), which show
 * their answer beside their mark. Whom one seeks, the ages and what one is
 * here for are one row, What you seek (#542), and the voice answer, which
 * nobody is asked for, has no mark (ADR-086). Last, while a later question is
 * unanswered, the later screens (#148). Nothing is edited here, so there is
 * nothing to save; the list reads the profile and the photos again when a
 * screen hands back, and the marks follow.
 */
export function ProfileScreen() {
  const { t, locale } = useT();
  const router = useRouter();
  const tap = useHapticTap();
  const profile = useProfile();
  const { reload } = profile;
  const [inSight, readPhotosRow] = useRowRead(readInSight);
  const [gender, readGenderRow] = useRowRead(readGender);
  const [voice, readVoiceRow] = useRowRead(fetchVoice);
  const readRows = useCallback(() => {
    readPhotosRow();
    readGenderRow();
    readVoiceRow();
  }, [readPhotosRow, readGenderRow, readVoiceRow]);
  // The first focus is the mount, which the hook reads already.
  const shown = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (shown.current) void reload();
      shown.current = true;
      readRows();
    }, [reload, readRows]),
  );
  const open = (path: Parameters<typeof router.push>[0]) => () => {
    tap();
    router.push(path);
  };
  if (profile.status === "loading") {
    return <LoadingScreen />;
  }
  if (profile.status === "error") {
    return (
      <LoadFailedScreen
        error={profile.error}
        onRetry={() => {
          readRows();
          void profile.reload();
        }}
      />
    );
  }

  const later = laterProgress(profile.saved.fields);
  const photos = inSight && photoProgress(inSight.approved);
  const missing = profile.completeness
    ? lacksOf({
        missing: profile.completeness.missing,
        fields: profile.saved.fields,
        home: profile.home,
        gender,
      })
    : [];
  const genderWord = gender ? t(genderKey(gender)) : undefined;
  const needed = t("profile.needed.hint");
  const section = (id: SectionId): Row => {
    const items = sectionItems(id);
    const hint = SECTION_HINTS[id];
    return filled(
      t,
      {
        key: id,
        title: t(SECTION_TITLES[id]),
        needed: items.some(isNeeded) ? needed : undefined,
        hint: hint && t(hint),
        onPress: open(sectionPath(id)),
      },
      sectionProgress(items, profile.saved),
    );
  };
  // Every page of onboarding has its place here, so a new one cannot be left off.
  const rows: Readonly<Record<ProfilePage, Row | null>> = {
    name: section("name"),
    gender: filled(
      t,
      {
        key: "gender",
        title: t("profile.gender.title"),
        summary: genderWord,
        needed,
        onPress: open(GENDER_PATH),
      },
      genderWord ? GIVEN : undefined,
    ),
    height: section("height"),
    home: filled(
      t,
      {
        key: "place",
        title: t("profile.place.title"),
        summary: profile.home ? shownPlaceName(profile.home, locale) : undefined,
        needed,
        onPress: open("/profile/place"),
      },
      profile.home ? GIVEN : undefined,
    ),
    education: section("education"),
    languages: section("languages"),
    seeks: filled(
      t,
      { key: "seek", title: t("profile.seek.title"), needed, onPress: open(SEEK_PATH) },
      profile.completeness && seekProgress(profile.completeness.missing, profile.saved.fields),
    ),
    // What you seek holds these two as well.
    ages: null,
    intent: null,
    monogamy: section("monogamy"),
    religion: section("religion"),
    politics: section("politics"),
    kids: section("kids"),
    smoking: section("smoking"),
    drinking: section("drinking"),
    exercise: section("exercise"),
    pets: section("pets"),
    work: section("work"),
    hobbies: section("hobbies"),
    zodiac: section("zodiac"),
    photos: filled(
      t,
      {
        key: "photos",
        title: t("profile.section.photos.title"),
        needed,
        onPress: open("/photos"),
      },
      photos,
      // The photos are approved, not answered: their own words for a screen reader.
      photos && !isDone(photos) ? t("profile.progress.photos", photos) : undefined,
    ),
    prompts: section("prompts"),
    voice: {
      key: "voice",
      title: t("voice.row"),
      summary:
        voice === undefined
          ? undefined
          : voice === null
            ? t("voice.none")
            : voiceQuestion(t, voice.question),
      onPress: open(VOICE_PATH),
    },
    bio: section("bio"),
  };

  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScreenHeader title={t("profile.title")} backLabel={t("profile.back")}>
        {/* No photo in the corner here, where it would lead to this same screen (the maintainer, 01/01/2027). */}
        <Button
          variant="outline"
          size="icon"
          accessibilityLabel={t("profile.card.open")}
          onPress={open("/profile/card")}
        >
          <Icon as={Eye} />
        </Button>
      </ScreenHeader>
      <ScrollView contentContainerClassName="flex-grow gap-6 p-[20px]" alwaysBounceVertical={false}>
        {/* Said only while the card cannot be shown, with what it lacks (#239). */}
        {missing.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>{t("profile.completeness.title")}</CardTitle>
            </CardHeader>
            <CardContent className="gap-1">
              {missing.map((item) => (
                <Text key={item}>{completenessText(t, item, inSight?.waiting)}</Text>
              ))}
            </CardContent>
          </Card>
        )}

        {PARTS.map((part) => (
          <View key={part} className="gap-3">
            <Text variant="group" role="heading" aria-level="2">
              {t(PART_TITLES[part])}
            </Text>
            <RowGroup rows={PROFILE_PARTS[part].flatMap((page) => rows[page] ?? [])} />
          </View>
        ))}
        {/* An invitation only while something is left to ask (#239). */}
        {later.answered < later.total && (
          <RowGroup
            rows={[
              {
                key: "later",
                title: t("profile.later.open"),
                onPress: open(laterPath(FIRST_LATER_FIELD)),
              },
            ]}
          />
        )}
        {/* What the stars mean (#616). */}
        <NeededNote />
      </ScrollView>
    </SafeAreaView>
  );
}
