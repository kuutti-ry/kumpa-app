import type { LikeAnchor, QueueChoice, QueueReason } from "@kuutti/schema";
import type { LucideIcon } from "lucide-react-native";
import Bookmark from "lucide-react-native/icons/bookmark";
import Check from "lucide-react-native/icons/check";
import Undo2 from "lucide-react-native/icons/undo-2";
import { type ReactNode, useState } from "react";
import { Pressable, View, type ViewStyle } from "react-native";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { partWords } from "@/features/profile";
import { single } from "@/lib/double-tap";
import { useT } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { DECORATIVE, MINIMUM_TARGET } from "@/theme/a11y";
import { HARD_SHADOW, useHardShadow } from "@/theme/shadow";
import type { DecisionIcons } from "./faceButtons";
import { Silver } from "./Silver";
import { ShootingStar } from "./shooting-star";
import type { QueueCard } from "./useQueue";

/** A card that answers somebody's like takes a like back, never a star (ADR-039 §2). */
export const ANSWERS_A_LIKE: ReadonlySet<QueueReason> = new Set(["liked_you", "fish"]);

/** A disc's width in points in the one-handed column; side by side each has a third of the row, 92 at most. */
const COLUMN_DISC = 56;

/** Whether the card offers the star: one that answers nobody's like, while a star can go today or on the card that holds it (#475). */
export function offersStar(card: QueueCard, fishToSend: boolean, likesLeft: number): boolean {
  const { reason, decision } = card.entry;
  if (ANSWERS_A_LIKE.has(reason)) return false;
  // A star counts in the day's likes, so with none left it can go only on a
  // card whose like is paid for (#503, the maintainer's of 01/11/2026).
  return decision === "fish" || (fishToSend && (likesLeft > 0 || decision === "like"));
}

/**
 * The shooting star, over the corner of the first photo and apart from the three
 * decisions at the foot (the maintainer, 01/01/2027): a like with a mark (#378,
 * ADR-039), once a week, so it is not among what is pressed on every card. Its
 * icon alone, on top of the card, so that it takes no room; its words are what a screen
 * reader says. Its place is the same for both hands and in one-handed mode.
 * Sent, on a card Undo brought back, it carries the check, and is heard as what a
 * press then does, which is to take it back.
 */
export function StarButton({
  sent,
  busy,
  anchor,
  onPress,
}: {
  sent: boolean;
  busy: boolean;
  anchor: LikeAnchor | null;
  onPress: () => void;
}) {
  const { t } = useT();
  return (
    <Button
      variant="secondary"
      size="icon"
      className="rounded-full bg-silver p-[14px]"
      accessibilityLabel={t(sent ? "queue.star.takeBack" : "queue.fish")}
      accessibilityHint={anchor && !sent ? partWords(t, "queue.anchor", anchor) : undefined}
      accessibilityState={{ disabled: busy }}
      disabled={busy}
      onPress={onPress}
    >
      {!busy && <Silver />}
      {/* In a View of its own: in a browser the metal would lie over the bare icon. */}
      <View>
        <Icon
          as={ShootingStar}
          size={26}
          strokeWidth={2.25}
          className={busy ? undefined : "text-silver-foreground"}
        />
      </View>
      {sent && <Stands className="-right-[6px] -top-[6px]" />}
    </Button>
  );
}

/**
 * The three decisions over the bottom of a card (#82, #681; the maintainer,
 * 01/01/2027: no, save, yes): three large round buttons of one size, close
 * together in the middle, Pass, Later and Like. Later has the bookmark that says saved for
 * later everywhere else, and a colour between the other two's. Each keeps its
 * place on every card. Mirrored for the left hand. One-handed, a column on that
 * hand's side: the same buttons, smaller, each with its word beside it,
 * Like nearest the thumb and Undo, which comes and goes, at the top, so that the
 * rest never move.
 *
 * Each has its icon and its word, and the one that stands, on a card Undo
 * brought back, carries a check until another button is pressed. They float with
 * no band behind them, so the card shows between them and scrolls under them.
 * On a card whose star stands the three have nothing to say, since a star is the
 * most one can send (the maintainer, 01/01/2027): two others are in their place,
 * which take it back, and so bring the three again, or keep it and go on. The
 * second tap of a double one does nothing (`single`): it would land on what has
 * come to the same place, another button or the next person.
 * The part a like will name (#463) is a line of its own above them all, with
 * Clear, and Like says it as its hint. How many of the day's likes are left
 * stands over the card, beside its reason, and the star on the first photo
 * (`StarButton`).
 */
