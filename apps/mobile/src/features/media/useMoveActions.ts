import { useT } from "@/lib/locale";

/**
 * The moves a photo offers a screen reader or a switch user (#179): the drag's,
 * as named actions on every photo of a grid, so a gesture is never the only way
 * (CLAUDE.md Accessibility). A move that cannot happen, earlier from the first
 * place or later from the last, changes nothing.
 */
export function useMoveActions(): { name: "moveEarlier" | "moveLater"; label: string }[] {
  const { t } = useT();
  return [
    { name: "moveEarlier", label: t("photos.moveEarlier") },
    { name: "moveLater", label: t("photos.moveLater") },
  ];
}
