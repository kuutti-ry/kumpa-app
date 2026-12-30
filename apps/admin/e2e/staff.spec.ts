import { ADMIN_APPROVER, expect, signIn, signInAsModerator, test } from "./fixtures.ts";

// The staff list and its nicknames (#929) against the real API: what each role reads, whose
// nickname each may set, and the step that sets one, by keyboard alone.
test("a moderator names themselves in the staff list, and only an admin names an admin", async ({
  page,
  browser,
}) => {
  await signInAsModerator(page);
  await page
    .getByRole("navigation", { name: "Screens" })
    .getByRole("link", { name: "Staff", exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 2, name: "Staff" })).toBeFocused();
  const table = page.getByRole("table", { name: "Staff" });
  await expect(table.getByRole("columnheader")).toHaveText(["Nickname", "Role", "Account id"]);
  // The moderator, and the two admins, whose nicknames are not the moderator's to set.
  await expect(table.getByRole("row")).toHaveCount(4);
  await expect(table.getByRole("button")).toHaveCount(1);
  const own = table.getByRole("row").filter({ hasText: "You" });
  await own.getByRole("button").focus();
  await page.keyboard.press("Enter");
  const step = page.getByRole("dialog", { name: /^Edit nickname: / });
  await expect(step.getByRole("textbox", { name: "Nickname" })).toBeFocused();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Mikke");
  await page.keyboard.press("Enter");
  await expect(step).toHaveCount(0);
  await expect(own.getByRole("button", { name: "Edit nickname: Mikke" })).toBeFocused();

  // An admin, signed in elsewhere, reads it, and has the record and everybody's Edit.
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const admin = await context.newPage();
  await signIn(admin, ADMIN_APPROVER, "/staff");
  const theirs = admin.getByRole("table", { name: "Staff" });
  await expect(theirs.getByRole("columnheader")).toHaveText([
    "Nickname",
    "Role",
    "Account id",
    "Last sign-in",
    "Granted",
    "By",
    "Identity",
  ]);
  await expect(theirs.getByRole("button")).toHaveCount(3);
  await theirs.getByRole("button", { name: "Edit nickname: Mikke" }).click();
  await admin.getByRole("textbox", { name: "Nickname" }).fill("");
  await admin.getByRole("button", { name: "Save" }).click();
  await expect(theirs.getByText("Mikke")).toHaveCount(0);
  await context.close();

  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(own).toBeVisible();
  await expect(table.getByText("Mikke")).toHaveCount(0);
});