export function DecisionBar({
  card,
  busy,
  left,
  oneHanded,
  icons,
  onUndo,
  anchor,
  onClear,
  onChoose,
  onTakeBack,
}: {
  card: QueueCard;
  busy: boolean;
  left: boolean;
  oneHanded: boolean;
  /** Like's and Pass's icons, in the person's style (#520); nothing else changes with it. */
  icons: DecisionIcons;
  /** One-handed, Undo comes down here from the header; none while there is nothing to undo. */
  onUndo?: () => void;
  /** The part of the card a like will name (#463), or none. */
  anchor: LikeAnchor | null;
  onClear: () => void;
  onChoose: (card: QueueCard, decision: QueueChoice) => void;
  /** Only on a card whose star stands. */
  onTakeBack?: () => void;
}) {
  const { t } = useT();
  const { entry } = card;
  const naming = anchor ? partWords(t, "queue.anchor", anchor) : undefined;
  const beside = oneHanded ? (left ? ("right" as const) : ("left" as const)) : undefined;
  const choice = (decision: QueueChoice) => ({
    beside,
    selected: entry.decision === decision,
    disabled: busy,
    onPress: single(() => onChoose(card, decision)),
  });
  const pass = <Disc key="pass" label={t("queue.pass")} icon={icons.pass} {...choice("pass")} />;
  const later = (
    <Disc key="later" label={t("queue.skip")} icon={Bookmark} fill="later" {...choice("skip")} />
  );
  const like = (
    <Disc
      key="like"
      label={t("queue.like")}
      icon={icons.like}
      fill="like"
      hint={naming}
      {...choice("like")}
    />
  );
  // From the one away from the thumb to the one at it, in the row and in the column alike.
  const star = onTakeBack && [
    <Disc
      key="take-back"
      label={t("queue.star.takeBack")}
      icon={Undo2}
      beside={beside}
      disabled={busy}
      onPress={single(onTakeBack)}
    />,
    <Disc
      key="keep"
      label={t("queue.star.keep")}
      icon={Check}
      fill="like"
      beside={beside}
      disabled={busy}
      onPress={single(() => onChoose(card, "fish"))}
    />,
  ];
  const row = star ?? [pass, later, like];
  return (
    <View pointerEvents="box-none" className="gap-3">
      {naming && (
        <View className="flex-row items-center gap-2 self-stretch rounded-[16px] border-2 border-solid border-stroke bg-card pl-[14px]">
          <Text testID="queue-anchor" className="flex-1">
            {naming}
          </Text>
          <Button
            variant="ghost"
            accessibilityLabel={t("queue.anchor.clearLabel")}
            onPress={onClear}
          >
            {t("queue.anchor.clear")}
          </Button>
        </View>
      )}
      {oneHanded ? (
        <Column left={left}>
          {onUndo && <UndoDisc left={left} onUndo={onUndo} />}
          {star ?? [later, pass, like]}
        </Column>
      ) : (
        <View
          testID="queue-row"
          pointerEvents="box-none"
          className="flex-row items-start justify-center gap-[20px]"
        >
          {left ? row.reverse() : row}
        </View>
      )}
    </View>
  );
}

/** One-handed mode's column, on the hand's side. */
function Column({ left, children }: { left: boolean; children: ReactNode }) {
  return (
    <View
      testID="queue-one-handed"
      pointerEvents="box-none"
      className={cn("gap-[10px]", left ? "items-start self-start" : "items-end self-end")}
    >
      {children}
    </View>
  );
}

function UndoDisc({ left, onUndo }: { left: boolean; onUndo: () => void }) {
  const { t } = useT();
  return (
    <Disc
      label={t("queue.undo")}
      spoken={t("queue.undo.label")}
      icon={Undo2}
      beside={left ? "right" : "left"}
      onPress={onUndo}
    />
  );
}

/**
 * One-handed, Undo stays at the thumb when no card is left to decide: after the
 * queue's last decision it can still be taken back (ADR-034 §5).
 */
export function UndoAlone({ left, onUndo }: { left: boolean; onUndo: () => void }) {
  return (
    <Column left={left}>
      <UndoDisc left={left} onUndo={onUndo} />
    </Column>
  );
}

