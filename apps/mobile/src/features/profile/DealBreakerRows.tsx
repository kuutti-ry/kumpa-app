import {
  DealBreakerField,
  type DealBreakersResponse,
  dealBreakerOptions,
  LATER_FIELD_ORDER,
  type ProfileFields,
  type StoredDealBreaker,
  tells,
} from "@kuutti/schema";
import { useRouter } from "expo-router";
import Ban from "lucide-react-native/icons/ban";
import CirclePause from "lucide-react-native/icons/circle-pause";
import HandsFolded from "lucide-react-native/icons/hands-folded";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { type Row, RowGroup } from "@/components/RowGroup";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";
import { fetchDealBreakers } from "./client";
import { FIELD_ICONS } from "./fieldIcons";
import { filterLabelKey, filterOptionKey } from "./keys";
import { laterAnswerPath } from "./later/LaterFieldScreen";
import { sectionAnswerPath, sectionOf } from "./sections";

/** A card's religion has no icon, and here a row without one would stand out among the others. */
const ICONS = { ...FIELD_ICONS, religion: HandsFolded };

export const dealBreakerPath = (field: DealBreakerField) =>
  `/profile/deal-breakers/${field}` as const;

/**
 * Where the own answer a deal-breaker asks for is given, which comes back (#542):
 * a field of the later screens opens its own; the rest (monogamy) is
 * answered in the section that holds it (10/10/2026: its "Answer it" opened the
 * first unanswered later field instead).
 */
export const ownAnswerPath = (field: Exclude<DealBreakerField, "distance">) =>
  (LATER_FIELD_ORDER as readonly string[]).includes(field)
    ? laterAnswerPath(field)
    : sectionAnswerPath(sectionOf(field));

/** How many answers a row names before it says how many more: a filter takes sixty (#551). */
const ROW_ANSWERS = 3;

/** The own answer a deal-breaker asks for is given, and tells something (#958); the distance asks for none, since everybody has a home (ADR-061 §7). */
export const isOpenToFilter = (field: DealBreakerField, own: ProfileFields): boolean =>
  field === "distance" || tells(own[field]);

/**
 * The deal-breakers as stored; null until known, and when they could not be
 * read: the rows then say nothing of them, and each one's screen says what failed.
 */
export function useDealBreakers(): [DealBreakersResponse | null, () => void] {
  const [response, setResponse] = useState<DealBreakersResponse | null>(null);
  const read = useCallback(() => {
    fetchDealBreakers().then(setResponse, () => setResponse(null));
  }, []);
  return [response, read];
}

/** What a filter accepts, as a row says it; a distance by its farthest band, as its button does (ADR-061 §7). */
function acceptedWords(
  t: ReturnType<typeof useT>["t"],
  { field, accept }: StoredDealBreaker,
): string {
  const accepted = dealBreakerOptions(field).filter((option) => accept.includes(option));
  const words = (field === "distance" ? accepted.slice(-1) : accepted).map((option) =>
    t(filterOptionKey(field, option)),
  );
  if (words.length <= ROW_ANSWERS) return words.join(", ");
  return t("profile.dealBreakers.more", {
    answers: words.slice(0, ROW_ANSWERS).join(", "),
    more: words.length - ROW_ANSWERS,
  });
}

/**
 * The deal-breakers in two groups, so that which questions are one is seen at a
 * glance (the maintainer, 01/01/2027): first those in use, each with its sign
 * and the answers it takes, or "None yet"; then, under a heading of their own,
 * the questions that could be one, each with a plus. Both in the fields' order
 * with the distance last (ADR-061 §7), every row opening its own screen (#551).
 * A row that says Share yours first opens the question itself, since that screen
 * would only say the row again (#581), and a paused one stays in use and keeps
 * its screen. At the most one may have, a line over the second group says so. A
 * state is the row's value, drawn under the title and heard once, as on What you
 * seek. With nothing read, the rows are one group and say nothing of either.
 */
export function DealBreakerRows({
  response,
  own,
}: {
  response: DealBreakersResponse | null;
  own: ProfileFields;
}) {
  const { t } = useT();
  const router = useRouter();
  const tap = useHapticTap();
  const filterOf = (field: DealBreakerField) =>
    response?.dealBreakers.find((dealBreaker) => dealBreaker.field === field);
  const row = (field: DealBreakerField): Row => {
    const filter = filterOf(field);
    const lacking = response !== null && !filter && !isOpenToFilter(field, own);
    const words = filter
      ? filter.paused
        ? t("profile.dealBreakers.paused")
        : acceptedWords(t, filter)
      : lacking
        ? t("profile.dealBreakers.shareFirst")
        : undefined;
    return {
      key: field,
      icon: filter ? (filter.paused ? CirclePause : Ban) : (ICONS[field] ?? undefined),
      title: t(filterLabelKey(field)),
      summary: words,
      value: words,
      adds: response !== null && !filter,
      onPress: () => {
        tap();
        router.push(
          // With nothing read, its screen says what failed.
          lacking && field !== "distance" ? ownAnswerPath(field) : dealBreakerPath(field),
        );
      },
    };
  };
  const fields = DealBreakerField.options;
  if (!response) return <RowGroup rows={fields.map(row)} />;
  const used = fields.filter((field) => filterOf(field));
  const free = fields.filter((field) => !filterOf(field));
  return (
    <>
      {used.length > 0 ? (
        <RowGroup rows={used.map(row)} />
      ) : (
        <Text variant="muted">{t("profile.dealBreakers.none")}</Text>
      )}
      {free.length > 0 && (
        <View className="gap-3 pt-3">
          <Text variant="group" role="heading" aria-level="2">
            {t("profile.dealBreakers.add")}
          </Text>
          {used.length >= response.max && (
            <Text variant="muted">{t("profile.dealBreakers.limit", { max: response.max })}</Text>
          )}
          <RowGroup rows={free.map(row)} />
        </View>
      )}
    </>
  );
}
