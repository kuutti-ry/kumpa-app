import { type AnyLocale, type PlainMessageKey, realLocale } from "@kuutti/i18n";
import {
  BIO_MAX,
  type DealBreakerField,
  type Gender,
  type GuildOption,
  guildName,
  HOBBIES_MAX,
  type HomeSummary,
  type LikeAnchor,
  type LikedPart,
  type LikedVoice,
  PHOTOS_FOR_COMPLETENESS,
  type PlaceName,
  PROMPTS_FOR_COMPLETENESS,
  PROMPTS_MAX,
  type ProfileFieldKey,
  type PromptKey,
  type School,
  schoolName,
  VOICE_MAX_SECONDS,
} from "@kuutti/schema";
import type { useT } from "@/lib/locale";
import type { Lack } from "./lacks";

// The registry in packages/schema names fields, options and prompts by key;
// their texts are messages.yaml entries with the same key. ProfileScreen.test.tsx renders every one of them and fails on a
// text that is still a key, which keeps the catalogue and the registry equal.
// `distance` is a deal-breaker with no field of the registry (ADR-061 §7), and
// its options are the four bands, the words of a card's line as of the filter.

/** The gender word of the card (#150): the same word onboarding asks with. */
export const genderKey = (gender: Gender): PlainMessageKey =>
  `onboarding.gender.${gender}` as PlainMessageKey;

/** Whom one seeks, in the words of the seeks step (#146): one gender as the person wants to see it. */
export const seeksKey = (gender: Gender): PlainMessageKey =>
  `onboarding.seeks.${gender}` as PlainMessageKey;

export const fieldLabelKey = (field: DealBreakerField): PlainMessageKey =>
  `profile.field.${field}` as PlainMessageKey;

/** A question onboarding asks: a field of the registry, or a page of something else. */
export type Asked =
  ProfileFieldKey | "name" | "gender" | "home" | "seeks" | "ages" | "prompts" | "voice" | "bio";

/**
 * The line under a question (#958; the maintainer, 01/01/2027): how to fill in
 * the answer, from the side of whoever answers, and never why Kumpa asks. One
 * for each question, the same before the bank, after it and in the profile.
 * Its numbers come from the contract, not from the text. The photos' is the
 * walk's own, which alone knows how many a phone holds.
 */
export function captionOf(t: ReturnType<typeof useT>["t"], asked: Asked): string {
  switch (asked) {
    case "prompts":
      return t("profile.caption.prompts", { min: PROMPTS_FOR_COMPLETENESS, max: PROMPTS_MAX });
    case "voice":
      return t("profile.caption.voice", { seconds: VOICE_MAX_SECONDS });
    case "bio":
      return t("profile.caption.bio", { max: BIO_MAX });
    case "hobbies":
      return t("profile.caption.hobbies", { max: HOBBIES_MAX });
    default:
      return t(`profile.caption.${asked}` as PlainMessageKey);
  }
}

export const optionKey = (field: DealBreakerField, option: string): PlainMessageKey =>
  `profile.option.${field}.${option}` as PlainMessageKey;

/**
 * An answer in words: in the reader's language, but for what has a name of its
 * own, the same in every language: a guild (#677) and a vocational school
 * (#958).
 */
export function optionWords(
  t: ReturnType<typeof useT>["t"],
  field: ProfileFieldKey,
  option: string,
): string {
  if (field === "guild") return guildName(option as GuildOption) ?? t("profile.guild.other");
  if (field === "university") {
    return schoolName(option as School) ?? t(optionKey(field, option));
  }
  return t(optionKey(field, option));
}

/**
 * The part of a card a like named, in the words of where it is said (#463,
 * ADR-077): the one being liked, on a liked-you card, or in a conversation,
 * by either side. A photo is said without its place, which the card may have
 * changed since, and the voice answer (ADR-086) without its question: there is
 * one.
 */
export function partWords(
  t: ReturnType<typeof useT>["t"],
  said: "queue.anchor" | "queue.likedYour" | "chat.anchor.mine" | "chat.anchor.theirs",
  part: LikeAnchor | LikedPart | LikedVoice,
): string {
  switch (part.kind) {
    case "photo":
      return t(`${said}.photo`);
    case "prompt":
      return t(`${said}.prompt`, { prompt: t(promptKey(part.prompt)) });
    case "bio":
      return t(`${said}.bio`);
    case "shared":
      return t(`${said}.shared`, { option: optionWords(t, part.field, part.option) });
    case "voice":
      return t(`${said}.voice`);
  }
}

/** The deal-breakers that do not ask what the question of their field asks (#958): one does not filter by other nicotine but by vaping. */
const FILTER_TITLES: readonly DealBreakerField[] = ["nicotine", "politics"];

/** A deal-breaker's name, among the filters and wherever one is spoken of. */
export const filterLabelKey = (field: DealBreakerField): PlainMessageKey =>
  FILTER_TITLES.includes(field)
    ? (`profile.filterField.${field}` as PlainMessageKey)
    : fieldLabelKey(field);

/** Single answers a filter words anew, in fields whose others it takes as they are. */
const FILTER_WORDS: readonly string[] = [
  "smoking.never",
  "nicotine.not_vaping",
  "drugsAttitude.not_ok",
  "drugsAttitude.not_for_me",
];

/**
 * An answer as a deal-breaker names it, which is about somebody else (#551):
 * where the person's own words are in the first person ("En koskaan", "Yes,
 * living with me"), a filter has words of its own. The value stored is the same.
 */
export const filterOptionKey = (field: DealBreakerField, option: string): PlainMessageKey =>
  field === "hasKids" || field === "wantsKids" || FILTER_WORDS.includes(`${field}.${option}`)
    ? (`profile.filterOption.${field}.${option}` as PlainMessageKey)
    : optionKey(field, option);

export const promptKey = (key: PromptKey): PlainMessageKey =>
  `profile.prompt.${key}` as PlainMessageKey;

/**
 * A place's name in the reader's language (ADR-061 §3): the list has Finnish
 * and Swedish, English reads Finnish, and Stadi is Finnish here, a place's
 * name being no joke. Always on a line of its own or after a colon: no
 * sentence is built around it (TD-17).
 */
export const placeName = (place: PlaceName, locale: AnyLocale): string =>
  realLocale(locale) === "sv" ? place.sv : place.fi;

/** What the person's own card says of their home: the area where they chose it, else the town. */
export const shownPlaceName = (home: HomeSummary, locale: AnyLocale): string =>
  placeName(home.showArea && home.area ? home.area : home.town, locale);

/**
 * What is missing, in words; the thresholds come from the contract, not from
 * the text. Photos enough for the card once their review is over are said to be
 * in review: there is nothing left for the person to add.
 */
export function completenessText(
  t: ReturnType<typeof useT>["t"],
  item: Lack,
  photosWaiting = false,
): string {
  switch (item) {
    case "photos":
      return photosWaiting
        ? t("profile.completeness.photosInReview")
        : t("profile.completeness.photos", { min: PHOTOS_FOR_COMPLETENESS });
    case "prompts":
      return t("profile.completeness.prompts", { min: PROMPTS_FOR_COMPLETENESS });
    default:
      return t(`profile.completeness.${item}`);
  }
}
