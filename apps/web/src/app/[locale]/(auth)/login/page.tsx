import { getTranslations } from "next-intl/server";
import { AuthCard } from "@/components/patterns";
import { loginCodeEnv } from "@/lib/env";
import { safeNextPath } from "@/lib/paths";
import { CodeLoginForm } from "./code-login-form";
import { LoginForm } from "./login-form";

export async function generateMetadata() {
  const t = await getTranslations("auth.login");
  return { title: t("title") };
}

/** Phone + a code from the Telegram bot (M7i); login + password when the bot isn't set up here. */
export default async function LoginPage({ searchParams }: PageProps<"/[locale]/login">) {
  const t = await getTranslations("auth");
  const next = safeNextPath((await searchParams).next);
  const env = loginCodeEnv();
  if (!env) {
    return (
      <AuthCard title={t("login.title")} description={<>{t("passwordLogin.description")}</>}>
        <LoginForm next={next} codeLogin={false} />
      </AuthCard>
    );
  }
  return (
    <AuthCard title={t("login.title")} description={<>{t("login.description")}</>}>
      <CodeLoginForm next={next} bot={env.botUsername} />
    </AuthCard>
  );
}
