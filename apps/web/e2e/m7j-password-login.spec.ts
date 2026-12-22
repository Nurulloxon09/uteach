import { expect, test } from "@playwright/test";
import { profilePhone } from "./db";
import { createCenter, en, logIn, logOut, settled } from "./helpers";

/**
 * M7j E2E (30-milestones M7j plan): login + password on /login and the phone optional at sign-up; the old
 * /login/password address redirects; password fields can be shown.
 */
const OWNER = {
  name: "Nodira Nophone",
  login: "nodira.nophone",
  phone: "",
  password: "owner-pass-81",
};

test.describe.serial("M7j password login", () => {
  test("an owner signs up without a phone and logs in on /login", async ({ page }) => {
    await createCenter(page, OWNER, "No Phone Academy", "Main");
    expect(await profilePhone(OWNER.login)).toBeNull();
    await logOut(page);

    // /login is the login + password form (no phone, no Telegram code since M7i was removed).
    await expect(page.getByRole("heading", { name: en.auth.login.title })).toBeVisible();
    await expect(page.getByLabel(en.auth.fields.username)).toBeVisible();
    await expect(page.getByLabel(en.auth.fields.phone)).toHaveCount(0);

    await logIn(page, `  ${OWNER.login.toUpperCase()}  `, OWNER.password);
    await expect(page).toHaveURL(/\/en\/home$/);
  });

  test("the old /login/password address redirects to /login and keeps next", async ({ page }) => {
    await page.goto("/en/login/password?next=%2Fen%2Fstaff");
    await expect(page).toHaveURL(/\/en\/login\?next=%2Fen%2Fstaff$/);
    await settled(page);
    await page.getByLabel(en.auth.fields.username).fill(OWNER.login);
    await page.getByLabel(en.auth.fields.password, { exact: true }).fill(OWNER.password);
    await page.getByRole("button", { name: en.auth.login.submit }).click();
    await expect(page).toHaveURL(/\/en\/staff$/);
  });

  test("the password can be shown and hidden", async ({ page }) => {
    await page.goto("/en/login");
    await settled(page);
    const password = page.getByLabel(en.auth.fields.password, { exact: true });
    await password.fill("secret-1");
    await expect(password).toHaveAttribute("type", "password");
    await page.getByRole("button", { name: en.common.showPassword }).click();
    await expect(password).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: en.common.hidePassword }).click();
    await expect(password).toHaveAttribute("type", "password");
  });

  test("a phone given at sign-up must still be valid", async ({ page }) => {
    await page.goto("/en/signup");
    await settled(page);
    await page.getByLabel(en.auth.fields.fullName).fill("Bad Phone");
    await page.getByLabel(en.auth.fields.username).fill("bad.phone82");
    await page.getByLabel(en.auth.fields.phoneOptional).fill("12");
    await page.getByLabel(en.auth.fields.password, { exact: true }).fill("owner-pass-82");
    await page.getByRole("button", { name: en.auth.signup.submit }).click();
    await expect(page.getByText(en.errors.validation.phone, { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/en\/signup$/);
  });
});
