import {
  PROMPT_ANSWER_MAX,
  PROMPTS_FOR_COMPLETENESS,
  PROMPTS_MAX,
  type PromptAnswer,
  type PromptKey,
} from "@kuutti/schema";
import Plus from "lucide-react-native/icons/plus";
import RefreshCw from "lucide-react-native/icons/refresh-cw";
import { useEffect, useState } from "react";
import { BackHandler, Platform, Pressable, View } from "react-native";
import { sayAloud } from "@/components/Notice";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { readPreference, writePreference } from "@/lib/preferences";
import { cn } from "@/lib/utils";
import { TOUCH_TARGET } from "@/theme/a11y";
import { useHapticTap } from "@/theme/haptics";
import { PRESS_FILL } from "@/theme/looks";
import { promptKey } from "./keys";
import { OwnWords } from "./OwnWords";
import { type Deck, deckOf, newDeck, pageOf } from "./prompt-deck";

type Prompts = readonly PromptAnswer[];

/**
 * The questions a person answers about themselves, three to six (#891; #47,
 * ADR-009 §4), and the list they are picked from, ten of the hundred at a time
 * in an order of this phone's own (`prompt-deck.ts`). The walk before the bank,
 * onboarding's step and the profile's Questions share it, each drawing it in
 * its own page: while the list is `open`, `choices` with `corner`, the button
 * that brings the next ten, at the page's top; else `cards`, one for each
 * question picked. With none picked there is only the list, which is then the
 * page itself.
 */
export function usePrompts(prompts: Prompts, onPrompts: (next: PromptAnswer[]) => void) {
  const { t } = useT();
  const tap = useHapticTap();
  /** What the list is open for: another question, or a new one in the place of one picked. */
  const [picking, setPicking] = useState<"more" | PromptKey | null>(null);
  /** The question just picked, until its field has taken the keyboard: picking one is beginning to write. */
  const [begun, setBegun] = useState<PromptKey | null>(null);
  const [deck, setDeck] = useState<Deck | null>(null);
  const turn = (next: Deck) => {
    setDeck(next);
    void writePreference("promptDeck", JSON.stringify(next));
  };
  useEffect(() => {
    let live = true;
    void readPreference("promptDeck").then((raw) => {
      if (!live) return;
      const kept = deckOf(raw);
      const mine = kept ?? newDeck();
      setDeck(mine);
      if (kept === null) void writePreference("promptDeck", JSON.stringify(mine));
    });
    return () => {
      live = false;
    };
  }, []);

  // Read in a moment: the list is empty until then, and shuffled once for good.
  const page =
    deck &&
    pageOf(
      deck,
      prompts.map((prompt) => prompt.key),
    );
  const open = picking !== null || prompts.length === 0;
  const over = open && prompts.length > 0;
  // Android's back key closes that list as its arrow does, wherever it stands,
  // and leaves nothing else; no other platform has the key, and the web warns
  // at a listener.
  useEffect(() => {
    if (!over || Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setPicking(null);
      return true;
    });
    return () => subscription.remove();
  }, [over]);
  const pick = (key: PromptKey) => {
    tap();
    onPrompts(
      prompts.some((prompt) => prompt.key === picking)
        ? // Another question takes the answer already written with it: the person's own words are never thrown away.
          prompts.map((prompt) => (prompt.key === picking ? { ...prompt, key } : prompt))
        : [...prompts, { key, answer: "" }],
    );
    setBegun(key);
    setPicking(null);
  };

  return {
    open,
    /** Whether the list stands over the cards, with a way back to them. */
    over,
    /** What the list over the cards is for, as its page's title. */
    title: t(
      picking === null || picking === "more"
        ? "profile.prompts.pick"
        : "profile.prompts.changeButton",
    ),
    close: () => setPicking(null),
    /** Moves with the ten shown: a page starts at its top. */
    at: deck?.at ?? 0,
    corner: (
      <Button
        variant="outline"
        size="icon"
        accessibilityLabel={t("profile.prompts.others")}
        disabled={page === null}
        onPress={() => {
          if (!deck || !page) return;
          tap();
          turn({ ...deck, at: page.next });
          sayAloud(t("profile.prompts.othersShown"));
        }}
      >
        <Icon as={RefreshCw} strokeWidth={2.5} />
      </Button>
    ),
    choices: (
      <View className="gap-[10px]">
        {page?.keys.map((key) => (
          <Button key={key} variant="option" size="row" onPress={() => pick(key)}>
            {t(promptKey(key))}
          </Button>
        ))}
      </View>
    ),
    cards: (
      <View className="gap-[14px]">
        {/* Over the answers, so that one more is always the next thing to do (the maintainer, 28/12/2026). */}
        {prompts.length < PROMPTS_MAX && (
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
              setPicking("more");
            }}
          >
            <Icon as={Plus} size={18} strokeWidth={3} />
            <Text className="shrink font-bold text-control">{t("profile.prompts.pick")}</Text>
          </Pressable>
        )}
        {/* The question just picked stands first and those answered go down; the card keeps the order they were picked in. */}
        {[...prompts].reverse().map((prompt) => {
          const question = t(promptKey(prompt.key));
          // Three stay (#891): the third changes for another question, and only a fourth goes.
          const goes = prompts.length > PROMPTS_FOR_COMPLETENESS;
          return (
            <Card key={prompt.key}>
              <CardContent className="gap-[10px]">
                <Text variant="question">{question}</Text>
                <OwnWords
                  accessibilityLabel={t("profile.prompts.answer", { prompt: question })}
                  placeholder={t("profile.prompts.placeholder")}
                  value={prompt.answer}
                  maxLength={PROMPT_ANSWER_MAX}
                  multiline
                  autoFocus={prompt.key === begun}
                  onFocus={() => setBegun(null)}
                  onChangeText={(answer) =>
                    onPrompts(prompts.map((p) => (p.key === prompt.key ? { ...p, answer } : p)))
                  }
                />
                <Button
                  variant="link"
                  className="self-center"
                  accessibilityLabel={t(
                    goes ? "profile.prompts.remove" : "profile.prompts.change",
                    { prompt: question },
                  )}
                  onPress={() => {
                    tap();
                    if (goes) onPrompts(prompts.filter((p) => p.key !== prompt.key));
                    else setPicking(prompt.key);
                  }}
                >
                  {t(goes ? "profile.prompts.removeButton" : "profile.prompts.changeButton")}
                </Button>
              </CardContent>
            </Card>
          );
        })}
      </View>
    ),
  };
}
