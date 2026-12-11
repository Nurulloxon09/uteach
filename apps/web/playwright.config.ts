import { defineConfig, devices } from "@playwright/test";

/**
 * E2E needs a running local Supabase (`pnpm db:start`) and the web app's env (.env.local).
 * Phones +99899000000x use fixed SMS codes from supabase/config.toml [auth.sms.test_otp].
 */
/** Test-only values: a fake token for the fake Bot API, never a real bot. */
const E2E_LOGIN_CODE_ENV = {
  NEXT_PUBLIC_TELEGRAM_BOT_USERNAME: "uteach_e2e_bot",
  TELEGRAM_BOT_TOKEN: "100000:e2e-fake-token",
  TELEGRAM_API_ROOT: "http://127.0.0.1:3999",
  LOGIN_CODE_SECRET: "e2e-login-code-secret-0123456789abcdef",
};

export default defineConfig({
  testDir: "./e2e",
  // `pnpm screenshots` runs these separately (playwright.screenshots.config.ts).
  testIgnore: "screenshots/**",
  fullyParallel: false,
  workers: 1,
  // next dev compiles each route on first visit, which can take several seconds.
  timeout: 120_000,
  expect: { timeout: 20_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    trace: "retain-on-failure",
    locale: "en-US",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: process.env.CI ? "pnpm start" : "pnpm dev",
        url: "http://localhost:3000/en/login",
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
        // Telegram login codes go to the fake Bot API in m7i-tg-login.spec.ts (CI also writes these into
        // .env.local, because the production build inlines the bot username).
        env: { ...process.env, ...E2E_LOGIN_CODE_ENV } as Record<string, string>,
      },
});
