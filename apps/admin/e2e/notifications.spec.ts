import { expect, signInAsModerator, test } from "./fixtures.ts";

// The panel left open (#929, ADR-089 §8): it asks what waits by itself, under the host's CSP and
// with no service worker, and the browser shows a notification of what is new. What the computer
// draws is outside the page, so the flow reads what the browser was asked to show and presses that.
// Headless Chromium says "denied" whatever a flow grants, so the person's yes is the flow's own.

type Shown = { title: string; body: string; press: () => void };
type Panel = typeof globalThis & { shown: Shown[] };

test("a panel left open says what came in, and pressing it opens the queue", async ({ page }) => {
  const { E2E_API_URL: api, E2E_WRITER_TOKEN: writer } = process.env;
  await page.addInitScript(() => {
    const shown: Shown[] = [];
    Object.assign(globalThis, { shown });
    window.Notification = class extends Notification {
      static override get permission(): NotificationPermission {
        return "granted";
      }
      constructor(title: string, options?: NotificationOptions) {
        super(title, options);
        shown.push({
          title,
          body: options?.body ?? "",
          press: () => this.dispatchEvent(new Event("click")),
        });
      }
    };
  });
  await page.clock.install();
  await signInAsModerator(page, "/staff");
  await expect(page.getByRole("heading", { name: "Staff" })).toBeVisible();

  const sent = await fetch(`${api}/feedback`, {
    method: "POST",
    headers: { authorization: `Bearer ${writer}`, "content-type": "application/json" },
    body: JSON.stringify({
      kind: "idea",
      text: "A wider heart, please.",
      appVersion: "0.170.0",
      platform: "ios",
      locale: "en",
    }),
  });
  expect(sent.ok).toBe(true);
  // The panel's two minutes pass at once. The API's ten seconds, in which a write may still be on
  // its way, are real, so the look that finds it is the first after them; what the run's setup made
  // just before the panel was opened may be told of first.
  const NEWS = "1 new feedback message";
  const told = () => page.evaluate(() => (globalThis as Panel).shown.map((n) => n.body));
  await expect
    .poll(
      async () => {
        await page.clock.fastForward("02:00");
        return told();
      },
      { timeout: 25_000, intervals: [2_000] },
    )
    .toContain(NEWS);
  const title = await page.evaluate((news) => {
    const notification = (globalThis as Panel).shown.find((n) => n.body === news);
    notification?.press();
    return notification?.title;
  }, NEWS);
  expect(title).toBe("Kumpa admin");
  await expect(page.getByRole("heading", { level: 2, name: "Feedback" })).toBeFocused();
  await expect(page.getByText("A wider heart, please.")).toBeVisible();
});

test("a browser that blocks notifications is told of, and the button is not there", async ({
  page,
}) => {
  await signInAsModerator(page);
  await expect(
    page.getByText("Notifications are blocked in this browser's settings."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Notify me in this browser" })).toHaveCount(0);
});
