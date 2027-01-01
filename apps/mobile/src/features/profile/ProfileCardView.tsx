import { formatHeight, type PlainMessageKey, voiceQuestion } from "@kuutti/i18n";
import {
  addsToGender,
  type DistanceBand,
  HOBBY_GROUPS,
  type HobbyGroup,
  type LikeAnchor,
  NOT_TOLD,
  PROFILE_FIELDS,
  type ProfileCard,
  type ProfileFieldKey,
  type SharedField,
  saysNonBinary,
  UNIVERSITY_ABROAD,
} from "@kuutti/schema";
import { Image } from "expo-image";
import Check from "lucide-react-native/icons/check";
import { type ReactNode, type Ref, useState } from "react";
import { type AccessibilityActionEvent, Pressable, View, type ViewStyle } from "react-native";
import { useInSight } from "@/components/InSight";
import { CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text, TextClassContext } from "@/components/ui/text";
import {
  captionKey,
  type OnRefused,
  PhotoDescriptionText,
  PhotoImage,
  VoicePlayer,
} from "@/features/media";
import { SafetyActions } from "@/features/safety";
import { useT } from "@/lib/locale";
import { usePhotoDescriptionText } from "@/lib/photo-descriptions";
import { cn } from "@/lib/utils";
import {
  DECORATIVE,
  focusOnMount,
  hitSlopFor,
  MINIMUM_TARGET,
  TOUCH_TARGET,
  UNSPOKEN,
} from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";
import { FIELD_ICONS, HOBBY_GROUP_ICONS } from "./fieldIcons";
import { OptionGlyph, optionGlyph } from "./glyphs";
import { fieldLabelKey, genderKey, optionKey, optionWords, placeName, promptKey } from "./keys";

/** The card's own accessibility action, by name; its label is the heard one. */
const SAFETY_ACTION = "blockOrReport";

/**
 * The answers the card shows as chips after its first photo (#644, the
 * maintainer's of 07/11/2026): what the person is here for and the five people
 * care enough about to filter on. Named here and not read from the
 * deal-breakers: a religion, the parties and the views on drug use take one too
 * (#960, #958), and each keeps its place, the beliefs at the card's end since
 * they are sensitive and nobody's first fact. The height is under the name,
 * between the home and the gender (the maintainer, 01/01/2027).
 */
const KEY_FACTS: readonly ProfileFieldKey[] = [
  "intent",
  "monogamy",
  "hasKids",
  "wantsKids",
  "smoking",
  "languages",
];

/** What can be shared (#150), and so named by a like (#463). */
const SHARED_FIELDS: readonly ProfileFieldKey[] = ["hobbies", "languages", "university", "guild"];
const isShared = (key: ProfileFieldKey): key is SharedField => SHARED_FIELDS.includes(key);

/** The same part of a card, or none for none: a pick's second tap takes it back (#463). */
function samePart(a: LikeAnchor | null, b: LikeAnchor): boolean {
  if (a === null || a.kind !== b.kind) return false;
  switch (b.kind) {
    case "photo":
      return a.kind === "photo" && a.photoId === b.photoId;
    case "prompt":
      return a.kind === "prompt" && a.prompt === b.prompt;
    case "bio":
      return true;
    case "shared":
      return a.kind === "shared" && a.field === b.field && a.option === b.option;
    case "voice":
      return a.kind === "voice" && a.voiceId === b.voiceId;
  }
}

/**
 * The part a like will name and how a tap picks it (#463, ADR-077): a photo,
 * an answered prompt, the bio, an answer both people gave or the voice answer
 * (ADR-086). Only the queue passes it, on a card that can still be liked.
 */
export type Picking = {
  anchor: LikeAnchor | null;
  onPick: (anchor: LikeAnchor | null) => void;
};

/** A part's tap: picked, or taken back when it was the one. */
type PartPress = { picked: boolean; onPress: () => void };

/**
 * The rest of a card's answers under four headings of the card's own (#644), in
 * the card's order: the key facts stand above, and the words for one's gender in the
 * header. The level of education, once its owner shows it, stands before the
 * school (#958).
 * The profile's list has a row for each page of onboarding (#912), which over
 * two or three chips each would be more headings than answers.
 */
