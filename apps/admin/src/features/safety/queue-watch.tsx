import { useT } from "@kuutti/i18n/react";
import { AdminOverview } from "@kuutti/schema";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { backgroundApi } from "../../lib/api.ts";
import { notifiable } from "./NotifyMe.tsx";
import { QUEUES } from "./queues.ts";

// While somebody is signed in and the panel is open in a tab, on whatever
// screen, it asks what waits every two minutes (#929, ADR-089 §8). The front
// page follows the answers, and where the browser may show notifications one
// says what is new, of every queue and in counts alone: it is read over a
// shoulder or on a shared screen. No service worker (ADR-025 §3), so nothing
// comes once the tab is closed, and a browser may slow a tab nobody looks at:
// the mails are what the promised answer rests on.

/** How often an open panel asks (the maintainer, 30/12/2026). How the panel shows it, so no row. */
export const LOOK_MS = 2 * 60_000;

/** One notification of the panel at a time: the next takes the place of one still on the screen. */
const TAG = "kumpa-admin-queues";

const Latest = createContext<AdminOverview | null>(null);

/** The answer to the panel's last look, null before the first. */
export const useLatestLook = () => useContext(Latest);

export function QueueWatch({ children }: { children: ReactNode }) {
  const { t } = useT();
  const navigate = useNavigate();
  const [latest, setLatest] = useState<AdminOverview | null>(null);

  const notify = (overview: AdminOverview) => {
    const news = overview.queues.filter((q) => q.fresh);
    if (news.length === 0 || !notifiable() || Notification.permission !== "granted") return;
    const [first] = news;
    // One queue opens its own screen, several the front page, which has them all.
    const path = first && news.length === 1 ? QUEUES[first.queue].path : "/";
    const notification = new Notification(t("admin.title"), {
      body: news.map((q) => t(QUEUES[q.queue].fresh, { fresh: q.fresh ?? 0 })).join("\n"),
      tag: TAG,
    });
    notification.onclick = () => {
      window.focus();
      navigate(path);
      notification.close();
    };
  };
  // Read when a look lands: the router hands out another `navigate` on every screen.
  const current = useRef(notify);
  current.current = notify;

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // What this tab has seen up to, by the API's clock, and what any tab has told of up to.
    // The tabs say it to one another, and nothing is kept once they close.
    let seen: string | undefined;
    let told = "";
    const tabs = new BroadcastChannel(TAG);
    tabs.onmessage = (event: MessageEvent<string>) => {
      told = event.data;
    };
    const look = async () => {
      // The first look tells of nothing: what waits already is on the front page. What came in the
      // ten seconds before it may still be told of by the second (the API's SETTLE_MS).
      const since = seen && told > seen ? told : seen;
      const before = told;
      try {
        const { data } = await backgroundApi.GET("/admin/overview", {
          params: { query: since ? { since } : {} },
        });
        if (stopped) return;
        if (data) {
          const overview = AdminOverview.parse(data);
          setLatest(overview);
          if (!since) seen = overview.now;
          // Unless another tab told of the same meanwhile: this one then goes on from there.
          else if (told === before) {
            seen = overview.now;
            tabs.postMessage(overview.now);
            current.current(overview);
          }
        }
      } catch (error) {
        console.error("queue watch failed", error);
      }
      if (!stopped) timer = setTimeout(look, LOOK_MS);
    };
    void look();
    return () => {
      stopped = true;
      clearTimeout(timer);
      tabs.close();
    };
  }, []);

  return <Latest.Provider value={latest}>{children}</Latest.Provider>;
}
