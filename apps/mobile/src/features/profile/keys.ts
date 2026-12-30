import { type AnyLocale, type PlainMessageKey, realLocale } from "@kuutti/i18n";
import {
  type DealBreakerField,
  type Gender,
  type GuildOption,
  guildName,
  type HomeSummary,
  type LikeAnchor,
  type LikedPart,
  type LikedVoice,
  PHOTOS_FOR_COMPLETENESS,
  type PlaceName,
  PROMPTS_FOR_COMPLETENESS,
  type PromptKey,
  type SharedField,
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

export const optionKey = (field: DealBreakerField, option: string): PlainMessageKey =>
  `profile.option.${field}.${option}` as PlainMessageKey;

/**
 * A guild in words (#677): a listed one by its own name, which is the same in
 * every language, and "Another guild" in the reader's.
 */
export const guildWords = (t: ReturnType<typeof useT>["t"], option: GuildOption): string =>
  guildName(option) ?? t("profile.guild.other");

/** An answer both people gave, in words (#463): a guild by its own name, any other in the reader's. */
const sharedWords = (
  t: ReturnType<typeof useT>["t"],
  field: SharedField,
  option: string,
): string =>
  field === "guild" ? guildWords(t, option as GuildOption) : t(optionKey(field, option));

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
      return t(`${said}.shared`, { option: sharedWords(t, part.field, part.option) });
    case "voice":
      return t(`${said}.voice`);
  }
}

/**
 * An answer as a deal-breaker names it, which is about somebody else (#551):
 * where the person's own words are in the first person ("En koskaan", "Yes,
 * living with me"), a filter has words of its own. The value stored is the same.
 */
export const filterOptionKey = (field: DealBreakerField, option: string): PlainMessageKey =>
  field === "hasKids" || field === "wantsKids" || (field === "smoking" && option === "never")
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