const LAST = "beliefs";
const REST: readonly { id: string; title: PlainMessageKey; fields: readonly ProfileFieldKey[] }[] =
  [
    {
      id: "work",
      title: "profile.card.work",
      fields: ["status", "field", "occupationTitle", "education", "university", "guild"],
    },
    { id: "hobbies", title: "profile.field.hobbies", fields: ["hobbies"] },
    {
      id: "lifestyle",
      title: "onboarding.about.lifestyle",
      fields: ["nicotine", "exercise", "pets"],
    },
    {
      id: LAST,
      title: "profile.card.beliefs",
      fields: ["politics", "religion", "zodiac"],
    },
  ];

/** Two lists as one, each in its own order and spread over the other's length, the first list's ahead where they meet. */
function evenly<T>(one: readonly T[], other: readonly T[]): T[] {
  const placed = (list: readonly T[]) =>
    list.map((item, i) => ({ item, at: (i + 0.5) / list.length }));
  return [...placed(one), ...placed(other)].sort((a, b) => a.at - b.at).map(({ item }) => item);
}

/** Each hobby's group, whose icon stands before the hobby on its chip. */
const HOBBY_GROUP_OF: ReadonlyMap<string, HobbyGroup> = new Map(
  (Object.entries(HOBBY_GROUPS) as [HobbyGroup, readonly string[]][]).flatMap(([group, hobbies]) =>
    hobbies.map((hobby) => [hobby, group] as const),
  ),
);

/**
 * One answer as a chip (#644): the person's own words, as the field's own
 * screen offered them, and how a screen reader hears it, which the icon
 * before the words cannot say.
 */
type Chip = {
  id: string;
  field: ProfileFieldKey;
  option: string | null;
  text: string;
  /** Both the viewer and the subject answered it (#150): outlined and in bold, never a colour alone. */
  shared: boolean;
  /** What a like names when this chip is picked (#463): a shared answer's alone. */
  part: LikeAnchor | null;
  heard: string;
};
type Unheard = Omit<Chip, "heard">;
/** One of the words under the name, and how it is heard where that is more than it says. */
type HeaderWord = { text: string; heard?: string };

/**
 * A card as others see it (#47, #150), one scroll the way Hinge has it (the
 * maintainer's of 26/11/2026, after the two depths of #644): the name with the
 * age, then the name of the home and, in a queue, how far it is in words (ADR-061
 * §3, §5), the height, and the gender with the person's own words for it after it,
 * or in its place where one of them says it (`saysNonBinary`), on one line
 * with no kilometres and no meaning in a colour; the first photo; the key
 * facts as chips; then the voice answer (ADR-086 §2) and the bio, which nobody
 * has to give and which say the most, and under them the prompts and the other
 * answers in turn, each group under its heading, the beliefs last. The further
 * photos stand between them at even distances (the maintainer, 01/01/2027). Nothing
 * is tapped through: the card is read by scrolling, and a new card starts at
 * its top. Only the hobbies past five wait behind "+n more" (the maintainer,
 * 01/01/2027), with those both people have always first.
 *
 * A chip is an answer in the person's own words with the field's icon before
 * it, or the option's own glyph (#213), Hinge's way ("<cigarette> Never"),
 * the maintainer's call: the icon is decorative, so a field's first chip is
 * heard with its question ("Smoking: Never"). An answer both people gave is
 * outlined and in bold, heard as shared, never a count or a score (ADR-009 §7);
 * the words "you too" went for reading like "me too".
 *
 * A photo is asked for when it first comes into sight on the screen, never
 * before (rules/mobile.md Images: prefetch counts as exposure), its blurhash
 * standing in until then, and stays once it has: at most one card-size URL per
 * photo while the card is on the screen (ADR-008, ADR-041 §1). The screen's
 * scroll tells the card when it moves (`useSightScroll`). Each photo carries
 * its caption inside its frame and the description under it, and is heard with
 * its place.
 *
 * In the queue, a like may name one part of the card (#463, ADR-077): with
 * `picking`, each photo, answered prompt, the bio and each shared answer is a
 * button that picks it, outlined in the ink with a check and the words "In
 * your like", heard as selected; the picked one tapped again is no longer
 * picked. Without it the card is read only, as everywhere else.
 *
 * Someone else's card carries "Block or report" (#84, ADR-030 §11): an icon
 * button beside the name, and the same as an accessibility action on the
 * name. Only a screen that passes `onGone` shows it, so the owner's preview
 * never does. Its report may name one of the card's photos (#476), each
 * named as the card names it.
 */
