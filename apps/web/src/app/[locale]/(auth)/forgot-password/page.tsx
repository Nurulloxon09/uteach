import { KeyRound, MessageCircle, Send } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { AuthCard, telegramUrl } from "@/components/patterns";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { loginCodeEnv, publicEnv } from "@/lib/env";

export async function generateMetadata() {
  const t = await getTranslations("auth.forgot");
  return { title: t("title") };
}

/**
 * No SMS since M7f (10 "Auth"). Since M7j, anyone linked to the bot logs in with a Telegram code and sets a new
 * password; otherwise staff get one from their center's owner (Staff → Set new password) and owners ask uteach.
 */
export default async function ForgotPasswordPage() {
  const t = await getTranslations("auth.forgot");
  const contact = publicEnv.NEXT_PUBLIC_CONTACT_TELEGRAM;
  const bot = loginCodeEnv()?.botUsername;
  return (
    <AuthCard title={t("title")} description={<>{t("description")}</>}>
      <div className="grid gap-4" data-testid="forgot-help">
        {bot ? (
          <div className="flex gap-3 rounded-xl bg-muted p-4" data-testid="forgot-telegram">
            <MessageCircle
              className="mt-0.5 size-5 shrink-0 text-primary"
              strokeWidth={1.8}
              aria-hidden
            />
            <div className="space-y-2">
              <p className="text-[15px] font-semibold text-foreground">
                {t("telegramTitle", { bot })}
              </p>
              <p className="text-sm text-secondary-foreground">{t("telegramBody")}</p>
              <Link
                href={{ pathname: "/login/code", query: { next: "/reset-password" } }}
                className="inline-block text-sm font-medium text-primary underline-offset-4 hover:underline"
              >
                {t("telegramLink")}
              </Link>
            </div>
          </div>
        ) : null}
        <div className="flex gap-3 rounded-xl bg-muted p-4">
          <KeyRound className="mt-0.5 size-5 shrink-0 text-primary" strokeWidth={1.8} aria-hidden />
          <div className="space-y-1">
            <p className="text-[15px] font-semibold text-foreground">{t("staffTitle")}</p>
            <p className="text-sm text-secondary-foreground">{t("staffBody")}</p>
          </div>
        </div>
        <div className="flex gap-3 rounded-xl bg-muted p-4">
          <Send className="mt-0.5 size-5 shrink-0 text-primary" strokeWidth={1.8} aria-hidden />
          <div className="space-y-1">
            <p className="text-[15px] font-semibold text-foreground">{t("ownerTitle")}</p>
            <p className="text-sm text-secondary-foreground">{t("ownerBody")}</p>
          </div>
        </div>
        {contact ? (
          <a
            href={telegramUrl(contact)}
            rel="noopener"
            className={buttonVariants({ className: "w-full" })}
          >
            {t("writeUs")}
          </a>
        ) : null}
        <Link href="/login" className={buttonVariants({ variant: "outline", className: "w-full" })}>
          {t("backToLogin")}
        </Link>
      </div>
    </AuthCard>
  );
}
