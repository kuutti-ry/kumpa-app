import {
  contactDetailsIn,
  onOneLine,
  PROFILE_FIELD_KEYS,
  PROFILE_FIELDS,
  type ProfileFields,
} from "@kuutti/schema";
import type { ComponentProps } from "react";
import { View } from "react-native";
import { Notice } from "@/components/Notice";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/locale";
import { cn } from "@/lib/utils";

/** Whether any of the texts carries a way to reach the person, which the API refuses by the same rule (ADR-009 §3). */
export const carriesContact = (...texts: readonly (string | null | undefined)[]): boolean =>
  texts.some((text) => text != null && contactDetailsIn(text) !== null);

/** The answers the person writes themselves, the job title and the name of a school abroad: what a page of them checks. */
export const writtenIn = (fields: ProfileFields): (string | undefined)[] =>
  PROFILE_FIELD_KEYS.filter((key) => PROFILE_FIELDS[key].kind === "text").map(
    (key) => fields[key] as string | undefined,
  );

/**
 * A field of the person's own words for their card. What the plain-text rule
 * refuses is said under the field while it is typed, not once the page is left
 * (the maintainer, 28/12/2026), so a page of several fields shows which one it
 * is; the page's way on waits until the words are right. The words run on
 * without line breaks (the maintainer, 01/01/2027): Return puts the keyboard
 * away, and a break pasted in becomes a space.
 */
export function OwnWords({
  value,
  className,
  accessibilityHint,
  onChangeText,
  ...props
}: ComponentProps<typeof Input> & { value: string }) {
  const { t } = useT();
  const words = carriesContact(value) ? t("profile.error.text_contact_details") : null;
  return (
    <View className="gap-[8px]">
      <Input
        submitBehavior="blurAndSubmit"
        returnKeyType="done"
        {...props}
        value={value}
        onChangeText={(text) => onChangeText?.(onOneLine(text))}
        className={cn(className, words !== null && "border-destructive focus:border-destructive")}
        // Heard again by whoever comes back to the field, the line under it having been said once.
        accessibilityHint={words ?? accessibilityHint}
      />
      {words !== null && (
        <Notice refused words={words} className="font-semibold text-destructive" />
      )}
    </View>
  );
}
