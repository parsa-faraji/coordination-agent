import { test, expect } from "@playwright/test";

test.describe("Settings Page", () => {
  test("loads settings page", async ({ page }) => {
    await page.goto("/settings");
    await expect(page.locator("h1")).toContainText("Settings");
  });

  test("shows channels section", async ({ page }) => {
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "Channels" })).toBeVisible();
  });

  test("shows architecture info", async ({ page }) => {
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "Architecture" })).toBeVisible();
    await expect(
      page.getByText("This prototype demonstrates the core loop")
    ).toBeVisible();
  });

  test("shows all channel adapters", async ({ page }) => {
    await page.goto("/settings");
    await expect(page.getByText("Gmail", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Slack", { exact: true })).toBeVisible();
    await expect(page.getByText("Discord", { exact: true })).toBeVisible();
    await expect(page.getByText("Telegram", { exact: true })).toBeVisible();
    await expect(page.getByText("Google Calendar", { exact: true })).toBeVisible();
  });

  test("has back link to tasks", async ({ page }) => {
    await page.goto("/settings");
    const backLink = page.locator("a", { hasText: "Back to tasks" });
    await expect(backLink).toBeVisible();
    await backLink.click();
    await expect(page).toHaveURL("/");
  });

  test("shows system stats section", async ({ page }) => {
    await page.goto("/settings");
    await expect(page.locator("text=System Stats")).toBeVisible({ timeout: 10000 });
  });
});
