import { z } from "zod";

/** Public env vars (inlined into the browser bundle by Next). */
const publicSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  /** Country used to read phone numbers typed without a country code. */
  NEXT_PUBLIC_DEFAULT_COUNTRY: z.string().length(2).default("UZ"),
  /** Pre-selected time zone when creating a center. */
  NEXT_PUBLIC_DEFAULT_TIMEZONE: z.string().min(1).default("Asia/Tashkent"),
  /** The Telegram bot parents use (17), e.g. uteach_bot; unset = the Telegram settings say it isn't set up. */
  NEXT_PUBLIC_TELEGRAM_BOT_USERNAME: z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9_]{3,31}$/)
    .optional(),
  /** uteach's own Telegram username for the landing page contact (M7e); unset = the contact block is hidden. */
  NEXT_PUBLIC_CONTACT_TELEGRAM: z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9_]{3,31}$/)
    .optional(),
  /** "true" lets search engines index the public pages (production only, M7d); anything else blocks them. */
  NEXT_PUBLIC_SITE_INDEXABLE: z
    .string()
    .optional()
    .transform((v) => v === "true"),
});

export const publicEnv = publicSchema.parse({
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  NEXT_PUBLIC_DEFAULT_COUNTRY: process.env.NEXT_PUBLIC_DEFAULT_COUNTRY || undefined,
  NEXT_PUBLIC_DEFAULT_TIMEZONE: process.env.NEXT_PUBLIC_DEFAULT_TIMEZONE || undefined,
  NEXT_PUBLIC_TELEGRAM_BOT_USERNAME: process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || undefined,
  NEXT_PUBLIC_CONTACT_TELEGRAM: process.env.NEXT_PUBLIC_CONTACT_TELEGRAM || undefined,
  NEXT_PUBLIC_SITE_INDEXABLE: process.env.NEXT_PUBLIC_SITE_INDEXABLE || undefined,
});

/** Server-only env vars. Read lazily so the browser bundle never touches them. */
export function serverEnv() {
  return z
    .object({
      SEND_SMS_HOOK_SECRET: z.string().startsWith("v1,whsec_"),
      SMS_PROVIDER: z.enum(["console", "eskiz"]).default("console"),
      /** The secret (service-role) key, used only by the SMS hook's per-phone limit; required with Eskiz. */
      SUPABASE_SECRET_KEY: z.string().min(1).optional(),
      ESKIZ_EMAIL: z.string().optional(),
      ESKIZ_PASSWORD: z.string().optional(),
      ESKIZ_FROM: z.string().optional(),
    })
    .refine((env) => env.SMS_PROVIDER !== "eskiz" || env.SUPABASE_SECRET_KEY, {
      message: "SMS_PROVIDER=eskiz needs SUPABASE_SECRET_KEY (per-phone OTP limit)",
    })
    .parse({
      SEND_SMS_HOOK_SECRET: process.env.SEND_SMS_HOOK_SECRET,
      SMS_PROVIDER: process.env.SMS_PROVIDER || undefined,
      SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY || undefined,
      ESKIZ_EMAIL: process.env.ESKIZ_EMAIL || undefined,
      ESKIZ_PASSWORD: process.env.ESKIZ_PASSWORD || undefined,
      ESKIZ_FROM: process.env.ESKIZ_FROM || undefined,
    });
}

/**
 * The secret (service-role) key. Read on its own so its users don't need the SMS hook's settings. Allowed only where
 * 01 lists the service role: /admin and the sign-up server action (M7f). Null when it isn't set.
 */
export function serviceSecretKey(): string | null {
  return process.env.SUPABASE_SECRET_KEY || null;
}

/** The secret key for /admin (null: /admin says it isn't set up). */
export const adminSecretKey = serviceSecretKey;

/**
 * Telegram login codes (M7i): the bot token to send them, the HMAC key they are stored under, and the secret key
 * for the `login_code_*` functions. Null when any is missing: /login then offers only login + password.
 */
export function loginCodeEnv() {
  const parsed = z
    .object({
      TELEGRAM_BOT_TOKEN: z.string().regex(/^\d+:[\w-]+$/),
      /** At least 32 characters, e.g. `openssl rand -hex 32`. */
      LOGIN_CODE_SECRET: z.string().min(32),
      SUPABASE_SECRET_KEY: z.string().min(1),
      /** For tests against a fake Bot API (like the worker's). */
      TELEGRAM_API_ROOT: z.url().default("https://api.telegram.org"),
      botUsername: z.string().min(1),
    })
    .safeParse({
      TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN || undefined,
      LOGIN_CODE_SECRET: process.env.LOGIN_CODE_SECRET || undefined,
      SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY || undefined,
      TELEGRAM_API_ROOT: process.env.TELEGRAM_API_ROOT || undefined,
      botUsername: publicEnv.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME,
    });
  return parsed.success ? parsed.data : null;
}

export type LoginCodeEnv = NonNullable<ReturnType<typeof loginCodeEnv>>;
