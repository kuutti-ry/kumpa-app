import { ADMIN_WRITER, expect, signIn, test } from "./fixtures.ts";

// The roles e2e/run.ts gave with the maintainer's command line, read back by an admin (#192): each
// is a row naming who did it, here everybody by their own hand, as a database's first admin is made.
test("an admin reads in the audit log which staff roles were given, to whom and by whom", async ({
  page,
}) => {
  await signIn(page, ADMIN_WRITER, "/audit");
  await page.getByLabel("What", { exact: true }).fill("role.grant");
  await page.getByRole("button", { name: "Show" }).click();
  const rows = page.getByRole("table", { name: "Audit log" }).locator("tbody tr");
  await expect(rows).toHaveCount(3);
  for (const [index, role] of ["admin", "admin", "moderator"].entries()) {
    const cells = rows.nth(index).getByRole("cell");
    await expect(cells.nth(5)).toHaveText(`Given the role ${role}.`);
    const actor = await cells.nth(1).textContent();
    await expect(cells.nth(4)).toHaveText(`identity ${actor}`);
  }
});
