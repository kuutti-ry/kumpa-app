import { formatHeight, type PlainMessageKey } from "@kuutti/i18n";
import {
  CARD_FIELD_KEYS,
  GUILD_GROUP_KEYS,
  GUILD_SCHOOLS,
  type GuildOption,
  type GuildSchool,
  guildsOf,
  HOBBY_GROUP_KEYS,
  HOBBY_GROUPS,
  otherGuildOf,
  PROFILE_FIELDS,
  type ProfileFieldKey,
  type ProfileFields,
  type ProfileUpdate,
  universityOfGuild,
} from "@kuutti/schema";
import type React from "react";
import { useState } from "react";
import { AccessibilityInfo, View } from "react-native";
import { CardNote } from "@/components/CardNote";
import { Choice } from "@/components/Choice";
import { ChoiceMark } from "@/components/ChoiceMark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Stepper } from "@/components/ui/stepper";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { usePlainButtons } from "@/lib/plain-buttons";
import { useHapticTap } from "@/theme/haptics";
import { FieldLabel, HobbyGroupLabel } from "./fieldIcons";
import { OptionGlyph, optionGlyph } from "./glyphs";
import { fieldLabelKey, guildWords, optionKey } from "./keys";
import { withField } from "./useProfile";

/**
 * Lists of this many options or more get a search box (#148): the languages,
 * the hobbies, the lines of work. Not the thirteen star signs, the eleven
 * answers of politics or the twelve fields: they fit on a screen, and a box
 * over them was overkill (the maintainer, #239).
 */
export const SEARCHABLE_FROM = 14;

/**
 * On a screen that asks one thing, a list of up to this many options stands as
 * whole-width rows, one after another, as on I found someone (the maintainer,
 * 04/11/2026): as chips, six filled a third of the screen and left the rest
 * empty. A section with several fields and a longer list keep chips.
 */
export const ROWS_UP_TO = 8;

/**
 * The options a picker shows (#239): with something typed, every option whose
 * text matches; with nothing typed, all of them, or, on a list that names how
 * many lead it (the languages), those first ones and anything chosen already,
 * the rest left to the search. There "other" waits for a search that finds
 * nothing else, so that nobody takes Another language for a language the
 * search holds (the maintainer, 07/11/2026, #616), and stays once chosen.
 */
export function visibleOptions(
  options: readonly string[],
  shownFirst: number | undefined,
  chosen: readonly string[],
  search: string,
  textOf: (option: string) => string,
): readonly string[] {
  const needle = search.trim().toLowerCase();
  if (shownFirst === undefined) {
    return needle === ""
      ? options
      : options.filter((o) => textOf(o).toLowerCase().includes(needle));
  }
  if (needle === "") return options.filter((o, i) => i < shownFirst || chosen.includes(o));
  const found = options.filter((o) => o !== "other" && textOf(o).toLowerCase().includes(needle));
  return found.length > 0 || !options.includes("other") ? found : ["other"];
}

/**
 * A multi-choice answer after a tap on one option (#239): a chosen option
 * goes; an option that stands alone ("none of them") replaces the rest; any
 * other joins, clearing an option that stands alone. No cap: a list takes as
 * many as one likes.
 */
export function toggled(
  current: readonly string[],
  option: string,
  spec: { alone: readonly string[] },
): string[] {
  if (current.includes(option)) return current.filter((o) => o !== option);
  if (spec.alone.includes(option)) return [option];
  return [...current.filter((o) => !spec.alone.includes(o)), option];
}

/**
 * The fields after a change of the schools (#677): a guild goes with its
 * school, since an update names no guild of a school it does not name.
 */
export function withoutStrayGuilds(fields: ProfileFields): ProfileFields {
  const kept = (fields.guild ?? []).filter((guild) =>
    fields.university?.includes(universityOfGuild(guild)),
  );
  return withField(fields, "guild", kept.length > 0 ? kept : undefined);
}

type Draft = Pick<ProfileUpdate, "fields" | "hiddenFields">;
type Update = (patch: Partial<Draft>) => void;

