import type { PlainMessageKey } from "@kuutti/i18n";
import type { OverviewQueue } from "@kuutti/schema";

type Fresh =
  | "admin.watch.reports"
  | "admin.watch.automaticBans"
  | "admin.watch.photos"
  | "admin.watch.voices"
  | "admin.watch.feedback";

/** Each queue's name on the front page, its screen, and what a notification says of what is new in it (#303, #929). */
export const QUEUES: Record<
  OverviewQueue["queue"],
  { label: PlainMessageKey; path: string; fresh: Fresh }
> = {
  reports: {
    label: "admin.overview.queue.reports",
    path: "/reports",
    fresh: "admin.watch.reports",
  },
  automatic_bans: {
    label: "admin.overview.queue.automaticBans",
    path: "/automatic-bans",
    fresh: "admin.watch.automaticBans",
  },
  photos: { label: "admin.overview.queue.photos", path: "/photos", fresh: "admin.watch.photos" },
  voices: { label: "admin.overview.queue.voices", path: "/voices", fresh: "admin.watch.voices" },
  feedback: {
    label: "admin.overview.queue.feedback",
    path: "/feedback",
    fresh: "admin.watch.feedback",
  },
};
