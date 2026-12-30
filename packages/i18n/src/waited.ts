import type { TFunction } from "./instance.ts";

const HOUR_MS = 3_600_000;

/**
 * How long something has waited, or may, in the coarsest unit that still says
 * it: the panel (#303) and the mail to staff (#929) in the same words.
 */
export function waitedFor(t: TFunction, ms: number): string {
  const hours = Math.floor(ms / HOUR_MS);
  if (hours < 1) return t("admin.age.lessThanHour");
  if (hours < 48) return t("admin.age.hours", { hours });
  return t("admin.age.days", { days: Math.floor(hours / 24) });
}
