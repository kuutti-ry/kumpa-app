import { expect, signInAsModerator, test } from "./fixtures.ts";

// The voice answers' queue (ADR-086 §4): locally nothing turns speech into text, so every
// recording waits for a person. What only a browser shows: that a recording plays at all under the
// host's media-src, which names the API's origin alone (the S3 stand-in joins it in this run,
// e2e/run.ts), and that the decision waits for it.

test("a moderator approves a voice answer once it has played, and rejects another for a reason", async ({
  page,
}) => {
  await signInAsModerator(page, "/voices");
  const total = page.getByText(/^(\d+ waiting|Nothing waiting)$/);
  await expect(total).toHaveText("2 waiting");
  const items = page.getByRole("main").getByRole("list").first().locator(":scope > li");
  const first = items.filter({ hasText: "My worst joke" });
  const second = items.filter({ hasText: "A word in my dialect" });

  // Nothing plays and nothing is asked for by itself.
  await expect(page.locator("audio")).toHaveCount(0);
  const approve = first.getByRole("button", { name: "Approve" });
  await expect(approve).toBeDisabled();
  await first.getByRole("button", { name: "Listen" }).click();
  await expect(approve).toBeEnabled();
  const player = first.locator("audio");
  await expect
    .poll(() => player.evaluate((audio: HTMLAudioElement) => audio.currentTime))
    .toBeGreaterThan(0);
  expect(await player.evaluate((audio: HTMLAudioElement) => audio.duration)).toBeCloseTo(1.5, 1);

  // `items` finds a decided one no more, whose line says only what was decided.
  await approve.click();
  await expect(page.getByText("Approved", { exact: true })).toBeFocused();
  await expect(total).toHaveText("1 waiting");

  await second.getByRole("button", { name: "Reject…" }).click();
  const reject = second.getByRole("button", { name: "Reject this recording" });
  await expect(reject).toBeDisabled();
  await second.getByLabel("Reason the person is told").selectOption({ index: 1 });
  await reject.click();
  await expect(page.getByText("Rejected", { exact: true })).toBeVisible();
  await expect(total).toHaveText("Nothing waiting");
});
