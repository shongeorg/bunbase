import { expect } from "@playwright/test";

export const BASE_URL = (process.env.E2E_BASE_URL ?? "http://localhost:5173").replace(/\/+$/, "");
export const PASSWORD = "E2EPass!123456";
export const VIEWPORT = { width: 1440, height: 960 };

export function uniqueEmail(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
}

/** Registers a brand-new platform account through the real sign-up form. */
export async function signUpThroughUi(page, { name, email, password = PASSWORD }) {
  await page.goto("/signup");
  await page.locator("#signup-name").fill(name);
  await page.locator("#signup-email").fill(email);
  await page.locator("#signup-password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("heading", { name: /Create your first workspace/i })).toBeVisible();
}

/** The single open native dialog (closed dialogs stay in the DOM). */
export function openDialog(page) {
  return page.locator("dialog[open]");
}
