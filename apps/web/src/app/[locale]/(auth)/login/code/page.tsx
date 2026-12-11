import { getLocale, getTranslations } from "next-intl/server";
import { AuthCard } from "@/components/patterns";
import { redirect } from "@/i18n/navigation";
import { loginCodeEnv } from "@/lib/env";
import { safeNextPath } from "@/lib/paths";
import { CodeLoginForm } from "../code-login-form";

export async function generateMetadata() {
  const t = await getTranslations("auth.code");
  return { title: t("title") };
}

/** Phone + a code from the Telegram bot (M7i), moved off /login in M7j. Without the bot, back to /login. */
export default async function CodeLoginPage({ searchParams }: PageProps<"/[locale]/login/code">) {
  const t = await getTranslations("auth.code");
  const next = safeNextPath((await searchParams).next);
  const env = loginCodeEnv();
  if (!env) {
    return redirect({
      href: next ? { pathname: "/login", query: { next } } : "/login",
      locale: await getLocale(),
    });
  }
  return (
    <AuthCard title={t("title")} description={<>{t("description")}</>}>
      <CodeLoginForm next={next} bot={env.botUsername} />
    </AuthCard>
  );
}
