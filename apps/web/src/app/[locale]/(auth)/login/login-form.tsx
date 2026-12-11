"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Field, FormMessage, PasswordField, SubmitButton } from "@/components/patterns";
import { Link } from "@/i18n/navigation";
import { loginAction } from "../actions";

/** Login + password (M7f), on /login since M7j; `codeLogin` links to the Telegram code on /login/code (M7i). */
export function LoginForm({ next, codeLogin }: { next: string | null; codeLogin: boolean }) {
  const t = useTranslations("auth");
  const [state, action] = useActionState(loginAction, null);

  return (
    <form action={action} className="grid gap-4" noValidate>
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <FormMessage state={state} />
      <Field
        name="username"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        label={t("fields.username")}
        state={state}
        required
      />
      <PasswordField
        name="password"
        autoComplete="current-password"
        label={t("fields.password")}
        state={state}
        required
      />
      <SubmitButton className="w-full">{t("login.submit")}</SubmitButton>
      <div className="flex flex-col gap-2 text-center text-sm">
        {codeLogin ? (
          <Link
            href={next ? { pathname: "/login/code", query: { next } } : "/login/code"}
            className="text-muted-foreground underline-offset-4 hover:text-primary hover:underline"
          >
            {t("code.withCode")}
          </Link>
        ) : null}
        <Link
          href="/forgot-password"
          className="text-muted-foreground underline-offset-4 hover:text-primary hover:underline"
        >
          {t("login.forgot")}
        </Link>
        <Link
          href={next ? { pathname: "/signup", query: { next } } : "/signup"}
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          {t("login.toSignup")}
        </Link>
      </div>
    </form>
  );
}
