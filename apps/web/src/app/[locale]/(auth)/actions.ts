"use server";

import { randomUUID } from "node:crypto";
import { defaultLocale, isLocale } from "@uteach/i18n";
import { createTranslator } from "next-intl";
import { getLocale } from "next-intl/server";
import { redirect as nextRedirect } from "next/navigation";
import { z } from "zod";
import { messagesByLocale } from "@/i18n/messages";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import {
  dbErrorKey,
  fieldErrorsFrom,
  fail,
  formValues,
  str,
  type ActionState,
} from "@/lib/actions";
import { clearCurrentCenter } from "@/lib/current-center";
import { safeNextPath, splitLocale } from "@/lib/paths";
import { createClient } from "@/lib/supabase/server";
import { loginEmail } from "@uteach/core";
import { loginCodeEnv, serviceSecretKey, type LoginCodeEnv } from "@/lib/env";
import {
  hashLoginCode,
  loginCodeMatches,
  newLoginCode,
  normalizeLoginCode,
} from "@/lib/login-code";
import { createServiceClient } from "@/lib/supabase/service";
import {
  optionalPhoneField,
  passwordField,
  phoneField,
  requiredText,
  usernameField,
  uuidField,
} from "@/lib/validation";

/** Supabase Auth error codes → i18n keys under errors.auth.* */
function authErrorKey(code: string | undefined): string {
  switch (code) {
    case "invalid_credentials":
      return "auth.invalidCredentials";
    case "weak_password":
      return "validation.passwordWeak";
    case "over_request_rate_limit":
      return "auth.rateLimited";
    default:
      return "generic";
  }
}

async function goTo(href: string): Promise<never> {
  // `next` values already carry their locale prefix; plain routes get the current one.
  if (splitLocale(href, routing.locales).locale) return nextRedirect(href);
  return redirect({ href, locale: await getLocale() });
}

// ---------------------------------------------------------------------------

const signUpSchema = z.object({
  fullName: requiredText(),
  username: usernameField,
  phone: optionalPhoneField(),
  password: passwordField,
});

/**
 * Creates the account on the server (public Auth sign-ups are off, 10 "Auth" M7f): the login becomes the hidden
 * Auth email, confirmed at once, then the person is signed in. The phone is optional contact information (M7j).
 */
export async function signUpAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = signUpSchema.safeParse({
    fullName: str(form, "fullName"),
    username: str(form, "username"),
    phone: str(form, "phone"),
    password: form.get("password"),
  });
  if (!parsed.success) return fieldErrorsFrom(parsed.error, form);
  const { fullName, username, phone, password } = parsed.data;

  const secretKey = serviceSecretKey();
  if (!secretKey) return fail("generic", form);
  const locale = await getLocale();
  const email = loginEmail(username);
  const { error: createError } = await createServiceClient(secretKey).auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName, phone: phone ?? undefined, locale },
  });
  if (createError) {
    if (createError.code === "email_exists" || createError.code === "user_already_exists")
      return {
        ok: false,
        fieldErrors: { username: "auth.usernameTaken" },
        values: formValues(form),
      };
    return fail(authErrorKey(createError.code), form);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return fail(authErrorKey(error.code), form);
  return goTo(safeNextPath(str(form, "next")) ?? "/");
}

const loginSchema = z.object({
  username: z.string().trim().min(1, { error: "validation.required" }),
  password: z.string().min(1, { error: "validation.required" }),
});

export async function loginAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = loginSchema.safeParse({
    username: str(form, "username"),
    password: form.get("password"),
  });
  if (!parsed.success) return fieldErrorsFrom(parsed.error, form);
  const next = safeNextPath(str(form, "next"));

  // Any typo gets the same answer as a wrong password, so the form can't be used to probe logins.
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: loginEmail(parsed.data.username.toLowerCase()),
    password: parsed.data.password,
  });
  if (error) return fail(authErrorKey(error.code), form);

  return goTo(next ?? "/");
}

// ---------------------------------------------------------------------------
// Telegram login codes (30 M7i plan): phone → code in the bot → session
// ---------------------------------------------------------------------------

/**
 * Sends a login code to the Telegram chats linked to the phone. Every number gets the same answer (the code step),
 * so the form can't be used to find out who is registered or linked; only the per-phone limits can refuse.
 */
