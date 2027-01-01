import {
  DealBreakerField,
  type DealBreakersResponse,
  DISTANCE_FILTER_BANDS,
  type DistanceEdges,
  dealBreakerOptions,
  filterReachKm,
  NOT_TOLD,
  PROFILE_FIELDS,
  startsWithUnknown,
} from "@kuutti/schema";
import { useFocusEffect, useRouter } from "expo-router";
import Ban from "lucide-react-native/icons/ban";
import Circle from "lucide-react-native/icons/circle";
import { type Ref, useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Choice } from "@/components/Choice";
import { KeyboardScrollView } from "@/components/KeyboardScrollView";
import { LoadFailedScreen, LoadingScreen } from "@/components/LoadFailed";
import { Notice, sayAloud } from "@/components/Notice";
import { ScreenHeader } from "@/components/ScreenHeader";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/text";
import { codeOf } from "@/lib/api";
import { useT } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { useHapticTap } from "@/theme/haptics";
import { ConfirmLeaveDialog } from "./ConfirmLeave";
import { type DealBreakerFilter, fetchDealBreakers, saveDealBreaker } from "./client";
import { dealBreakerPath, isOpenToFilter, ownAnswerPath } from "./DealBreakerRows";
import { profileErrorText } from "./errorText";
import { OptionGlyph, optionGlyph } from "./glyphs";
import { filterLabelKey, filterOptionKey } from "./keys";
import { OptionPills } from "./options";
import { SEEK_PATH } from "./seek/SeekScreen";
import { type ProfileNotice, useProfile } from "./useProfile";
import { useRefusedDraft, useSaveOnLeave } from "./useSaveOnLeave";

/**
 * A list of up to this many answers stands as whole-width rows, one after
 * another, as on I found someone (the maintainer, 04/11/2026): as chips, six
 * filled a third of the screen and left the rest empty.
 */
const ROWS_UP_TO = 8;

/** Where a new deal-breaker starts: nothing asked, and its switch as the field has it (TD-12, ADR-042 §8). */
const everyoneOn = (field: DealBreakerField): DealBreakerFilter => ({
  accept: [],
  includeUnknown: startsWithUnknown(field),
});

/** A change the API refused after the screen had gone, and why. */
type HeldFilter = { filter: DealBreakerFilter; notice: NonNullable<ProfileNotice> };

/** The same filter, whatever order its answers were pressed in; Everyone has no switch to differ by. */
const sameFilter = (a: DealBreakerFilter, b: DealBreakerFilter): boolean =>
  a.accept.length === b.accept.length &&
  a.accept.every((option) => b.accept.includes(option)) &&
  (a.accept.length === 0 || a.includeUnknown === b.includeUnknown);

/** Height and the distance take one answer, a relation or a band; a list takes as many as are fine. */
function takesOne(field: DealBreakerField): boolean {
  if (field === "distance") return true;
  const spec = PROFILE_FIELDS[field];
  return spec.kind === "number";
}

/** Whether a question can be answered without saying, which its switch then speaks of too (#958). */
const canDecline = (field: DealBreakerField): boolean =>
  field !== "distance" &&
  "options" in PROFILE_FIELDS[field] &&
  (PROFILE_FIELDS[field].options as readonly string[]).includes(NOT_TOLD);

/** A distance filter takes every band up to the one chosen (ADR-061 §7). */
const acceptOf = (field: DealBreakerField, answer: string): string[] =>
  field === "distance"
    ? DISTANCE_FILTER_BANDS.slice(
        0,
        (DISTANCE_FILTER_BANDS as readonly string[]).indexOf(answer) + 1,
      )
    : [answer];

/** Which buttons stand for an accepted list: on the distance, its farthest band alone. */
const isChosen = (field: DealBreakerField, option: string, accept: readonly string[]): boolean =>
  field === "distance"
    ? DISTANCE_FILTER_BANDS.filter((band) => accept.includes(band)).at(-1) === option
    : accept.includes(option);

/**
 * How far each distance button reaches, beside its word (#960): the edges the
 * API sends, so a change of the setting changes them here. None from an API
 * that sends none, and then the word stands alone.
 */
function reachOf(option: string, edges: DistanceEdges | undefined) {
  const band = DISTANCE_FILTER_BANDS.find((one) => one === option);
  if (!band || !edges) return undefined;
  const farthest = filterReachKm("around", edges);
  const km = filterReachKm(band, edges);
  return { km, share: farthest > 0 ? km / farthest : 1 };
}

