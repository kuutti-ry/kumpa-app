import { BIO_MAX, type ProfileUpdate } from "@kuutti/schema";
import { View } from "react-native";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { UNSPOKEN } from "@/theme/a11y";
import { captionOf } from "./keys";
import { OwnWords } from "./OwnWords";

/** A few words about oneself (#47), nobody's to need: the basics' and onboarding's page for them (#146) share it. */
export function BioEditor({
  draft,
  update,
  untitled = false,
}: {
  draft: Pick<ProfileUpdate, "bio">;
  update: (patch: Pick<ProfileUpdate, "bio">) => void;
  /** Its screen's own title names it and its caption stands there, so neither is written over it again. */
  untitled?: boolean;
}) {
  const { t } = useT();
  return (
    <View className="gap-[10px]">
      {!untitled && (
        <View className="gap-[4px]">
          <Text variant="question">{t("profile.bio.label")}</Text>
          <Text variant="muted">{captionOf(t, "bio")}</Text>
        </View>
      )}
      <OwnWords
        accessibilityLabel={t("profile.bio.label")}
        placeholder={t("profile.bio.placeholder")}
        value={draft.bio ?? ""}
        maxLength={BIO_MAX}
        multiline
        // Room for seven lines and more as the bio grows: a capped field scrolled
        // its start out of sight at large text sizes (10/10/2026).
        className="min-h-[190px] rounded-[14px] border-stroke"
        onChangeText={(text) => update({ bio: text.length > 0 ? text : null })}
      />
      {/* Decoration while one types: a count said at every letter would talk over the letters. */}
      <Text {...UNSPOKEN} variant="muted" className="text-right text-caption">
        {t("profile.bio.count", { typed: draft.bio?.length ?? 0, max: BIO_MAX })}
      </Text>
    </View>
  );
}
