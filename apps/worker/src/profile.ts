import { defaultLocale, locales, type Locale } from "@uteach/i18n";
import type { Api } from "grammy";
import { translator } from "./i18n";

/**
 * What Telegram shows about the bot (17, M7h): the `/` command list and the descriptions on its empty chat and profile,
 * per language. Telegram limits these calls, so a restart only writes what differs.
 */
export const COMMANDS = [
  "menu",
  "schedule",
  "attendance",
  "payments",
  "scores",
  "report",
  "settings",
  "help",
] as const;

export function botProfile(locale: Locale) {
  const t = translator(locale);
  return {
    commands: COMMANDS.map((command) => ({
      command,
      description: t(`bot.command.${command}`),
    })),
    description: t("bot.description"),
    shortDescription: t("bot.shortDescription"),
  };
}

/** Brings Telegram up to date (the default for other languages, then each locale). Returns how many writes it made. */
export async function syncBotProfile(api: Api): Promise<number> {
  let writes = 0;
  for (const code of [undefined, ...locales]) {
    const language = code ? { language_code: code } : {};
    const want = botProfile(code ?? defaultLocale);

    const commands = await api.getMyCommands(language);
    const sameCommands =
      commands.length === want.commands.length &&
      commands.every(
        (c, i) =>
          c.command === want.commands[i]!.command &&
          c.description === want.commands[i]!.description,
      );
    if (!sameCommands) {
      await api.setMyCommands(want.commands, language);
      writes++;
    }

    if ((await api.getMyDescription(language)).description !== want.description) {
      await api.setMyDescription(want.description, language);
      writes++;
    }
    if ((await api.getMyShortDescription(language)).short_description !== want.shortDescription) {
      await api.setMyShortDescription(want.shortDescription, language);
      writes++;
    }
  }
  return writes;
}
