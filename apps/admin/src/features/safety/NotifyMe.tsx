import { useT } from "@kuutti/i18n/react";
import { Bell } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button.tsx";
import { useStatusFocus } from "./status-focus.ts";

/**
 * Whether a page of this browser can show a notification by itself. Safari on
 * an iPhone has none in a tab, and the browsers of Android refuse one that
 * comes from no service worker, which the panel has none of (ADR-025 §3).
 */
export const notifiable = () =>
  "Notification" in window && !/Android/.test(window.navigator.userAgent);

/**
 * The front page's way to the browser's own question (#929): asked only when
 * somebody presses the button, never on opening the panel. The mails go out
 * whatever the answer (ADR-089).
 */
export function NotifyMe() {
  const { t } = useT();
  const [permission, setPermission] = useState(() =>
    notifiable() ? Notification.permission : null,
  );
  const [asked, setAsked] = useState(false);
  const line = useStatusFocus(asked);
  if (permission === "default") {
    const ask = async () => {
      const answer = await Notification.requestPermission();
      setAsked(answer !== "default");
      setPermission(answer);
    };
    return (
      <Button variant="outline" onClick={() => void ask()}>
        <Bell aria-hidden="true" />
        {t("admin.notify.ask")}
      </Button>
    );
  }
  // Allowed is said once, as the answer to the button. Blocked stays: the browser asks no more.
  if (permission !== "denied" && !asked) return null;
  return (
    <p ref={line} tabIndex={-1} className="text-sm text-muted-foreground">
      {t(permission === "denied" ? "admin.notify.blocked" : "admin.notify.on")}
    </p>
  );
}
