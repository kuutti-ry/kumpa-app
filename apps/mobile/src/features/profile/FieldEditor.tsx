import { formatHeight, type PlainMessageKey } from "@kuutti/i18n";
import {
  ALWAYS_ON_CARD,
  CARD_FIELD_KEYS,
  type EducationLevel,
  GUILD_GROUP_KEYS,
  GUILD_SCHOOLS,
  type GuildSchool,
  guildsOf,
  HOBBY_PART_KEYS,
  hobbiesOf,
  NOT_TOLD,
  otherGuildOf,
  PART_OF,
  PROFILE_FIELDS,
  type ProfileFieldKey,
  type ProfileFields,
  type ProfileUpdate,
  SCHOOLS,
  schoolsFor,
  tells,
  UNIVERSITY_ABROAD,
  universityOfGuild,
} from "@kuutti/schema";
import type React from "react";
import { Fragment, type Ref, useCallback, useState } from "react";
import { AccessibilityInfo, View } from "react-native";
import { CardNote } from "@/components/CardNote";
import { Choice } from "@/components/Choice";
import { ChoiceMark } from "@/components/ChoiceMark";
import { Notice } from "@/components/Notice";
import { NEEDED_MARK } from "@/components/RowGroup";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Stepper } from "@/components/ui/stepper";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/text";
import { Wheel } from "@/components/ui/wheel";
import { useT } from "@/lib/locale";
import { usePlainButtons } from "@/lib/plain-buttons";
import { useRevealOn } from "@/lib/reveal";
import { cn } from "@/lib/utils";
import { useHapticTap } from "@/theme/haptics";
import { OptionGlyph, optionGlyph } from "./glyphs";
import { captionOf, fieldLabelKey, optionKey, optionWords } from "./keys";
import { OwnWords } from "./OwnWords";
import { Folds, OptionPills, Pills } from "./options";
import { withField } from "./useProfile";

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
 * The fields without what only went with an answer that is no longer there: a
 * guild goes with its school (#677), and the person's own words with the
 * option that asked for them, a school abroad (#960) or another hobby (#958).
 * An update that names one without the other is refused.
 */
export function withoutStrays(fields: ProfileFields): ProfileFields {
  const guilds = (fields.guild ?? []).filter((guild) =>
    fields.university?.includes(universityOfGuild(guild)),
  );
  let kept = withField(fields, "guild", guilds.length > 0 ? guilds : undefined);
  if (!fields.university?.includes(UNIVERSITY_ABROAD)) {
    kept = withField(kept, "universityAbroad", undefined);
  }
  return fields.hobbies?.includes("other") ? kept : withField(kept, "hobbyOther", undefined);
}

/**
 * The fields once a question is answered, or its answer taken back. Nobody is
 * asked which comprehensive school they went to, so that level takes the
 * schools with it (#958).
 */
export function withAnswer(
  fields: ProfileFields,
  field: ProfileFieldKey,
  answer: unknown,
): ProfileFields {
  const next = withField(fields, field, answer);
  const schoolless =
    field === "education" && answer !== undefined && schoolsFor(answer as EducationLevel) === null;
  return withoutStrays(schoolless ? withField(next, "university", undefined) : next);
}

type Draft = Pick<ProfileUpdate, "fields" | "hiddenFields">;
type Update = (patch: Partial<Draft>) => void;

/**
 * The text of an option, adapted to another answer where the sheet says so
 * (#148): once there are kids, wanting them reads "want more", "no more". The
 * value stored is the same. Somebody who would not say has said neither (#958).
 */
export function optionTextKey(
  field: ProfileFieldKey,
  option: string,
  fields: ProfileFields,
): PlainMessageKey {
  if (field === "wantsKids" && tells(fields.hasKids) && fields.hasKids !== "no") {
    return `profile.optionWithKids.wantsKids.${option}` as PlainMessageKey;
  }
  return optionKey(field, option);
}

/**
 * What the card does with a field's answer, under its options (#515; as a
 * line of its own since #863, the maintainer's word of 26/12/2026 after
 * Gaiane's screens). Everything a card can carry shows until the person says
 * otherwise: a tick box, "Show on my card", ticked. The religion, the parties
 * and the level of education alone start unticked (`STARTS_OFF_CARD`), and the
 * height has no box: it is always on the card (the maintainer, 31/12/2026).
 * Unticked, the answer says that matching still reads it only where it does:
 * nothing reads a hobby. "Prefer not to say" has nothing to show, so what it
 * does in other people's filters stands in the box's place (#958). A soft field
 * never reaches a card, by the service's decision (ADR-019 §2), and says that
 * with a crossed eye, since it has no box to tick; so does the field under
 * "hide me from my field", which the card leaves out whatever the box would
 * say (#150).
 */
export function CardLine({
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
  const answer = (draft.fields as Record<string, unknown>)[field];
  const hiddenFields = draft.hiddenFields ?? [];
  const chose = hiddenFields.includes(field);
  const bySetting = field === "field" && draft.fields.hideFromField === true;
  const hiddenNote =
    PROFILE_FIELDS[field].preferenceAbout === "none"
      ? t("profile.hide.hidden")
      : t("profile.hide.hiddenMatching");
  if (!onCards) return <CardNote kind="never" />;
  if (ALWAYS_ON_CARD.includes(field)) return <CardNote kind="always" />;
  if (answer === NOT_TOLD) {
    return (
      <Notice
        className="text-small text-muted-foreground"
        words={t(`profile.notTold.${field}` as PlainMessageKey)}
      />
    );
  }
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
        className="-mx-[8px] -my-[4px] justify-start self-start px-[8px]"
        accessibilityRole="checkbox"
        accessibilityState={{ checked: !chose }}
        // react-native-web reads the ARIA prop, not accessibilityState.
        aria-checked={!chose}
        accessibilityLabel={t("profile.hide.showLabel", { field: t(fieldLabelKey(field)) })}
        onPress={toggle}
      >
        <View className="shrink flex-row items-center gap-[8px]">
          <ChoiceMark several chosen={!chose} />
          <Text className="shrink font-sans text-label">{t("profile.onCard.show")}</Text>
        </View>
      </Button>
      {answer !== undefined && chose && <Text variant="muted">{hiddenNote}</Text>}
    </>
  );
}

/** A question as the designers' wireframe draws it: a white card of its own. */
function Question({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardContent className={cn("gap-[12px]", className)}>{children}</CardContent>
    </Card>
  );
}

/**
 * The person's own words that are part of an answer (`PART_OF`), under the
 * option that asks for them: a school abroad (#960), another hobby (#958).
 */
function OwnPart({
  part,
  opened,
  draft,
  update,
}: {
  part: "hobbyOther" | "universityAbroad";
  /** The option was pressed on this visit: the page brings the field it opened into sight. */
  opened: boolean;
  draft: Draft;
  update: Update;
}) {
  const { t } = useT();
  const label = t(fieldLabelKey(part));
  const view = useRevealOn(opened ? part : null);
  return (
    <View ref={view} className="gap-[8px]">
      <Label>{label}</Label>
      {part === "universityAbroad" && <Text variant="muted">{captionOf(t, part)}</Text>}
      <OwnWords
        accessibilityLabel={label}
        placeholder={part === "hobbyOther" ? t("profile.hobbyOther.placeholder") : undefined}
        value={draft.fields[part] ?? ""}
        maxLength={PROFILE_FIELDS[part].maxLength}
        onChangeText={(text) =>
          update({
            fields: withField(draft.fields, part, text.trim().length > 0 ? text : undefined),
          })
        }
      />
    </View>
  );
}

const HEIGHT = PROFILE_FIELDS.height;

/** Where the wheel stands before anybody turns it: the middle of what the app takes, 175 cm. */
export const HEIGHT_START = Math.round((HEIGHT.min + HEIGHT.max) / 2);

/**
 * The answers with the height the wheel stands at, for a page that asks it
 * alone: what stands in the band is the answer its way on takes, turned or not.
 */
export const withHeight = (fields: ProfileFields): ProfileFields =>
  fields.height === undefined ? withField(fields, "height", HEIGHT_START) : fields;

/**
 * One field of the registry as the person answers it (#47, #148, ADR-019):
 * a card with its name and the line that says how to fill it in (`captionOf`,
 * #958), its choices as pills, a long list a batch at a time
 * (`OptionPills`), the hobbies in groups that open one at a time
 * (`Folds`); what one is here for and the words for one's gender as
 * whole-width rows instead; the height on a wheel, or between a minus and a
 * plus (`usePlainButtons`, #861); a short text; a setting as a switch; with
 * each option's mark (`ChoiceMark`) and, under them, what the card does with
 * the answer (CardLine). What a card needs (`needed`, #616) is starred, and its
 * last answer changes but never goes: without it nobody would see the person.
 * Nothing here is particular to a field beyond the widget its kind asks for
 * and the one adaptive text of the sheet, but for the guilds (#677): they are
 * asked only of the schools named, under each school's name and by faculty
 * where its register has them, by their own names, and a school taken back
 * takes its guilds along; for the schools themselves (#958), which follow the
 * level of education: those that give it first, the others behind a row under
 * them, and no question after comprehensive school or before there is a level,
 * though a school already named can always be taken back; and for the school
 * abroad (#960) and the hobby the list lacks (#958), which look like any other
 * option and, once chosen, have a field under them for the person's words,
 * drawn here and not where the registry has them. The profile screen and the
 * later screens share it; the draft and its update are the caller's.
 */
export function FieldEditor({
  field,
  draft,
  update,
  untitled = false,
  lineApart = false,
  needed = false,
}: {
  field: ProfileFieldKey;
  draft: Draft;
  update: Update;
  /** Its screen's own title asks it and its caption stands there, so neither is written over it again. */
  untitled?: boolean;
  /** Its screen asks this alone and draws the CardLine over its way on, where a long list cannot hide it. */
  lineApart?: boolean;
  /** A card is shown only with it, on a screen that says so: in onboarding every page's way on waits for its own. */
  needed?: boolean;
}) {
  const { t, locale } = useT();
  const tap = useHapticTap();
  const buttons = usePlainButtons();
  // How many times the last answer of a needed field was pressed: each is said.
  const [keptOne, setKeptOne] = useState(0);
  const height = useCallback((cm: number) => formatHeight(locale, cm), [locale]);
  const spec = PROFILE_FIELDS[field];
  const value = (draft.fields as Record<string, unknown>)[field];
  const chosen = Array.isArray(value) ? (value as string[]) : [];
  // An option once pressed stays in view while the editor is open, chosen or not (`inSight`).
  const [seen, setSeen] = useState<readonly string[]>([]);
  const label = t(fieldLabelKey(field));
  const setField = (next: unknown) => update({ fields: withAnswer(draft.fields, field, next) });
  const wordsOf = (option: string) =>
    field === "wantsKids"
      ? t(optionTextKey(field, option, draft.fields))
      : optionWords(t, field, option);
  const offered = field === "university" ? schoolsFor(draft.fields.education) : null;
  // The schools whose guilds are asked: those named that have guilds, the ten, in the list's order.
  const schools: readonly GuildSchool[] =
    field === "guild" ? GUILD_SCHOOLS.filter((u) => draft.fields.university?.includes(u)) : [];
  // A part of another answer is asked inside that one's question.
  if (PART_OF[field] !== undefined) return null;
  // With no such school named there is no guild to ask about.
  if (field === "guild" && schools.length === 0) return null;
  if (field === "university" && offered === null && chosen.length === 0) return null;

  const heading = !untitled && (
    <View className="gap-[4px]">
      {needed ? (
        <Text variant="question" accessibilityLabel={`${label}, ${t("profile.needed.hint")}`}>
          {label}
          {NEEDED_MARK}
        </Text>
      ) : (
        <Text variant="question">{label}</Text>
      )}
      <Text variant="muted">{captionOf(t, field)}</Text>
    </View>
  );

  if (spec.kind === "flag") {
    return (
      <Question className="flex-row items-center justify-between">
        <View className="flex-1">{heading}</View>
        <Switch
          accessibilityLabel={label}
          checked={value === true}
          onCheckedChange={(on) => {
            tap();
            setField(on ? true : undefined);
          }}
        />
      </Question>
    );
  }

  // The two questions the wireframe asks on a page of their own in few, whole answers.
  const rows = spec.role === "hard" || field === "identityLabel";
  const oneOf = spec.kind === "single" ? label : undefined;
  const choice = (option: string, ref?: Ref<View>) => {
    const selected =
      spec.kind === "multi" ? Array.isArray(value) && value.includes(option) : value === option;
    const words = wordsOf(option);
    const press = () => {
      tap();
      if (spec.kind === "multi") {
        const next = toggled(chosen, option, spec);
        if (needed && next.length === 0) return setKeptOne(keptOne + 1);
        setKeptOne(0);
        if (!seen.includes(option)) setSeen([...seen, option]);
        setField(next.length > 0 ? next : undefined);
      } else if (!selected || (spec.role !== "hard" && !needed)) {
        // A hard answer and a needed one change and never clear: without what
        // one is here for, the person is back in onboarding (#542).
        setField(selected ? undefined : option);
      }
    };
    return (
      <Choice
        key={option}
        ref={ref}
        label={words}
        row={rows}
        chosen={selected}
        several={spec.kind === "multi"}
        glyph={
          optionGlyph(field, option) && (
            <OptionGlyph
              field={field}
              option={option}
              // The colour of the words beside it, as the mark takes by itself.
              className={selected ? "text-chosen-foreground" : undefined}
            />
          )
        }
        onPress={press}
      />
    );
  };
  const kept = [...chosen, ...seen];
  /** Options under a heading of their own, which says while it is closed what is chosen of them. */
  const foldOf = (key: string, title: string, options: readonly string[]) => ({
    key,
    title,
    summary:
      options
        .filter((option) => chosen.includes(option))
        .map(wordsOf)
        .join(", ") || undefined,
    panel: <OptionPills options={options} kept={kept} draw={choice} />,
  });

  const cardLine = !lineApart && <CardLine field={field} draft={draft} update={update} />;
  if (rows && (spec.kind === "single" || spec.kind === "multi")) {
    return (
      <View className="gap-[10px]">
        {heading}
        <View
          accessibilityRole={oneOf ? "radiogroup" : undefined}
          accessibilityLabel={oneOf}
          className="gap-[10px]"
        >
          {(spec.options as readonly string[]).map((option) => choice(option))}
        </View>
        {cardLine}
      </View>
    );
  }
  if (field === "hobbies") {
    return (
      <View className="gap-[14px]">
        {heading}
        <Folds
          folds={HOBBY_PART_KEYS.map((part) =>
            foldOf(part, t(`profile.hobbyPart.${part}`), hobbiesOf(part)),
          )}
        />
        <Pills>{choice("other")}</Pills>
        {chosen.includes("other") && (
          <OwnPart
            part="hobbyOther"
            opened={seen.includes("other")}
            draft={draft}
            update={update}
          />
        )}
        {cardLine}
      </View>
    );
  }
  if (spec.kind === "number") {
    const number = typeof value === "number" ? value : undefined;
    const shown = number === undefined ? t("profile.number.unset") : height(number);
    const control = buttons ? (
      <Stepper
        value={number ?? HEIGHT_START}
        shown={shown}
        downLabel={t("profile.number.down")}
        upLabel={t("profile.number.up")}
        canDown={number === undefined || number > spec.min}
        canUp={number === undefined || number < spec.max}
        // The first press sets the middle of the range; every later one moves by one.
        onChange={(next) =>
          setField(
            number === undefined ? HEIGHT_START : Math.min(spec.max, Math.max(spec.min, next)),
          )
        }
      />
    ) : (
      <Wheel
        min={spec.min}
        max={spec.max}
        value={number ?? HEIGHT_START}
        label={label}
        shown={height}
        unanswered={number === undefined ? shown : undefined}
        onChange={setField}
      />
    );
    return (
      <Question>
        {heading}
        {control}
        {cardLine}
      </Question>
    );
  }
  return (
    <Question>
      {heading}
      {spec.kind === "text" && (
        <OwnWords
          accessibilityLabel={label}
          placeholder={
            field === "occupationTitle" ? t("profile.occupationTitle.placeholder") : undefined
          }
          value={typeof value === "string" ? value : ""}
          maxLength={spec.maxLength}
          onChangeText={(text) => setField(text.trim().length > 0 ? text : undefined)}
        />
      )}
      {field === "guild" && (
        <View className="gap-[20px]">
          {schools.map((school) => {
            const guilds = guildsOf(school);
            const faculties = GUILD_GROUP_KEYS.filter((group) =>
              guilds.some((guild) => guild.groups?.includes(group)),
            );
            // Last, where the list ends: whoever has read it all learns there that it lacks theirs.
            const other = otherGuildOf(school);
            return (
              <View key={school} className="gap-[10px]">
                <Text className="font-semibold text-label">
                  {t(optionKey("university", school))}
                </Text>
                {faculties.length > 0 ? (
                  <>
                    <Folds
                      folds={faculties.map((group) =>
                        foldOf(
                          group,
                          t(`profile.guildGroup.${group}` as PlainMessageKey),
                          guilds
                            .filter((guild) => guild.groups?.includes(group))
                            .map((guild) => guild.id),
                        ),
                      )}
                    />
                    <Pills>{choice(other)}</Pills>
                  </>
                ) : (
                  <OptionPills
                    options={[...guilds.map((guild) => guild.id), other]}
                    kept={kept}
                    draw={choice}
                  />
                )}
              </View>
            );
          })}
        </View>
      )}
      {field === "university" && (
        // Another level is another list: it starts from its own first ten, its others closed.
        <Fragment key={draft.fields.education}>
          <OptionPills
            options={offered?.first ?? SCHOOLS.filter((school) => kept.includes(school))}
            kept={kept}
            draw={choice}
          />
          {offered && (
            <Folds folds={[foldOf("others", t("profile.schools.other"), offered.others)]} />
          )}
        </Fragment>
      )}
      {(spec.kind === "single" || spec.kind === "multi") &&
        field !== "guild" &&
        field !== "university" && (
          <OptionPills options={spec.options} kept={kept} oneOf={oneOf} draw={choice} />
        )}
      {field === "university" && chosen.includes(UNIVERSITY_ABROAD) && (
        <OwnPart
          part="universityAbroad"
          opened={seen.includes(UNIVERSITY_ABROAD)}
          draft={draft}
          update={update}
        />
      )}
      {keptOne > 0 && <Notice words={t("profile.seek.whom.keepOne")} answer={keptOne} refused />}
      {cardLine}
    </Question>
  );
}