export function ProfileCardView({
  card,
  distance,
  onRefused,
  onGone,
  picking,
  action,
}: {
  card: ProfileCard;
  /** What the queue offers on the first photo's corner, the shooting star; none elsewhere. */
  action?: ReactNode;
  /** The queue's pick of the part a like names (#463); none elsewhere. */
  picking?: Picking;
  /** How far the person lives, as their queue entry froze it (ADR-061 §5); a card outside a queue has none. */
  distance?: DistanceBand | null;
  /** A photo URL the API refused (#52 budget or another code): the screen says so instead of a silent placeholder. */
  onRefused?: OnRefused;
  /** Someone else's card: the person blocked or reported them, and the screen takes the card away. */
  onGone?: (accountId: string) => void;
}) {
  const { t, locale } = useT();
  const [safetyOpen, setSafetyOpen] = useState(false);
  const described = usePhotoDescriptionText();
  const total = card.photos.length;
  /** A photo's place on the card and the owner's line, as the report step shows it (#476). */
  const photoText = (photo: ProfileCard["photos"][number], position: number) =>
    photo.caption
      ? t("profile.card.photoLabelCaption", {
          position,
          total,
          caption: t(captionKey(photo.caption)),
        })
      : t("profile.card.photoLabel", { position, total });
  // A photo's label says its caption too (#296), so a screen reader hears the
  // owner's line with the picture, and then what the check saw in it.
  const photoLabel = (photo: ProfileCard["photos"][number], position: number) =>
    described.label(photoText(photo, position), photo.description);
  /** A part's tap, where the card picks; a second tap of the picked one takes it back. */
  const press = (part: LikeAnchor | null): PartPress | undefined => {
    if (!picking || !part) return undefined;
    const picked = samePart(picking.anchor, part);
    return { picked, onPress: () => picking.onPick(picked ? null : part) };
  };
  const fields = card.fields as Record<string, unknown>;
  const cm = card.fields.height === undefined ? null : formatHeight(locale, card.fields.height);
  /** A number alone does not say of what, so it is heard with its question, as a chip is. */
  const height = cm && {
    text: cm,
    heard: t("profile.card.fact", { question: t(fieldLabelKey("height")), answer: cm }),
  };
  // An API from before 01/01/2027 still sends "Just non-binary", which adds nothing.
  const genderWords = (card.fields.identityLabel ?? []).filter(addsToGender);
  /**
   * The header's one line (#644): each word its own text, heard on its own. What
   * every card has in one form comes first, and the gender, which may be many
   * words, last, so the line starts the same way from card to card (the
   * maintainer, 01/01/2027).
   */
  const line: HeaderWord[] = [
    card.place ? placeName(card.place, locale) : null,
    distance ? t(optionKey("distance", distance)) : null,
    height,
    card.gender && !genderWords.some(saysNonBinary) ? t(genderKey(card.gender)) : null,
    ...genderWords.map((option) => t(optionKey("identityLabel", option))),
  ].flatMap((word) => (word === null ? [] : [typeof word === "string" ? { text: word } : word]));

  /** One answer as the card says it; null for a hobby outside the list that its owner did not name. */
  const textOf = (key: ProfileFieldKey, option: string): string | null => {
    // A school abroad by the name the person typed, if they did (#960), and their own hobby the same way (#958).
    if (option === UNIVERSITY_ABROAD && card.fields.universityAbroad) {
      return card.fields.universityAbroad;
    }
    if (key === "hobbies" && option === "other") return card.fields.hobbyOther ?? null;
    // "None of these" answers a list, which a chip does not show.
    if (key === "nicotine" && option === "none") return t("profile.cardOption.nicotine.none");
    // A refusal names its question, which the other answers say by themselves.
    if (option === NOT_TOLD) {
      return t("profile.card.fact", {
        question: t(fieldLabelKey(key)),
        answer: optionWords(t, key, option),
      });
    }
    return optionWords(t, key, option);
  };
  /** A field's answers as chips, one an option; none for what the card never shows (a setting). */
  const chipsOf = (key: ProfileFieldKey): Unheard[] => {
    const value = fields[key];
    const spec = PROFILE_FIELDS[key];
    if (value === undefined || spec.kind === "flag") return [];
    const answers: { option: string | null; text: string }[] =
      spec.kind === "text"
        ? [{ option: null, text: String(value) }]
        : (Array.isArray(value) ? value : [value]).flatMap((option) => {
            const text = textOf(key, String(option));
            return text === null ? [] : [{ option: String(option), text }];
          });
    // "Another guild" of two schools is one chip: the card does not say whose (#677).
    const once =
      key === "guild"
        ? answers.filter((a, i) => answers.findIndex((b) => b.text === a.text) === i)
        : answers;
    const shared: readonly string[] =
      key === "hobbies" || key === "languages" || key === "university" || key === "guild"
        ? card.shared[key]
        : [];
    const chips = once.map((answer) => {
      const both = answer.option !== null && shared.includes(answer.option);
      return {
        ...answer,
        id: `${key}.${answer.option ?? "value"}`,
        field: key,
        shared: both,
        part:
          both && answer.option !== null && isShared(key)
            ? ({ kind: "shared", field: key, option: answer.option } as const)
            : null,
      };
    });
    // What both do comes first, then the rest, each in the order its owner gave.
    return key === "hobbies"
      ? [...chips.filter((chip) => chip.shared), ...chips.filter((chip) => !chip.shared)]
      : chips;
  };
  /**
   * How each chip is heard: a field's first chip of its own names its question,
   * which the icon says only to the eye.
   */
  const heardAll = (chips: readonly Unheard[]): Chip[] => {
    const asked = new Set<ProfileFieldKey>();
    return chips.map((chip) => {
      const answer = chip.shared ? t("profile.card.shared", { option: chip.text }) : chip.text;
      const first = !asked.has(chip.field);
      asked.add(chip.field);
      return {
        ...chip,
        // A refusal has named its question already.
        heard:
          first && chip.option !== NOT_TOLD
            ? t("profile.card.fact", { question: t(fieldLabelKey(chip.field)), answer })
            : answer,
      };
    });
  };
  const keyChips = heardAll(KEY_FACTS.flatMap(chipsOf));
  const sections = REST.map(({ id, title, fields }) => ({
    id,
    title,
    chips: heardAll(fields.flatMap(chipsOf)),
  })).filter((section) => section.chips.length > 0);
  const { bio } = card;
  const panel = "gap-2 rounded-[16px] border-2 border-solid border-stroke bg-card p-[14px]";
  const prompt = (answer: ProfileCard["prompts"][number]) => (
    <Prompt
      key={answer.key}
      answer={answer}
      className={panel}
      press={press({ kind: "prompt", prompt: answer.key })}
    />
  );
  const bioPress = press({ kind: "bio" });
  const { voice } = card;
  /** What took the person most to give, and nobody had to: their voice, then their own words. */
  const own: ReactNode[] = [
    ...(voice
      ? [
          <Voice
            // Another recording is another player: the one before stops with its card.
            key={`voice-${voice.id}`}
            voice={voice}
            className={panel}
            press={press({ kind: "voice", voiceId: voice.id })}
          />,
        ]
      : []),
    ...(bio
      ? [
          bioPress ? (
            <Part key="bio" press={bioPress} label={bio} className={panel} testID="card-bio">
              <Text>{bio}</Text>
            </Part>
          ) : (
            <Text key="bio" className={panel}>
              {bio}
            </Text>
          ),
        ]
      : []),
  ];
  const photoAt = (at: number) => {
    const photo = card.photos[at];
    if (!photo) return null;
    const under = described.under(photo.description);
    const label = photoLabel(photo, at + 1);
    const photoPress = press({ kind: "photo", photoId: photo.id });
    const shown = (
      <CardPhoto
        photo={photo}
        label={label}
        caption={photo.caption ? t(captionKey(photo.caption)) : null}
        onRefused={onRefused}
        className={cn(
          "overflow-hidden rounded-[16px] border-2 border-solid border-stroke bg-card",
          photoPress?.picked && "border-4 border-stroke",
        )}
      />
    );
    return (
      <View key={photo.id} className="gap-1.5">
        {photoPress ? (
          <Part press={photoPress} label={label} testID={`card-pick-photo-${photo.id}`} over>
            {shown}
          </Part>
        ) : (
          shown
        )}
        {under ? <PhotoDescriptionText text={under} /> : null}
        {/* On the corner of the photo's outline, up into the gap over it and no further,
            so it covers none of the words there; the picked mark has the other corner. */}
        {at === 0 && action && (
          <View pointerEvents="box-none" className="absolute -right-[10px] -top-[14px]">
            {action}
          </View>
        )}
      </View>
    );
  };
  const answers = (section: (typeof sections)[number]) => (
    <View key={section.id} className="gap-2">
      <Text variant="small" role="heading">
        {t(section.title)}
      </Text>
      {section.id === "hobbies" ? (
        // The next person's card starts with theirs closed.
        <Hobbies key={card.accountId} chips={section.chips} press={press} />
      ) : (
        <Chips chips={section.chips} press={press} />
      )}
    </View>
  );
  // The first photo and the key facts, then everything else with the further
  // photos spread evenly over it, so that no stretch of the card is photos
  // alone or answers alone. A card with no voice and no bio begins with a prompt.
  const prompts = card.prompts.map(prompt);
  const first = own.length > 0 ? own : prompts.splice(0, 1);
  const blocks = [
    ...first,
    ...evenly(sections.filter(({ id }) => id !== LAST).map(answers), prompts),
    ...sections.filter(({ id }) => id === LAST).map(answers),
  ];
  const stream: ReactNode[] = [photoAt(0)];
  if (keyChips.length > 0) stream.push(<Chips key="facts" chips={keyChips} press={press} />);
  let at = 1;
  for (let done = 0; done <= blocks.length; done += 1) {
    for (; at < total && Math.round((at * blocks.length) / total) === done; at += 1) {
      stream.push(photoAt(at));
    }
    stream.push(blocks[done] ?? null);
  }

  // The name with Block or report beside it, and the line close under both (#644).
  const title = (
    <View className="gap-[2px]">
      <View className="flex-row items-start gap-2">
        {/* The age in the title, as visible as the name: every account is bank-verified,
            so the card does not say so (#239). */}
        <CardTitle
          className={cn("flex-1", POSTER_TITLE)}
          {...(onGone && {
            // A screen reader reaches block or report from the name too.
            accessibilityActions: [{ name: SAFETY_ACTION, label: t("safety.actions.title") }],
            onAccessibilityAction: (event: AccessibilityActionEvent) => {
              if (event.nativeEvent.actionName === SAFETY_ACTION) setSafetyOpen(true);
            },
          })}
        >
          {card.displayName === ""
            ? // One's own card before it has a name (#922): nobody else is shown one.
              String(card.age.years)
            : t("profile.card.nameAge", { name: card.displayName, years: card.age.years })}
        </CardTitle>
        {onGone && (
          <SafetyActions
            accountId={card.accountId}
            // The report may name one of these (#476): named as here, in the variant
            // painted here, so the phone's cache has each the card showed and nothing
            // is signed again; one never shown is its blurhash.
            photos={card.photos.map((photo, at) => ({
              id: photo.id,
              variant: "card",
              blurhash: photo.blurhash,
              label: photoLabel(photo, at + 1),
              text: photoText(photo, at + 1),
            }))}
            voiceId={voice?.id}
            open={safetyOpen}
            onOpenChange={setSafetyOpen}
            onGone={onGone}
          />
        )}
      </View>
      {/* Under the buttons too, so that a long one has the whole width. */}
      {line.length > 0 && <HeaderLine words={line} />}
    </View>
  );

  // Kumpa's poster (the HS design): the name, large, then the first photo at the
  // screen's edges where the screen asks for it, and the rest, with no card
  // around them. The design draws the name under the photo; on a phone the
  // queue's floating buttons would cover it there, so it keeps the card's
  // order, name and line on top, in view without a scroll (#644).
  return (
    <View className="gap-4">
      {title}
      {stream}
    </View>
  );
}

