import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { safeNextPath } from "@/lib/paths";

/** Login + password lived here in M7i (removed); it is on /login, so old links land there (M7j). */
export default async function PasswordLoginPage({
  searchParams,
}: PageProps<"/[locale]/login/password">) {
  const next = safeNextPath((await searchParams).next);
  return redirect({
    href: next ? { pathname: "/login", query: { next } } : "/login",
    locale: await getLocale(),
  });
}
