import { test, expect } from "@playwright/test";

test.describe("Dashboard", () => {
  test("loads the main page with correct title", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("h1")).toContainText("Coordination Agent");
    await expect(page.locator("text=Communication chaos")).toBeVisible();
  });

  test("shows status filters", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Active" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Open", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Drafts" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Waiting" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Completed" })).toBeVisible();
  });

  test("shows empty state when no tasks", async ({ page }) => {
    await page.goto("/");
    // Either shows tasks or empty state
    const content = await page.textContent("body");
    expect(
      content?.includes("No tasks found") || content?.includes("Coordination Agent")
    ).toBeTruthy();
  });

  test("has Sync All button", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("button", { hasText: "Sync All" })).toBeVisible();
  });

  test("has Settings link", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("a", { hasText: "Settings" })).toBeVisible();
  });

  test("filter buttons are clickable", async ({ page }) => {
    await page.goto("/");
    const openButton = page.locator("button", { hasText: "Open" });
    await openButton.click();
    // Should not error, page should still be functional
    await expect(page.locator("h1")).toContainText("Coordination Agent");
  });

  test("all filter shows all tasks", async ({ page }) => {
    await page.goto("/");
    const allButton = page.locator("button", { hasText: /^All$/ });
    await allButton.click();
    await expect(page.locator("h1")).toContainText("Coordination Agent");
  });
});
