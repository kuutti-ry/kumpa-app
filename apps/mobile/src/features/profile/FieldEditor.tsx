import { formatHeight, type PlainMessageKey } from "@kuutti/i18n";
import {
  ALWAYS_ON_CARD,
  addsToGender,
  CARD_FIELD_KEYS,
  capitalized,
  type EducationLevel,
  type Gender,
  GUILD_GROUP_KEYS,
  GUILD_SCHOOLS,
  type GuildSchool,
  guildsOf,
  HOBBY_PART_KEYS,
  hobbiesOf,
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
import { type Ref, useCallback, useState } from "react";
import { View } from "react-native";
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
import { useRevealBrought, useRevealOn } from "@/lib/reveal";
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
 * other joins, clearing an option that stands alone. Whether that is more than
 * the list takes, whoever asks looks at (`max`).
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
 * The fields once a question is answered, or its answer taken back. A level of
 * education takes the schools it does not offer with it (#958; the maintainer,
 * 01/01/2027), which is every school after comprehensive school.
 */
export function withAnswer(
  fields: ProfileFields,
  field: ProfileFieldKey,
  answer: unknown,
): ProfileFields {
  const next = withField(fields, field, answer);
  if (field !== "education" || answer === undefined) return withoutStrays(next);
  const offered = schoolsFor(answer as EducationLevel);
  const kept = (next.university ?? []).filter((school) => offered?.includes(school));
  return withoutStrays(withField(next, "university", kept.length > 0 ? kept : undefined));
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
 * otherwise: a tick box, "Show on my card", ticked. The religion, the parties,
 * the level of education and other nicotine alone start unticked
 * (`STARTS_OFF_CARD`), and the height has no box: it is always on the card (the maintainer, 31/12/2026).
 * A soft field never reaches a card, by the service's decision (ADR-019 §2),
 * and says that with a crossed eye, since it has no box to tick. "Prefer not to
 * say" has the box as every other answer does. Nothing is said of what matching
 * still reads of an answer kept off the card, nor of what a refusal counts as
 * in other people's filters: those lines cluttered the page (the maintainer,
 * 01/01/2027).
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
  const hiddenFields = draft.hiddenFields ?? [];
  const chose = hiddenFields.includes(field);
  const bySetting = field === "field" && draft.fields.hideFromField === true;
  if (!onCards) return <CardNote kind="never" />;
  if (ALWAYS_ON_CARD.includes(field)) return <CardNote kind="always" />;
  // Nothing to show or to hide: no card carries the field of somebody who hides
  // from it (#150).
  if (bySetting) return null;
  // Nor the gender in more detail before there is a word for it: a card says
  // the gender alone then, as for "Something else" and "Just non-binary".
  if (field === "identityLabel" && !draft.fields.identityLabel?.some(addsToGender)) {
    return null;
  }
  const toggle = () => {
    tap();
    update({
      hiddenFields: chose ? hiddenFields.filter((key) => key !== field) : [...hiddenFields, field],
    });
  };
  return (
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
  );
}

/** A question as the designers' wireframe draws it: a white card of its own. */
function Question({
  ref,
  className,
  children,
}: {
  ref?: Ref<View>;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Card ref={ref}>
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
        // The contract gives a typed interest its capital; here so that it is seen before the card.
        onBlur={() => {
          const typed = draft.fields[part];
          if (part === "hobbyOther" && typed) {
            update({ fields: withField(draft.fields, part, capitalized(typed)) });
          }
        }}
      />
    </View>
  );
}

/**
 * How tall adults in Finland are on average, in whole centimetres (THL's
 * FinTerveys 2017, 18 and over: women 163.2, men 177.5). THL gives no number for
 * everybody together; 170 is the two, as many of each.
 * https://www.terveytemme.fi/finterveys/html/ft17_tt2_3_pituus.html
 */
const AVERAGE_HEIGHT: Readonly<Record<Gender, number>> = { woman: 163, man: 178, non_binary: 170 };

/**
 * Where the wheel stands before anybody turns it: at the average of the
 * person's gender, and at everybody's for a non-binary person (the maintainer,
 * 01/01/2027) and where the gender is not known.
 */
const heightStart = (gender: Gender | null = null): number =>
  AVERAGE_HEIGHT[gender ?? "non_binary"];

/**
 * The answers with the height the wheel stands at, for a page that asks it
 * alone: what stands in the band is the answer its way on takes, turned or not.
 */
export const withHeight = (fields: ProfileFields, gender: Gender | null): ProfileFields =>
  fields.height === undefined ? withField(fields, "height", heightStart(gender)) : fields;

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
 * level of education: those that give it and no others, and no question after comprehensive school or before there is a level,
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
  // The option that was one too many, and how many times in a row one was.
  const [tooMany, setTooMany] = useState({ option: "", times: 0 });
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
  const asked =
    // A part of another answer is asked inside that one's question.
    PART_OF[field] === undefined &&
    // With no such school named there is no guild to ask about.
    (field !== "guild" || schools.length > 0) &&
    (field !== "university" || offered !== null || chosen.length > 0);
  // The schools whole; the guilds by their name alone, since a second school
  // may still be picked over them.
  const brought = useRevealBrought(asked);
  if (!asked) return null;

  const heading = !untitled && (
    <View ref={field === "guild" ? brought : undefined} className="gap-[4px]">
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
        if (next.length > spec.max) {
          return setTooMany({ option, times: tooMany.times + 1 });
        }
        setTooMany({ option: "", times: 0 });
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
  /** Said right under the options it was pressed among, since a long page hides its foot. */
  const limitSaid = (options: readonly string[]) =>
    spec.kind === "multi" &&
    options.includes(tooMany.option) && (
      <Notice words={t("profile.tooMany", { max: spec.max })} answer={tooMany.times} refused />
    );
  /** Options under a heading of their own, which says while it is closed what is chosen of them. */
  const foldOf = (key: string, title: string, options: readonly string[]) => ({
    key,
    title,
    summary:
      options
        .filter((option) => chosen.includes(option))
        .map(wordsOf)
        .join(", ") || undefined,
    panel: (
      <View className="gap-[10px]">
        <OptionPills options={options} kept={kept} draw={choice} />
        {limitSaid(options)}
      </View>
    ),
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
        {limitSaid(["other"])}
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
        value={number ?? heightStart()}
        shown={shown}
        downLabel={t("profile.number.down")}
        upLabel={t("profile.number.up")}
        canDown={number === undefined || number > spec.min}
        canUp={number === undefined || number < spec.max}
        // The first press sets the average; every later one moves by one.
        onChange={(next) =>
          setField(
            number === undefined ? heightStart() : Math.min(spec.max, Math.max(spec.min, next)),
          )
        }
      />
    ) : (
      <Wheel
        min={spec.min}
        max={spec.max}
        value={number ?? heightStart()}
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
    <Question ref={field === "university" ? brought : undefined}>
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
        <OptionPills
          // Another level is another list: it starts from its own first ten.
          key={draft.fields.education}
          // One stored beside a level that does not offer it stands last, to be taken back.
          options={[
            ...(offered ?? []),
            ...SCHOOLS.filter((school) => chosen.includes(school) && !offered?.includes(school)),
          ]}
          kept={kept}
          draw={choice}
        />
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