/**
 * One deal-breaker on a screen of its own (#551), saved on leaving as What you
 * seek's other screens are. At its top stands whether it is one now, in words
 * and with a sign of its own. Everyone comes first, which is having none, then
 * the answers that are fine, as whole-width rows unless the list is long (#581):
 * taking back the last one returns to Everyone, which fills by itself and is
 * said to a screen reader, so no filter can stand empty and no switch turns one
 * on. The disclose-to-filter rule (#149, TD-16) says itself here: a filter
 * already set whose own answer is missing is paused, its answers drawn
 * read-only, since the API refuses a change to it, with the way to that answer,
 * which comes back here. Everyone still takes it off, and then the line says a
 * new filter asks for that answer first, as it does for a typed address: a
 * row with no filter opens the question itself (DealBreakerRows). The distance
 * asks nothing of the kind, since everybody has a home (ADR-061 §7), and each of
 * its buttons says how far it reaches, in kilometres and as a line to scale
 * (#960). What the answer leaves is never counted (#502).
 */
export function DealBreakerFieldScreen({ field: key }: { field: string }) {
  const { t } = useT();
  const router = useRouter();
  const tap = useHapticTap();
  const field = DealBreakerField.safeParse(key).data;
  const path = dealBreakerPath(key as DealBreakerField);
  const held = useRefusedDraft<HeldFilter>(path);
  const profile = useProfile();
  const { reload } = profile;
  const [response, setResponse] = useState<DealBreakersResponse | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [draft, setDraft] = useState<DealBreakerFilter | null>(held?.filter ?? null);
  // An option once pressed stays in view on this visit, accepted or not, as in the field editor (#239).
  const [seen, setSeen] = useState<readonly string[]>([]);
  // How many times an answer was pressed past the limit: each is said, and any other choice ends them.
  const [refused, setRefused] = useState(0);

  // Anything that is not a deal-breaker goes to the list: a typed address, an old link.
  useEffect(() => {
    if (!field) router.replace(SEEK_PATH);
  }, [field, router]);

  const load = useCallback(async () => {
    setFailure(null);
    try {
      setResponse(await fetchDealBreakers());
    } catch (error) {
      setFailure(error);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // An answer given from "Answer it" opens the screen, so the person's own
  // answers are read again on the way back; the draft is this screen's and
  // stays. The first focus is the mount, which the hook reads already.
  const shown = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (shown.current) void reload();
      shown.current = true;
    }, [reload]),
  );

  const stored = response?.dealBreakers.find((dealBreaker) => dealBreaker.field === field);
  const leaving = useSaveOnLeave<HeldFilter>({
    screen: path,
    path,
    held: held !== undefined,
    save: () => {
      // With nothing stored to compare with (the read failed too), a draft is tried again.
      if (!field || !draft || (response && sameFilter(draft, stored ?? everyoneOn(field))))
        return null;
      return saveDealBreaker(field, draft).then(
        () => null,
        (error: unknown) => ({
          filter: draft,
          notice: { kind: "error", code: codeOf(error) },
        }),
      );
    },
  });

  if (!field) return null;

  const failed = profile.status === "error" || failure !== null;
  // A change brought back outlives a read that failed: see SeekWhomScreen.
  if (failed && !draft) {
    return (
      <LoadFailedScreen
        error={profile.status === "error" ? profile.error : failure}
        onRetry={() => {
          void reload();
          void load();
        }}
      />
    );
  }
  if (!failed && (profile.status === "loading" || !response)) {
    return <LoadingScreen />;
  }

  const filter = draft ?? stored ?? everyoneOn(field);
  const { accept, includeUnknown } = filter;
  const on = accept.length > 0;
  // Not known with the reads failed: the draft held then is shown to be changed or let go.
  const answered = profile.status !== "ready" || isOpenToFilter(field, profile.saved.fields);
  const textOf = (option: string) => t(filterOptionKey(field, option));
  const unknown = t(
    canDecline(field)
      ? "profile.dealBreakers.includeUntold"
      : "profile.dealBreakers.includeUnknown",
  );
  const options = dealBreakerOptions(field);
  const change = (next: Partial<DealBreakerFilter>) =>
    setDraft({ accept, includeUnknown, ...next });
  const choose = (option: string) => {
    tap();
    const chosen = isChosen(field, option, accept);
    // Only a new field counts against the limit, as on the API: one stored may change, and come back after Everyone.
    if (!chosen && !stored && response && response.dealBreakers.length >= response.max) {
      setRefused((times) => times + 1);
      return;
    }
    setRefused(0);
    setSeen((was) => [...was, option]);
    const next = takesOne(field)
      ? chosen
        ? []
        : acceptOf(field, option)
      : chosen
        ? accept.filter((o) => o !== option)
        : [...accept, option];
    if (next.length === 0) sayAloud(t("profile.dealBreakers.everyoneAgain"));
    change({ accept: next });
  };
  // The languages, the religions and the parties are pills.
  const rows = options.length <= ROWS_UP_TO;
  const drawn = (
    id: string,
    label: string,
    chosen: boolean,
    disabled: boolean,
    onPress: () => void,
    ref?: Ref<View>,
    reach?: ReturnType<typeof reachOf>,
  ) => (
    <Choice
      key={id}
      ref={ref}
      label={label}
      reach={reach && { words: t("profile.distance.under", { km: reach.km }), share: reach.share }}
      spoken={reach && t("profile.distance.spoken", { band: label, km: reach.km })}
      glyph={
        field !== "distance" &&
        optionGlyph(field, id) && (
          <OptionGlyph
            field={field}
            option={id}
            // The colour of the words beside it, as the mark takes by itself.
            className={
              disabled ? "text-muted-foreground" : chosen ? "text-chosen-foreground" : undefined
            }
          />
        )
      }
      row={rows}
      chosen={chosen}
      several={!takesOne(field)}
      disabled={disabled}
      onPress={onPress}
    />
  );

  const everyone = drawn("everyone", t("profile.dealBreakers.everyone"), !on, false, () => {
    tap();
    // Paused, the answers go and the line above them changes, with nothing left in focus.
    if (on && !answered) sayAloud(t("profile.dealBreakers.everyoneAgain"));
    setRefused(0);
    change({ accept: [] });
  });
  // Paused, only what stands: every answer drawn alike read-only would not say which.
  const standing = answered ? options : options.filter((option) => isChosen(field, option, accept));
  const answer = (option: string, ref?: Ref<View>) =>
    drawn(
      option,
      textOf(option),
      isChosen(field, option, accept),
      !answered,
      () => choose(option),
      ref,
      field === "distance" ? reachOf(option, response?.distanceKm) : undefined,
    );

  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScreenHeader title={t(filterLabelKey(field))} backLabel={t("profile.dealBreakers.back")} />
      <KeyboardScrollView contentContainerClassName="gap-6 p-[20px]">
        {/* Which of the two it is now, before any answer is read (the maintainer,
            01/01/2027); while its own answer is missing, the lines under this say how it stands. */}
        {answered && (
          <View
            testID="deal-breaker-state"
            accessible
            accessibilityLabel={t(on ? "profile.dealBreakers.on" : "profile.dealBreakers.off")}
            className={cn(
              "flex-row items-center gap-[8px] self-start rounded-full border-2 border-stroke px-[12px] py-[6px]",
              on ? "border-solid bg-chosen" : "border-dashed",
            )}
          >
            <Icon
              as={on ? Ban : Circle}
              size={18}
              strokeWidth={2.5}
              className={on ? "text-chosen-foreground" : "text-foreground"}
            />
            <Text className={cn("shrink font-bold text-label", on && "text-chosen-foreground")}>
              {t(on ? "profile.dealBreakers.on" : "profile.dealBreakers.off")}
            </Text>
          </View>
        )}

        {/* The disclose-to-filter rule, at the moment it matters: the field's own screen is one tap away. */}
        {!answered && field !== "distance" && (
          <View className="gap-2">
            <Text>{t(on ? "profile.dealBreakers.paused" : "profile.dealBreakers.gated")}</Text>
            <Button
              variant="outline"
              onPress={() => {
                tap();
                router.push(ownAnswerPath(field));
              }}
            >
              {t("profile.dealBreakers.answer")}
            </Button>
          </View>
        )}

        {(answered || on) && (
          <View className="gap-2">
            <Text variant="muted">{t("profile.dealBreakers.accept")}</Text>
            {rows ? (
              <View
                accessibilityRole={takesOne(field) ? "radiogroup" : undefined}
                accessibilityLabel={takesOne(field) ? t("profile.dealBreakers.accept") : undefined}
                className="gap-[10px]"
              >
                {everyone}
                {standing.map((option) => answer(option))}
              </View>
            ) : (
              <OptionPills
                options={standing}
                kept={[...accept, ...seen]}
                lead={everyone}
                draw={answer}
              />
            )}
          </View>
        )}
        {refused > 0 && response && (
          <Notice
            words={t("profile.dealBreakers.limit", { max: response.max })}
            refused
            answer={refused}
          />
        )}

        {on && field !== "distance" && (
          <View className="flex-row items-center justify-between gap-3">
            <Text variant="small" className="flex-1">
              {unknown}
            </Text>
            <Switch
              accessibilityLabel={unknown}
              checked={includeUnknown}
              disabled={!answered}
              onCheckedChange={(next) => {
                tap();
                change({ includeUnknown: next });
              }}
            />
          </View>
        )}
      </KeyboardScrollView>
      <ConfirmLeaveDialog
        {...leaving}
        reason={held && profileErrorText(held.notice, t, "load.failed.press")}
      />
    </SafeAreaView>
  );
}