/** One prompt and its answer, the answer in the person's own words; a part a like may name. */
function Prompt({
  answer,
  className,
  press,
}: {
  answer: ProfileCard["prompts"][number];
  className: string;
  press?: PartPress;
}) {
  const { t } = useT();
  const question = t(promptKey(answer.key));
  const inner = (
    <>
      <Text variant="small">{question}</Text>
      <Text>{answer.answer}</Text>
    </>
  );
  if (!press) return <View className={className}>{inner}</View>;
  return (
    <Part
      press={press}
      label={t("profile.card.part.prompt", { prompt: question, answer: answer.answer })}
      className={className}
      testID={`card-prompt-${answer.key}`}
    >
      {inner}
    </Part>
  );
}

/**
 * The question answered aloud (ADR-086): the question over the player, and
 * nothing written beside it, as the designers draw it. Playing it and naming it
 * in a like are two presses: the question is the part a like names, the round
 * button plays.
 */
function Voice({
  voice,
  className,
  press,
}: {
  voice: NonNullable<ProfileCard["voice"]>;
  className: string;
  press?: PartPress;
}) {
  const { t } = useT();
  const question = voiceQuestion(t, voice.question);
  const asked = <Text variant="small">{question}</Text>;
  const player = <VoicePlayer id={voice.id} durationMs={voice.durationMs} question={question} />;
  if (!press) {
    return (
      <View className={className} testID="card-voice">
        {asked}
        {player}
      </View>
    );
  }
  // The question's press takes the frame's own room in, so that it is wide
  // enough for a finger and its words stand where the other cards' do.
  return (
    <View
      className={cn(className, "gap-0 p-0", press.picked && "border-4 border-stroke")}
      testID="card-voice"
    >
      <Part
        press={press}
        label={t("profile.card.part.prompt", { prompt: question, answer: t("voice.row") })}
        className="gap-2 px-[14px] pb-2 pt-[14px]"
        testID="card-pick-voice"
        framed
      >
        {asked}
      </Part>
      <View className="px-[14px] pb-[14px]">{player}</View>
    </View>
  );
}