export async function sendLoginCodeAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const parsed = z.object({ phone: phoneField() }).safeParse({ phone: str(form, "phone") });
  if (!parsed.success) return fieldErrorsFrom(parsed.error, form);
  const { phone } = parsed.data;
  const env = loginCodeEnv();
  if (!env) return fail("generic", form);

  const id = randomUUID();
  const code = newLoginCode();
  const { data, error } = await createServiceClient(env.SUPABASE_SECRET_KEY).rpc(
    "login_code_issue",
    { p_phone: phone, p_id: id, p_code_hash: hashLoginCode(env.LOGIN_CODE_SECRET, id, code) },
  );
  if (error) return fail(dbErrorKey(error), form);
  const result = data as {
    status: "ok" | "too_soon" | "rate_limited";
    retryAfter: number;
    chats?: { chatId: number; locale: string }[];
  };
  if (result.status === "rate_limited") return fail("auth.rateLimited", form);
  if (result.status === "ok") {
    // A failed send looks the same to the person (they can send again in 60 s); it is logged for us.
    await Promise.all(
      (result.chats ?? []).map(async (chat) => {
        const locale = isLocale(chat.locale) ? chat.locale : defaultLocale;
        const t = createTranslator({
          locale,
          messages: messagesByLocale[locale],
          namespace: "auth.code",
        });
        try {
          await sendTelegramMessage(env, chat.chatId, t("telegramMessage", { code }));
        } catch (e) {
          console.error(`[login-code] sendMessage failed: ${String(e)}`);
        }
      }),
    );
  }
  // too_soon: a code went out less than a minute ago; the person goes on to type it.
  return { ok: true, data: { phone, retryAfter: String(result.retryAfter), issued: id } };
}

async function sendTelegramMessage(env: LoginCodeEnv, chatId: number, text: string) {
  const response = await fetch(
    `${env.TELEGRAM_API_ROOT}/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, protect_content: true }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
}

const verifyCodeSchema = z.object({
  phone: phoneField(),
  code: z
    .string()
    .trim()
    .min(1, { error: "validation.required" })
    .transform((value, ctx) => {
      const code = normalizeLoginCode(value);
      if (!code) {
        ctx.addIssue({ code: "custom", message: "validation.loginCode" });
        return z.NEVER;
      }
      return code;
    }),
  profileId: z.union([z.literal(""), uuidField]),
});

/**
 * Checks the code (a try is counted before the comparison) and signs the person in. When the phone opens several
 * accounts, the first right answer returns their logins to choose from; the choice comes back with the code.
 */
export async function verifyLoginCodeAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const parsed = verifyCodeSchema.safeParse({
    phone: str(form, "phone"),
    code: str(form, "code"),
    profileId: str(form, "profileId"),
  });
  if (!parsed.success) return fieldErrorsFrom(parsed.error, form);
  const { phone, code, profileId } = parsed.data;
  const env = loginCodeEnv();
  if (!env) return fail("generic", form);
  const service = createServiceClient(env.SUPABASE_SECRET_KEY);

  const { data: rows, error } = await service.rpc("login_code_take", { p_phone: phone });
  if (error) return fail(dbErrorKey(error), form);
  const row = rows?.[0];
  if (!row || !loginCodeMatches(env.LOGIN_CODE_SECRET, row.id, code, row.code_hash))
    return fail("auth.codeInvalid", form);

  const { data: accounts, error: accountsError } = await service.rpc("login_code_accounts", {
    p_phone: phone,
  });
  if (accountsError) return fail(dbErrorKey(accountsError), form);
  if (!accounts?.length) return fail("auth.codeInvalid", form);
  const account =
    accounts.length === 1 ? accounts[0] : accounts.find((a) => a.profile_id === profileId);
  if (!account) {
    return {
      ok: true,
      data: {
        accounts: JSON.stringify(
          accounts.map((a) => ({ id: a.profile_id, username: a.username, name: a.full_name })),
        ),
        code,
      },
    };
  }

  const { data: used } = await service.rpc("login_code_use", { p_id: row.id });
  if (!used) return fail("auth.codeInvalid", form);

  // A one-time sign-in link for the account's hidden email (nothing is mailed), redeemed here for the cookies.
  const { data: user } = await service.auth.admin.getUserById(account.profile_id);
  if (!user.user?.email) return fail("generic", form);
  const { data: link, error: linkError } = await service.auth.admin.generateLink({
    type: "magiclink",
    email: user.user.email,
  });
  if (linkError || !link.properties?.hashed_token) return fail("generic", form);
  const supabase = await createClient();
  const { error: sessionError } = await supabase.auth.verifyOtp({
    type: "magiclink",
    token_hash: link.properties.hashed_token,
  });
  if (sessionError) return fail(authErrorKey(sessionError.code), form);

  return goTo(safeNextPath(str(form, "next")) ?? "/");
}

const resetSchema = z
  .object({ password: passwordField, confirm: z.string() })
  .refine((v) => v.password === v.confirm, {
    path: ["confirm"],
    error: "validation.passwordMismatch",
  });

export async function resetPasswordAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const parsed = resetSchema.safeParse({
    password: form.get("password"),
    confirm: form.get("confirm"),
  });
  if (!parsed.success) return fieldErrorsFrom(parsed.error, form);

  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return fail("db.not_authenticated");

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) return fail(authErrorKey(error.code), form);
  return goTo("/");
}

export async function logoutAction(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  await clearCurrentCenter();
  await goTo("/login");
}
