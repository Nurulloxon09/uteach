"use client";

import { Send } from "lucide-react";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useState } from "react";
import { Field, FormMessage, SubmitButton, telegramUrl } from "@/components/patterns";
import { Button, buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import type { ActionState } from "@/lib/actions";
import { sendLoginCodeAction, verifyLoginCodeAction } from "../actions";

type Account = { id: string; username: string; name: string };

/**
 * Log in with a code from the Telegram bot (30 M7i plan): phone → "Send code" → the code step, which looks the same
 * for every number and says how to link the bot. Login + password stays one link away.
 */
export function CodeLoginForm({ next, bot }: { next: string | null; bot: string }) {
  const t = useTranslations("auth");
  const [sendState, send] = useActionState(sendLoginCodeAction, null);
  // "Change number" hides the code step until the next send.
  const [dismissed, setDismissed] = useState<ActionState>(null);
  const sent = sendState?.ok && sendState !== dismissed ? sendState.data : undefined;

  return (
    <div className="grid gap-4">
      {sent?.phone ? (
        <CodeStep
          // A new send (resend) starts a fresh step: new timer, no old errors.
          key={sent.issued}
          phone={sent.phone}
          retryAfter={Number(sent.retryAfter)}
          next={next}
          bot={bot}
          send={send}
          onChangeNumber={() => setDismissed(sendState)}
        />
      ) : (
        <form action={send} className="grid gap-4" noValidate>
          <FormMessage state={sendState?.ok ? null : sendState} />
          <Field
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder={t("fields.phonePlaceholder")}
            label={t("fields.phone")}
            state={sendState?.ok ? null : sendState}
            defaultValue={sendState?.ok ? sendState.data?.phone : undefined}
            required
          />
          <SubmitButton className="w-full">{t("code.send")}</SubmitButton>
        </form>
      )}
      <div className="flex flex-col gap-2 text-center text-sm">
        <Link
          href={next ? { pathname: "/login/password", query: { next } } : "/login/password"}
          className="text-muted-foreground underline-offset-4 hover:text-primary hover:underline"
        >
          {t("code.withPassword")}
        </Link>
        <Link
          href={next ? { pathname: "/signup", query: { next } } : "/signup"}
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          {t("login.toSignup")}
        </Link>
      </div>
    </div>
  );
}

function CodeStep({
  phone,
  retryAfter,
  next,
  bot,
  send,
  onChangeNumber,
}: {
  phone: string;
  retryAfter: number;
  next: string | null;
  bot: string;
  send: (form: FormData) => void;
  onChangeNumber: () => void;
}) {
  const t = useTranslations("auth.code");
  const [state, verify] = useActionState(verifyLoginCodeAction, null);
  const seconds = useCountdown(retryAfter);
  const accounts: Account[] | null =
    state?.ok && state.data?.accounts ? JSON.parse(state.data.accounts) : null;

  return (
    <div className="grid gap-4" data-testid="code-step">
      <div className="flex gap-3 rounded-xl bg-muted p-4">
        <Send className="mt-0.5 size-5 shrink-0 text-primary" strokeWidth={1.8} aria-hidden />
        <div className="space-y-2">
          <p className="text-[15px] font-semibold text-foreground">{t("phoneFor", { phone })}</p>
          <p className="text-sm text-secondary-foreground">{t("sent", { bot })}</p>
          <p className="text-sm text-secondary-foreground">{t("notLinked", { bot })}</p>
          <a
            href={telegramUrl(bot)}
            target="_blank"
            rel="noopener"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            {t("openBot", { bot })}
          </a>
        </div>
      </div>

      {accounts ? (
        <form action={verify} className="grid gap-2" data-testid="account-picker">
          <input type="hidden" name="phone" value={phone} />
          <input type="hidden" name="code" value={state?.ok ? (state.data?.code ?? "") : ""} />
          {next ? <input type="hidden" name="next" value={next} /> : null}
          <p className="text-sm text-secondary-foreground">{t("chooseAccount")}</p>
          {accounts.map((a) => (
            <SubmitButton
              key={a.id}
              name="profileId"
              value={a.id}
              variant="outline"
              className="w-full justify-start"
            >
              {t("account", { username: a.username, name: a.name })}
            </SubmitButton>
          ))}
        </form>
      ) : (
        <form action={verify} className="grid gap-4" noValidate>
          <input type="hidden" name="phone" value={phone} />
          {next ? <input type="hidden" name="next" value={next} /> : null}
          <FormMessage state={state} />
          <Field
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            label={t("code")}
            state={state}
            autoFocus
            required
          />
          <SubmitButton className="w-full">{t("submit")}</SubmitButton>
        </form>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onChangeNumber}>
          {t("changeNumber")}
        </Button>
        <form action={send}>
          <input type="hidden" name="phone" value={phone} />
          <SubmitButton variant="ghost" size="sm" className="px-3.5" disabled={seconds > 0}>
            {seconds > 0 ? t("resendIn", { seconds }) : t("resend")}
          </SubmitButton>
        </form>
      </div>
    </div>
  );
}

/** Seconds left of `total`, counted from when the component mounted. */
function useCountdown(total: number) {
  const [left, setLeft] = useState(total);
  useEffect(() => {
    const end = Date.now() + total * 1000;
    const id = setInterval(() => {
      const s = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      setLeft(s);
      if (s === 0) clearInterval(id);
    }, 500);
    return () => clearInterval(id);
  }, [total]);
  return left;
}