/**
 * A part of the card a like may name (#463): a button heard by its own words,
 * as selected once picked, outlined in the ink with a check and "In your
 * like", so the pick never rests on a colour. A photo draws its own outline
 * and takes the mark over its top corner.
 */
function Part({
  press,
  label,
  className,
  testID,
  over = false,
  framed = false,
  children,
}: {
  press: PartPress;
  label: string;
  className?: string;
  testID: string;
  /** The mark over the part (a photo's corner), not above its words. */
  over?: boolean;
  /** The part stands in a frame that draws the outline itself: the voice answer's. */
  framed?: boolean;
  children: ReactNode;
}) {
  const { t } = useT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={t("profile.card.part.hint")}
      accessibilityState={{ selected: press.picked }}
      onPress={press.onPress}
      testID={testID}
      style={MINIMUM_TARGET}
      className={cn(className, !over && !framed && press.picked && "border-4 border-stroke")}
    >
      {press.picked && !over && <PickedMark />}
      {children}
      {press.picked && over && <PickedMark className="absolute left-3 top-3" />}
    </Pressable>
  );
}

/** "In your like", with a check: the words and the shape of a pick (#463). */
function PickedMark({ className }: { className?: string }) {
  const { t } = useT();
  return (
    <View
      testID="part-picked"
      className={cn(
        "flex-row items-center gap-1.5 self-start rounded-full border-2 border-stroke bg-background px-3 py-1",
        className,
      )}
    >
      <Icon as={Check} size={16} className="shrink-0" />
      <Text variant="small">{t("profile.card.part.picked")}</Text>
    </View>
  );
}

