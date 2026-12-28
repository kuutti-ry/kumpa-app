import {
  PROMPT_ANSWER_MAX,
  PROMPT_KEYS,
  PROMPTS_MAX,
  type ProfileUpdate,
  type PromptAnswer,
  type PromptKey,
} from "@kuutti/schema";
import Plus from "lucide-react-native/icons/plus";
import { Pressable, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { TOUCH_TARGET } from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";
import { PRESS_FILL } from "@/theme/looks";
import { promptKey } from "./keys";

type Prompts = Pick<ProfileUpdate, "prompts">;

/**
 * The prompts of the profile (#47, ADR-009 §4): each picked one a card with
 * its text, and while fewer than three are
 * taken the way to the list of the rest (`PromptChoices`), a page of its own as
 * the designers' wireframe has it. The prompts section and the prompts step of
 * the walk before the bank share them, and each says how many are answered in
 * its own place: the section over them, the step at its foot.
 */
export function PromptsEditor({
  draft,
  update,
  onAdd,
}: {
  draft: Prompts;
  update: (patch: { prompts: PromptAnswer[] }) => void;
  /** Opens the list of questions still to pick. */
  onAdd: () => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  return (
    <View className="gap-[14px]">
      {draft.prompts.map((prompt) => {
        const question = t(promptKey(prompt.key));
        return (
          <Card key={prompt.key}>
            <CardContent className="gap-[10px]">
              <Text variant="question">{question}</Text>
              <Input
                accessibilityLabel={t("profile.prompts.answer", { prompt: question })}
                placeholder={t("profile.prompts.placeholder")}
                value={prompt.answer}
                maxLength={PROMPT_ANSWER_MAX}
                multiline
                onChangeText={(answer) =>
                  update({
                    prompts: draft.prompts.map((p) =>
                      p.key === prompt.key ? { ...p, answer } : p,
                    ),
                  })
                }
              />
              <Button
                variant="link"
                className="self-center"
                accessibilityLabel={t("profile.prompts.remove", { prompt: question })}
                onPress={() => {
                  tap();
                  update({ prompts: draft.prompts.filter((p) => p.key !== prompt.key) });
                }}
              >
                {t("profile.prompts.removeButton")}
              </Button>
            </CardContent>
          </Card>
        );
      })}
      {draft.prompts.length < PROMPTS_MAX && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("profile.prompts.pick")}
          className={cn(
            "flex-row items-center justify-center gap-[8px] rounded-[14px] border-2 border-dashed border-stroke p-[14px]",
            PRESS_FILL,
          )}
          style={{ minHeight: 84, minWidth: TOUCH_TARGET }}
          onPress={() => {
            tap();
            onAdd();
          }}
        >
          <Icon as={Plus} size={18} strokeWidth={3} />
          <Text className="shrink font-bold text-control">{t("profile.prompts.pick")}</Text>
        </Pressable>
      )}
    </View>
  );
}

/** The questions not taken yet, a row each: picking one is the way back. */
export function PromptChoices({
  draft,
  onPick,
}: {
  draft: Prompts;
  onPick: (key: PromptKey) => void;
}) {
  const { t } = useT();
  const tap = useHapticTap();
  const taken = new Set(draft.prompts.map((p) => p.key));
  return (
    <View className="gap-[10px]">
      {PROMPT_KEYS.filter((key) => !taken.has(key)).map((key) => (
        <Button
          key={key}
          variant="option"
          size="row"
          onPress={() => {
            tap();
            onPick(key);
          }}
        >
          {t(promptKey(key))}
        </Button>
      ))}
    </View>
  );
}
