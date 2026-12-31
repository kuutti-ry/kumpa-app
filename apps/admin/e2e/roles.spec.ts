import { ADMIN_WRITER, expect, signIn, signInAsModerator, test } from "./fixtures.ts";

// A screen the role does not open (#302, #304): the menu leaves it out, and at its path it answers
// with its heading and the refusal, asking the API for nothing. The API's guard is what refuses
// (its route tests, per role); the panel never sends the request. The shell's own look at what
// waits (#929) goes on beside it, once.

for (const [path, heading] of [
  ["/matching", "Matching"],
  ["/announcements", "Announcements"],
  ["/config", "Tunables"],
  ["/audit", "Audit log"],
] as const) {
  test(`an admin's screen at ${path} is refused to a moderator without asking the API`, async ({
    page,
  }) => {
    // Straight to the screen, as from a link or a bookmark: the bank returns there, and no other
    // screen, the front page included, is ever shown to ask for anything.
    await signInAsModerator(page, path);
    await expect(page.getByRole("heading", { level: 2, name: heading })).toBeVisible();
    await expect(page.getByText("Your role does not allow this.")).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Screens" }).getByRole("link", { name: heading }),
    ).toHaveCount(0);

    // Loaded afresh, the shell checks the stored session (whoami) and looks at what waits, and the
    // screen asks nothing.
    const asked: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.startsWith("/admin/")) asked.push(request.url());
    });
    await page.reload();
    await expect(page.getByText("Signed in as moderator")).toBeVisible();
    await expect(page.getByText("Your role does not allow this.")).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(asked.map((url) => new URL(url).pathname)).toEqual(["/admin/whoami", "/admin/overview"]);
  });
}

// How many people there are (#929, ADR-013 §22), on the same front page: an admin's card, and a
// moderator's panel neither draws it nor asks for it.
test("the front page says how many people there are to an admin alone", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request) => asked.push(new URL(request.url()).pathname));
  await signInAsModerator(page);
  await expect(page.getByRole("table", { name: "Told Kumpa they found someone" })).toBeVisible();
  await expect(page.getByText("People on Kumpa")).toHaveCount(0);
  expect(asked).not.toContain("/admin/headcount");

  await page.getByRole("button", { name: "Sign out" }).click();
  await signIn(page, ADMIN_WRITER);
  const totals = page.getByRole("table", { name: "People on Kumpa" });
  await expect(totals.getByRole("row", { name: /^Accounts [1-9]\d*$/ })).toBeVisible();
  await expect(totals.getByRole("row", { name: /^Finished profiles [1-9]\d*$/ })).toBeVisible();
  // The cast is too small for all three groups to hold ten.
  await expect(
    page.getByText("Too few to show yet: each group needs at least 10 people."),
  ).toBeVisible();
});