/**
 * One of the card's photos in its frame: its blurhash until it comes into
 * sight, then the photo itself, asked for then and kept (ADR-008). Heard as an
 * image with its place on the card either way. The owner's line (#296) stands
 * under the picture, inside the same frame (the maintainer, 28/12/2026), and
 * is for the eye: the photo's label already says it to a screen reader, so it
 * is heard once, with the picture.
 */
function CardPhoto({
  photo,
  label,
  caption,
  onRefused,
  className,
}: {
  photo: ProfileCard["photos"][number];
  label: string;
  /** The owner's line in the viewer's language; null for a photo without one. */
  caption: string | null;
  onRefused?: OnRefused;
  className?: string;
}) {
  const { ref, onLayout, inSight } = useInSight();
  const fill = { width: "100%", height: "100%" } as const;
  return (
    <View className={className} testID={`photo-frame-${photo.id}`}>
      <View ref={ref} onLayout={onLayout} style={PHOTO_SHAPE} testID={`card-photo-${photo.id}`}>
        {inSight ? (
          <PhotoImage
            id={photo.id}
            variant="card"
            blurhash={photo.blurhash}
            accessibilityLabel={label}
            style={fill}
            onRefused={onRefused}
          />
        ) : (
          <Image
            source={null}
            placeholder={{ blurhash: photo.blurhash }}
            placeholderContentFit="cover"
            style={fill}
            accessible
            accessibilityRole="image"
            accessibilityLabel={label}
          />
        )}
      </View>
      {caption && (
        <Text className="px-[14px] py-[10px]" {...UNSPOKEN}>
          {caption}
        </Text>
      )}
    </View>
  );
}

