import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

test("navigation, local team management and privacy page work", async ({ page }) => {
  await expect(page.getByRole("heading", { name: "BOKAMOSO HoopsAnalytics" })).toBeVisible();

  await page.getByRole("button", { name: "Teams", exact: true }).click();
  await page.getByRole("textbox", { name: "Team name" }).fill("QA Falcons");
  await page.getByRole("button", { name: "Add team" }).click();
  await expect(page.getByRole("heading", { name: "QA Falcons" })).toBeVisible();

  await page.getByRole("button", { name: "Players", exact: true }).click();
  await expect(page.getByText("Add a player")).toBeVisible();

  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await page.getByRole("button", { name: "Privacy" }).click();
  await expect(page.getByRole("heading", { name: "Privacy and data requests" })).toBeVisible();
});

test("mobile layout has no horizontal page overflow", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile");
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    pageWidth: document.documentElement.scrollWidth,
  }));
  expect(dimensions.pageWidth).toBeLessThanOrEqual(dimensions.viewport);
});
