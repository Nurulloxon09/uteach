import { getTranslations } from "next-intl/server";
import { AuthCard } from "@/components/patterns";
import { loginCodeEnv } from "@/lib/env";
import { safeNextPath } from "@/lib/paths";
import { LoginForm } from "../login-form";

export async function generateMetadata() {
  const t = await getTranslations("auth.passwordLogin");
  return { title: t("title") };
}

/** Login + password (M7f), the fallback to the Telegram code on /login (M7i). */
export default async function PasswordLoginPage({
  searchParams,
}: PageProps<"/[locale]/login/password">) {
  const t = await getTranslations("auth.passwordLogin");
  const next = safeNextPath((await searchParams).next);
  return (
    <AuthCard title={t("title")} description={<>{t("description")}</>}>
      <LoginForm next={next} codeLogin={loginCodeEnv() !== null} />
    </AuthCard>
  );
}