const PHOTO_SHAPE: ViewStyle = { width: "100%", aspectRatio: 3 / 4 };
// The type scale's display, a hair under 46 as there (tailwind.config.js).
const POSTER_TITLE = "font-heading text-[40px] leading-[45.99px]";
const POSTER_TONES = ["bg-chip-1", "bg-chip-2", "bg-chip-3"] as const;

/**
 * The header's words on one line (#644), apart by a drawn dot that is no
 * text: the home, the band, the height, the gender, the person's own words for it.
 * Each stays a text of its own and no sentence is built around the place's name (TD-17).
 * A dot stands in the room before its word, and where the line wraps that room
 * is outside the edge and cut off, so that no line begins or ends with a dot.
 */
function HeaderLine({ words }: { words: readonly HeaderWord[] }) {
  return (
    <View testID="card-line" className="overflow-hidden">
      <View className="-ml-[18px] flex-row flex-wrap">
        {words.map(({ text, heard }, at) => (
          <View key={text} className="max-w-full flex-row items-center pl-[18px]">
            {at > 0 && (
              <View
                testID="card-line-dot"
                className="absolute left-[7px] h-[4px] w-[4px] rounded-full bg-muted-foreground"
                {...DECORATIVE}
              />
            )}
            <Text variant="muted" className="shrink" accessibilityLabel={heard}>
              {text}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** How many hobbies a card shows before "+n more" (the maintainer, 01/01/2027). */
const HOBBIES_IN_SIGHT = 5;

/**
 * The hobbies, of which a person may have ten: five, and the rest at a
 * tap. The number counts all that wait and never the shared ones, which would
 * read as a score (ADR-009 §7). The tap takes a screen reader on to the first
 * it brought, as "Show more" does in a list of options.
 */
function Hobbies({
  chips,
  press,
}: {
  chips: readonly Chip[];
  press: (part: LikeAnchor | null) => PartPress | undefined;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  const [all, setAll] = useState(false);
  const hobbies = chips.length - HOBBIES_IN_SIGHT;
  if (all || hobbies <= 0) {
    return <Chips chips={chips} press={press} focusAt={all ? HOBBIES_IN_SIGHT : undefined} />;
  }
  return (
    <Chips chips={chips.slice(0, HOBBIES_IN_SIGHT)} press={press}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("profile.card.moreHobbies.label", { hobbies })}
        onPress={() => {
          tap();
          setAll(true);
        }}
        testID="card-more-hobbies"
        style={{ minHeight: CHIP_HEIGHT, minWidth: TOUCH_TARGET }}
        hitSlop={hitSlopFor(TOUCH_TARGET, CHIP_HEIGHT)}
        className="justify-center px-[12px]"
      >
        <Text className="underline">{t("profile.card.moreHobbies", { hobbies })}</Text>
      </Pressable>
    </Chips>
  );
}

/** Chips that wrap onto as many lines as they need, never a sideways scroll (#644). */
function Chips({
  chips,
  press,
  focusAt,
  children,
}: {
  chips: readonly Chip[];
  press: (part: LikeAnchor | null) => PartPress | undefined;
  /** The chip a screen reader goes on to as it comes. */
  focusAt?: number;
  /** What stands after them. */
  children?: ReactNode;
}) {
  return (
    <View className="flex-row flex-wrap gap-2">
      {chips.map((chip, at) => (
        <FactChip
          key={chip.id}
          chip={chip}
          tone={POSTER_TONES[at % 3] ?? "bg-chip-1"}
          press={press(chip.part)}
          ref={at === focusAt ? focusOnMount : undefined}
        />
      ))}
      {children}
    </View>
  );
}

/** A chip's least height, which its hitSlop takes to the 44 pt target when it is a button. */
const CHIP_HEIGHT = 32;

/**
 * One answer: the option's glyph where it has one (#213), a hobby's group
 * icon, else the field's where it has one, then the words. A shared answer is
 * outlined and in bold, so the meaning never rests on the colour (CLAUDE.md
 * Accessibility), and the chip is heard as one element.
 */
function FactChip({
  chip,
  tone,
  press,
  ref,
}: {
  chip: Chip;
  tone: string;
  press?: PartPress;
  ref?: Ref<View>;
}) {
  const { t } = useT();
  const group =
    chip.field === "hobbies" && chip.option ? HOBBY_GROUP_OF.get(chip.option) : undefined;
  const icon = group ? HOBBY_GROUP_ICONS[group] : FIELD_ICONS[chip.field];
  const inner = (
    <>
      {chip.option !== null && optionGlyph(chip.field, chip.option) !== null ? (
        // What can be shared (hobbies, languages, a school, a guild) has no glyph.
        <OptionGlyph field={chip.field} option={chip.option} className="h-4 w-4 text-foreground" />
      ) : (
        // The icon keeps its size beside a name that wraps, a guild's (#677); a browser would squeeze it.
        icon && (
          <Icon
            as={icon}
            size={16}
            className="shrink-0"
            testID={group ? `hobby-group-icon-${group}` : `field-icon-${chip.field}`}
          />
        )
      )}
      <Text className="shrink">{chip.text}</Text>
      {/* A picked chip's check, after its words: the line over the buttons says the rest. */}
      {press?.picked && <Icon as={Check} size={16} className="shrink-0" testID="part-picked" />}
    </>
  );
  const className = cn(
    // A pill while its words fit a line or two. A full pill's curve would cross the words of a
    // name on three lines at the largest text, a guild's (#677), so the corner stops here.
    "max-w-full flex-row items-center gap-[6px] rounded-[20px] border-2 border-solid px-[12px] py-[5px]",
    // Kumpa's pastels, in turn. A shared one is in bold and takes the ink's
    // outline, which stays where the high-contrast sets' fill is their
    // background: there the bold and the outline tell it, still a chip.
    tone,
    chip.shared ? "border-stroke" : "border-transparent",
    // Picked for a like (#463): the ink's outline at its thickest, with the check.
    press?.picked && "border-4 border-stroke",
  );
  const content = chip.shared ? (
    // On a pastel, a shared chip's words are the ink, as every chip's are.
    <TextClassContext.Provider value="font-semibold text-foreground">
      {inner}
    </TextClassContext.Provider>
  ) : (
    inner
  );
  if (press) {
    return (
      <Pressable
        ref={ref}
        accessibilityRole="button"
        accessibilityLabel={chip.heard}
        accessibilityHint={t("profile.card.part.hint")}
        accessibilityState={{ selected: press.picked }}
        onPress={press.onPress}
        testID={`chip-${chip.id}`}
        style={{ minHeight: CHIP_HEIGHT, minWidth: TOUCH_TARGET }}
        hitSlop={hitSlopFor(TOUCH_TARGET, CHIP_HEIGHT)}
        className={className}
      >
        {content}
      </Pressable>
    );
  }
  return (
    <View
      ref={ref}
      accessible
      accessibilityLabel={chip.heard}
      testID={`chip-${chip.id}`}
      className={className}
    >
      {content}
    </View>
  );
}