/**
 * The text of an option, adapted to another answer where the sheet says so
 * (#148): once there are kids, wanting them reads "want more", "no more",
 * "not sure anymore". The value stored is the same.
 */
export function optionTextKey(
  field: ProfileFieldKey,
  option: string,
  fields: ProfileFields,
): PlainMessageKey {
  if (field === "wantsKids" && fields.hasKids !== undefined && fields.hasKids !== "no") {
    return `profile.optionWithKids.wantsKids.${option}` as PlainMessageKey;
  }
  return optionKey(field, option);
}

/** The search over a long list of options: the field editor's and a deal-breaker's. */
export function OptionSearch({
  value,
  onChange,
}: {
  value: string;
  onChange: (text: string) => void;
}) {
  const { t } = useT();
  return (
    <Input
      accessibilityLabel={t("profile.later.search")}
      placeholder={t("profile.later.search")}
      value={value}
      autoCapitalize="none"
      onChangeText={onChange}
    />
  );
}

/**
 * One choice: a button that says whether it is chosen, never a colour alone.
 * Among a field's options it carries the question's mark, a circle for one
 * answer and a box for several (`ChoiceMark`, #863).
 */
export function Chip({
  label,
  selected,
  disabled,
  onPress,
  glyph,
  several,
}: {
  label: string;
  selected: boolean;
  /** Read-only: says what stands and cannot be pressed (a paused deal-breaker's answers, #551). */
  disabled?: boolean;
  onPress: () => void;
  /** A decorative glyph before the label (#213); the label still names the button. */
  glyph?: React.ReactNode;
  /** Whether several of its group can stand together; left out, it carries no mark. */
  several?: boolean;
}) {
  const variant = selected ? "default" : "outline";
  const drawn = glyph !== undefined && glyph !== null && glyph !== false;
  // Never wider than its row: a long name, a guild's (#677), wraps inside its chip. The phone's layout
  // holds a chip to the row by itself; a browser's lets it run past the edge.
  if (!drawn && several === undefined) {
    return (
      <Button
        variant={variant}
        className="max-w-full"
        disabled={disabled}
        accessibilityState={{ selected }}
        onPress={onPress}
      >
        {label}
      </Button>
    );
  }
  return (
    <Button
      variant={variant}
      className="max-w-full"
      disabled={disabled}
      accessibilityState={{ selected }}
      onPress={onPress}
      accessibilityLabel={label}
    >
      <View className="shrink flex-row items-center gap-2">
        {several !== undefined && <ChoiceMark several={several} chosen={selected} />}
        {drawn && glyph}
        <Text className="shrink">{label}</Text>
      </View>
    </Button>
  );
}

/**
 * What the card does with a field's answer, under its options (#515; as a
 * line of its own since #863, the maintainer's word of 26/12/2026 after
 * Gaiane's screens). Everything a card can carry shows until the person says
 * otherwise: a tick box, "Show on my card", ticked. Unticked, the answer says
 * that matching still reads it only where it does: nothing reads a hobby or a
 * religion. A soft field never reaches a card, by the service's decision
 * (ADR-019 §2), and says that with a crossed eye, since it has no box to tick;
 * so does the field under "hide me from my field", which the card leaves out
 * whatever the box would say (#150).
 */