/** The check at the corner of the choice that stands, on a card Undo brought back. */
function Stands({ className }: { className: string }) {
  return (
    <View
      testID="decision-stands"
      className={cn(
        "absolute h-[24px] w-[24px] items-center justify-center rounded-full border-2 border-solid border-stroke bg-foreground",
        className,
      )}
      {...DECORATIVE}
    >
      <Icon as={Check} size={14} strokeWidth={3.5} className="text-background" />
    </View>
  );
}

/** Where a pressed disc sits: in its own hard shadow, which it covers. */
const SUNK: ViewStyle = {
  transform: [{ translateX: HARD_SHADOW.control.x }, { translateY: HARD_SHADOW.control.y }],
};

/** Later's is Like's salmon at about half its strength; the high-contrast sets have only the ground's fill there. */
const FILLS = {
  plain: { disc: "bg-card", icon: "text-foreground" },
  later: { disc: "bg-chip-2", icon: "text-foreground" },
  like: { disc: "bg-primary", icon: "text-primary-foreground" },
} as const;

/**
 * A round button: a disc in the ink's outline on its hard shadow with its word
 * under it, or beside it in the one-handed column, on the ground's fill, so the
 * meaning rests on neither the icon nor the colour. The word is inside the
 * press, so a tap on it decides as a tap on the disc does, and a screen reader
 * meets one button. The choice that stands carries a check at the disc's
 * corner, and is heard as selected. Busy, the disc is drawn as every disabled
 * control is, a dashed outline with no fill, never faded.
 *
 * Under a disc each word is a line of its own, so "Hoppa över" breaks only
 * between its words (#753), and one wider than its room, the disc's width and
 * some of the gap at each side, shrinks to fit rather than break (#467). Like ScreenHeader's title, it has no
 * fixed line height: iOS seats a shrunk font at the foot of the line height set
 * for the font before it shrank (the size's tracking is given back, which a
 * size with its own line height leaves out). The web preview cannot shrink text.
 */
function Disc({
  label,
  spoken,
  icon,
  fill = "plain",
  beside,
  hint,
  selected,
  disabled = false,
  onPress,
}: {
  label: string;
  /** What a screen reader says where the word alone is not enough. */
  spoken?: string;
  icon: LucideIcon;
  fill?: keyof typeof FILLS;
  /** The word stands on this side of the disc, and not under it. */
  beside?: "left" | "right";
  /** Like's: the part of the card it will name (#463). */
  hint?: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const shadow = useHardShadow(HARD_SHADOW.control);
  const [pressed, setPressed] = useState(false);
  const words = cn(
    "text-center font-semibold text-label/[normal] tracking-[0.15px]",
    disabled && "text-muted-foreground",
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken ?? label}
      accessibilityHint={hint}
      accessibilityState={selected === undefined ? { disabled } : { selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      className={cn(
        "items-center",
        beside === undefined ? "max-w-[92px] flex-1 gap-2" : "gap-3",
        beside === "left" && "flex-row-reverse",
        beside === "right" && "flex-row",
      )}
      style={MINIMUM_TARGET}
    >
      <View
        className={cn(
          "aspect-square items-center justify-center rounded-full border-[2.5px]",
          beside === undefined && "w-full",
          disabled
            ? "border-dashed border-input bg-transparent"
            : cn("border-solid border-stroke", FILLS[fill].disc),
        )}
        style={[beside && { width: COLUMN_DISC }, pressed || disabled ? SUNK : shadow]}
      >
        <Icon
          as={icon}
          size={beside ? 25 : 34}
          strokeWidth={2.5}
          className={disabled ? "text-muted-foreground" : FILLS[fill].icon}
        />
        {selected && <Stands className={beside ? "-right-[6px] -top-[6px]" : "right-0 top-0"} />}
      </View>
      {beside ? (
        <View className="rounded-full bg-background px-[10px] py-[3px]">
          <Text variant="small" className={words}>
            {label}
          </Text>
        </View>
      ) : (
        // The word reaches into the gap at each side, which "Myöhemmin" needs on a narrow phone, and never meets its neighbour.
        <View pointerEvents="box-none" className="-mx-[8px] items-center self-stretch">
          <View className="flex-row flex-wrap justify-center gap-x-[4px] rounded-[12px] bg-background px-[6px]">
            {label.split(" ").map((word) => (
              <Text
                key={word}
                variant="small"
                className={words}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                {word}
              </Text>
            ))}
          </View>
        </View>
      )}
    </Pressable>
  );
}
