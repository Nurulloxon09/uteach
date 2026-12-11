import { createServer, type Server } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import { linkTelegram } from "./db";
import { createCenter, en, logIn, logOut, settled } from "./helpers";

/**
 * M7i E2E (30-milestones M7i plan, on /login/code since M7j): a linked owner logs in with a code the bot sends; a
 * wrong code is refused; an unknown number sees the same code step and nothing is sent; a linked owner who forgot
 * the password logs in by code and sets a new one (M7j). The web app talks to a fake Bot API on TELEGRAM_API_ROOT
 * (playwright.config.ts), which records every sendMessage.
 */
const FAKE_BOT_PORT = 3999;
const OWNER = {
  name: "Kamola Code",
  login: "kamola.code71",
  phone: "+998990000071",
  password: "owner-pass-71",
};
const TELEGRAM_USER = 880071;
const FORGETFUL = {
  name: "Rustam Forgot",
  login: "rustam.forgot72",
  phone: "+998990000072",
  password: "owner-pass-72",
};
const FORGETFUL_TELEGRAM_USER = 880072;

type Sent = { chat_id: number; text: string };
const sent: Sent[] = [];
let server: Server;

test.beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      if (req.url?.endsWith("/sendMessage")) sent.push(JSON.parse(body) as Sent);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ok: true, result: { message_id: sent.length } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(FAKE_BOT_PORT, "127.0.0.1", resolve));
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

/** Type the phone on the code page (already open) and send the code. */
async function sendCodeHere(page: Page, phone: string) {
  await settled(page);
  await page.getByLabel(en.auth.fields.phone).fill(phone);
  await page.getByRole("button", { name: en.auth.code.send }).click();
  await expect(page.getByTestId("code-step")).toBeVisible();
}

async function sendCode(page: Page, phone: string) {
  await page.goto("/en/login/code");
  await sendCodeHere(page, phone);
}

function lastCodeFor(chatId: number): string {
  const message = sent.filter((m) => m.chat_id === chatId).at(-1)!;
  return /\b(\d{6})\b/.exec(message.text)![1]!;
}

test.describe.serial("M7i Telegram login code", () => {
  test("a linked owner logs in with the code from the bot", async ({ page }) => {
    await createCenter(page, OWNER, "Code Academy", "Main");
    await logOut(page);
    await linkTelegram(OWNER.phone, TELEGRAM_USER);

    // Spaces and the +998 prefix are fine; the code goes to the linked chat.
    await sendCode(page, "+998 99 000 00 71");
    await expect.poll(() => sent.filter((m) => m.chat_id === TELEGRAM_USER).length).toBe(1);
    const code = lastCodeFor(TELEGRAM_USER);
    expect(sent.at(-1)!.text).toContain("uteach");

    // A wrong code is refused (and counts as a try).
    const wrong = code === "000000" ? "111111" : "000000";
    await page.getByLabel(en.auth.code.code).fill(wrong);
    await page.getByRole("button", { name: en.auth.code.submit }).click();
    await expect(page.getByText(en.errors.auth.codeInvalid, { exact: true })).toBeVisible();

    // "Send again" waits 60 s.
    await expect(page.getByRole("button", { name: /Send again in \d+ s/ })).toBeDisabled();

    await page.getByLabel(en.auth.code.code).fill(code);
    await page.getByRole("button", { name: en.auth.code.submit }).click();
    await expect(page).toHaveURL(/\/en\/home$/);
    await logOut(page);

    // The code worked once; a new one is needed next time.
    await page.goto("/en/login/code");
    await expect(page.getByLabel(en.auth.fields.phone)).toBeVisible();
  });

  test("an unknown number sees the same step and nothing is sent", async ({ page }) => {
    const before = sent.length;
    await sendCode(page, "99 000 00 79");
    await expect(page.getByTestId("code-step")).toContainText("+998990000079");
    await expect(page.getByRole("link", { name: /@uteach_e2e_bot/ })).toHaveAttribute(
      "href",
      "https://t.me/uteach_e2e_bot",
    );
    await page.getByLabel(en.auth.code.code).fill("123456");
    await page.getByRole("button", { name: en.auth.code.submit }).click();
    await expect(page.getByText(en.errors.auth.codeInvalid, { exact: true })).toBeVisible();
    expect(sent.length).toBe(before);
  });

  test("login + password on /login and the code page link to each other", async ({ page }) => {
    await page.goto("/en/login");
    await page.getByRole("link", { name: en.auth.code.withCode }).click();
    await expect(page).toHaveURL(/\/en\/login\/code$/);
    await page.getByRole("link", { name: en.auth.code.withPassword }).click();
    await expect(page).toHaveURL(/\/en\/login$/);
    await settled(page);
    await page.getByLabel(en.auth.fields.username).fill(OWNER.login);
    await page.getByLabel(en.auth.fields.password, { exact: true }).fill(OWNER.password);
    await page.getByRole("button", { name: en.auth.login.submit }).click();
    await expect(page).toHaveURL(/\/en\/home$/);
  });

  test("a linked owner who forgot the password logs in by code and sets a new one", async ({
    page,
  }) => {
    await createCenter(page, FORGETFUL, "Forgot Academy", "Main");
    await logOut(page);
    await linkTelegram(FORGETFUL.phone, FORGETFUL_TELEGRAM_USER);

    await page.getByRole("link", { name: en.auth.login.forgot }).click();
    await expect(page.getByTestId("forgot-telegram")).toContainText("@uteach_e2e_bot");
    await page.getByRole("link", { name: en.auth.forgot.telegramLink }).click();
    await expect(page).toHaveURL(/\/en\/login\/code\?next=%2Freset-password$/);
    await sendCodeHere(page, FORGETFUL.phone);
    await expect
      .poll(() => sent.filter((m) => m.chat_id === FORGETFUL_TELEGRAM_USER).length)
      .toBe(1);
    await page.getByLabel(en.auth.code.code).fill(lastCodeFor(FORGETFUL_TELEGRAM_USER));
    await page.getByRole("button", { name: en.auth.code.submit }).click();

    // Straight to Change password; the new password works on /login.
    await expect(page).toHaveURL(/\/en\/reset-password$/);
    await settled(page);
    await page.getByLabel(en.auth.fields.newPassword, { exact: true }).fill("new-pass-72");
    await page.getByLabel(en.auth.fields.confirmPassword).fill("new-pass-72");
    await page.getByRole("button", { name: en.auth.reset.submit }).click();
    await expect(page).toHaveURL(/\/en\/home$/);
    await logOut(page);
    await logIn(page, FORGETFUL.login, "new-pass-72");
    await expect(page).toHaveURL(/\/en\/home$/);
  });
});