function CardLine({
  field,
  draft,
  update,
}: {
  field: ProfileFieldKey;
  draft: Draft;
  update: Update;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  const onCards = (CARD_FIELD_KEYS as readonly ProfileFieldKey[]).includes(field);
  const answered = (draft.fields as Record<string, unknown>)[field] !== undefined;
  const hiddenFields = draft.hiddenFields ?? [];
  const chose = hiddenFields.includes(field);
  const bySetting = field === "field" && draft.fields.hideFromField === true;
  const hiddenNote =
    PROFILE_FIELDS[field].preferenceAbout === "none"
      ? t("profile.hide.hidden")
      : t("profile.hide.hiddenMatching");
  if (!onCards) return <CardNote kind="never" />;
  if (bySetting) return <Text variant="muted">{hiddenNote}</Text>;
  const toggle = () => {
    tap();
    update({
      hiddenFields: chose ? hiddenFields.filter((key) => key !== field) : [...hiddenFields, field],
    });
    AccessibilityInfo.announceForAccessibility(chose ? t("profile.hide.shown") : hiddenNote);
  };
  return (
    <>
      <Button
        variant="ghost"
        className="-mx-2 justify-start self-start px-2"
        accessibilityRole="checkbox"
        accessibilityState={{ checked: !chose }}
        // react-native-web reads the ARIA prop, not accessibilityState.
        aria-checked={!chose}
        accessibilityLabel={t("profile.hide.showLabel", { field: t(fieldLabelKey(field)) })}
        onPress={toggle}
      >
        <View className="shrink flex-row items-center gap-2">
          <ChoiceMark several chosen={!chose} />
          <Text className="shrink text-label">{t("profile.onCard.show")}</Text>
        </View>
      </Button>
      {answered && chose && <Text variant="muted">{hiddenNote}</Text>}
    </>
  );
}

/**
 * One field of the registry as the person answers it (#47, #148, ADR-019):
 * choices as chips, with a search box over a long list, the first languages
 * before it and the hobbies in their groups, or as whole-width rows where it
 * is what its screen asks (`alone`) and the list is short; a number on a
 * slider, or between a minus and a plus (`usePlainButtons`, #861); a short
 * text; a setting as a switch; with its title above, each option's mark
 * (`ChoiceMark`) and, under them, what the card does with the answer
 * (CardLine).
 * Nothing here is particular to a field beyond the widget its kind asks for
 * and the one adaptive text of the sheet, but for the guilds (#677): they are
 * asked only of the schools named, under each school's name and by faculty
 * where its register has them, by their own names, and a school taken back
 * takes its guilds along. The profile screen and the later screens share it;
 * the draft and its update are the caller's.
 */
export function FieldEditor({
  field,
  draft,
  update,
  alone = false,
  untitled = false,
}: {
  field: ProfileFieldKey;
  draft: Draft;
  update: Update;
  /** What its screen asks, with at most a companion, not one field of a section's several. */
  alone?: boolean;
  /** Its screen's own title asks it, so its name is not written over it again. */
  untitled?: boolean;
}) {
  const { t, locale } = useT();
  const tap = useHapticTap();
  const [search, setSearch] = useState("");
  // The schools outside the capital area wait behind Other (#863): the ten lead the picker.
  const [elsewhere, setElsewhere] = useState(false);
  const buttons = usePlainButtons();
  const spec = PROFILE_FIELDS[field];
  const value = (draft.fields as Record<string, unknown>)[field];
  const chosen = Array.isArray(value) ? (value as string[]) : [];
  // An option once pressed stays in view while the editor is open, chosen or
  // not: taken back, a language beyond the first ten would vanish from under
  // the finger and the screen reader's focus, with no way to undo (#239).
  const [seen, setSeen] = useState<readonly string[]>([]);
  const label = t(fieldLabelKey(field));
  const setField = (next: unknown) => {
    const fields = withField(draft.fields, field, next);
    update({ fields: field === "university" ? withoutStrayGuilds(fields) : fields });
  };
  const wordsOf = (option: string) =>
    field === "guild"
      ? guildWords(t, option as GuildOption)
      : t(optionTextKey(field, option, draft.fields));
  // The schools whose guilds are asked: those named that have guilds, the ten, in the list's order.
  const schools: readonly GuildSchool[] =
    field === "guild" ? GUILD_SCHOOLS.filter((u) => draft.fields.university?.includes(u)) : [];
  // With no such school named there is no guild to ask about.
  if (field === "guild" && schools.length === 0) return null;
  /** How many options the picker holds: for the guilds, those of the schools named. */
  const offered = (options: readonly string[]) =>
    field === "guild"
      ? schools.reduce((count, school) => count + guildsOf(school).length + 1, 0)
      : options.length;

  if (spec.kind === "flag") {
    return (
      <View className="flex-row items-center justify-between gap-3">
        <FieldLabel field={field} className="flex-1" />
        <Switch
          accessibilityLabel={label}
          checked={value === true}
          onCheckedChange={(on) => {
            tap();
            setField(on ? true : undefined);
          }}
        />
      </View>
    );
  }

  const rows =
    alone && (spec.kind === "single" || spec.kind === "multi") && spec.options.length <= ROWS_UP_TO;
  const choice = (option: string) => {
    const selected =
      spec.kind === "multi" ? Array.isArray(value) && value.includes(option) : value === option;
    const words = wordsOf(option);
    const press = () => {
      tap();
      if (spec.kind === "multi") {
        const next = toggled(chosen, option, spec);
        if (!seen.includes(option)) setSeen([...seen, option]);
        setField(next.length > 0 ? next : undefined);
      } else if (!selected || spec.role !== "hard") {
        // A hard answer changes and never clears: without what one is here
        // for, the person is back in onboarding (#542).
        setField(selected ? undefined : option);
      }
    };
    if (rows) {
      return (
        <Choice
          key={option}
          label={words}
          chosen={selected}
          several={spec.kind === "multi"}
          onPress={press}
        />
      );
    }
    return (
      <Chip
        key={option}
        label={words}
        selected={selected}
        several={spec.kind === "multi"}
        glyph={
          optionGlyph(field, option) && (
            <OptionGlyph
              field={field}
              option={option}
              className={selected ? "text-primary-foreground" : "text-foreground"}
            />
          )
        }
        onPress={press}
      />
    );
  };
  const matches = (option: string) =>
    search.trim() === "" || wordsOf(option).toLowerCase().includes(search.trim().toLowerCase());

  const shownFirst = spec.kind === "multi" ? spec.shownFirst : undefined;
  // The list of a field with no shape of its own: all of it, or its first ones with the rest behind the search.
  const plain =
    spec.kind === "text" || spec.kind === "number"
      ? []
      : visibleOptions(
          spec.options,
          field === "university" && elsewhere ? undefined : shownFirst,
          [...chosen, ...seen],
          search,
          wordsOf,
        );
  // Where the schools' Other button stands: after the ten, while nothing is searched for.
  const lead =
    field === "university" && shownFirst !== undefined && search.trim() === ""
      ? shownFirst
      : Number.POSITIVE_INFINITY;

  return (
    <View className="gap-2">
      {!untitled && <FieldLabel field={field} />}
      {spec.kind === "text" && (
        <>
          <Input
            accessibilityLabel={label}
            placeholder={
              field === "occupationTitle" ? t("profile.occupationTitle.placeholder") : undefined
            }
            value={typeof value === "string" ? value : ""}
            maxLength={spec.maxLength}
            onChangeText={(text) => setField(text.length > 0 ? text : undefined)}
          />
          <Text variant="muted">{t("profile.text.hint")}</Text>
        </>
      )}
      {spec.kind === "number" && (
        <>
          {/* No label of its own: the FieldLabel above names it (#238). */}
          {buttons ? (
            <Stepper
              value={typeof value === "number" ? value : Math.round((spec.min + spec.max) / 2)}
              shown={
                typeof value === "number" ? formatHeight(locale, value) : t("profile.number.unset")
              }
              downLabel={t("profile.number.down")}
              upLabel={t("profile.number.up")}
              canDown={typeof value !== "number" || value > spec.min}
              canUp={typeof value !== "number" || value < spec.max}
              onChange={(next) =>
                // The first press sets the middle of the range; every later one moves by one.
                setField(
                  typeof value === "number"
                    ? Math.min(spec.max, Math.max(spec.min, next))
                    : Math.round((spec.min + spec.max) / 2),
                )
              }
            />
          ) : (
            <>
              {/* A value, not a heading. Unanswered, the knob waits in the middle and says so. */}
              <Text variant="h2" role="none">
                {typeof value === "number"
                  ? formatHeight(locale, value)
                  : t("profile.number.unset")}
              </Text>
              <Slider
                min={spec.min}
                max={spec.max}
                values={[typeof value === "number" ? value : Math.round((spec.min + spec.max) / 2)]}
                labels={[label]}
                shown={(height) => formatHeight(locale, height)}
                ends={[formatHeight(locale, spec.min), formatHeight(locale, spec.max)]}
                onChange={([next]) => setField(next)}
              />
            </>
          )}
          {typeof value === "number" && (
            <Button
              variant="outline"
              onPress={() => {
                tap();
                setField(undefined);
              }}
            >
              {t("profile.clear")}
            </Button>
          )}
        </>
      )}
      {rows && (
        <View
          accessibilityRole={spec.kind === "single" ? "radiogroup" : undefined}
          accessibilityLabel={spec.kind === "single" ? label : undefined}
          className="gap-2"
        >
          {(spec.options as readonly string[]).map(choice)}
        </View>
      )}
      {!rows && (spec.kind === "single" || spec.kind === "multi") && (
        <>
          {offered(spec.options) >= SEARCHABLE_FROM && (
            <OptionSearch value={search} onChange={setSearch} />
          )}
          {field === "hobbies" ? (
            <View className="gap-3">
              {HOBBY_GROUP_KEYS.map((group) => {
                const options = HOBBY_GROUPS[group].filter(matches);
                if (options.length === 0) return null;
                return (
                  <View key={group} className="gap-1">
                    <HobbyGroupLabel group={group} />
                    <View className="flex-row flex-wrap gap-2">{options.map(choice)}</View>
                  </View>
                );
              })}
              {matches("other") && (
                <View className="flex-row flex-wrap gap-2">{choice("other")}</View>
              )}
            </View>
          ) : field === "guild" ? (
            <View className="gap-6">
              {schools.map((school) => {
                const found = guildsOf(school).filter((guild) => matches(guild.id));
                // "Another guild" stays whatever is searched for: a search that
                // finds nothing is how one learns the list lacks a guild.
                const other = otherGuildOf(school);
                const byFaculty = guildsOf(school).some((guild) => guild.groups !== undefined);
                return (
                  <View key={school} className="gap-3">
                    <Text variant="small">{t(optionKey("university", school))}</Text>
                    {byFaculty &&
                      GUILD_GROUP_KEYS.map((group) => {
                        const guilds = found.filter((guild) => guild.groups?.includes(group));
                        if (guilds.length === 0) return null;
                        return (
                          <View key={group} className="gap-1">
                            <Text variant="muted">
                              {t(`profile.guildGroup.${group}` as PlainMessageKey)}
                            </Text>
                            <View className="flex-row flex-wrap gap-2">
                              {guilds.map((guild) => choice(guild.id))}
                            </View>
                          </View>
                        );
                      })}
                    <View className="flex-row flex-wrap gap-2">
                      {[...(byFaculty ? [] : found.map((guild) => guild.id)), other].map(choice)}
                    </View>
                  </View>
                );
              })}
            </View>
          ) : (
            <View className="flex-row flex-wrap gap-2">
              {plain.slice(0, lead).map(choice)}
              {lead < Number.POSITIVE_INFINITY && (
                // Other opens the rest of Finland's schools and a school abroad, which the search finds
                // too. It keeps its place after the ten, and what it opens follows it, so that a screen
                // reader's next step from it is the first of them.
                <Button
                  variant={elsewhere ? "default" : "outline"}
                  className="max-w-full"
                  accessibilityState={{ expanded: elsewhere }}
                  onPress={() => {
                    tap();
                    setElsewhere(!elsewhere);
                  }}
                >
                  {t("profile.university.other")}
                </Button>
              )}
              {plain.slice(lead).map(choice)}
            </View>
          )}
        </>
      )}
      <CardLine field={field} draft={draft} update={update} />
    </View>
  );
}
