import { locales } from "@uteach/i18n";
import { Bot } from "grammy";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { botProfile, syncBotProfile } from "./profile";
import { startFakeTelegram, type FakeTelegram } from "./testing/fake-telegram";

describe("what Telegram shows about the bot", () => {
  it("stays inside Telegram's limits in every language", () => {
    for (const locale of locales) {
      const profile = botProfile(locale);
      expect(profile.description.length, locale).toBeLessThanOrEqual(512);
      expect(profile.shortDescription.length, locale).toBeLessThanOrEqual(120);
      for (const { command, description } of profile.commands) {
        expect(command, locale).toMatch(/^[a-z0-9_]{1,32}$/);
        expect(description.length, `${locale}:${command}`).toBeGreaterThan(0);
        expect(description.length, `${locale}:${command}`).toBeLessThanOrEqual(256);
      }
    }
  });

  describe("syncBotProfile", () => {
    let fake: FakeTelegram;
    let bot: Bot;

    beforeAll(async () => {
      fake = await startFakeTelegram();
      bot = new Bot("123:TEST", { client: { apiRoot: fake.apiRoot } });
    });

    afterAll(async () => {
      await fake.close();
    });

    it("writes everything once, per language plus the default, then nothing", async () => {
      expect(await syncBotProfile(bot.api)).toBe(3 * (locales.length + 1));
      const writes = fake.calls.filter((c) => c.method.startsWith("setMy"));
      expect(writes).toHaveLength(3 * (locales.length + 1));

      expect(await syncBotProfile(bot.api)).toBe(0);
      expect(fake.calls.filter((c) => c.method.startsWith("setMy"))).toHaveLength(writes.length);
    });

    it("speaks Uzbek to languages it doesn't know, as the bot does", async () => {
      const uzbek = botProfile("uz");
      const commands = await bot.api.getMyCommands();
      expect(commands[0]).toEqual(uzbek.commands[0]);
      expect((await bot.api.getMyDescription()).description).toBe(uzbek.description);
    });

    it("reads each language back", async () => {
      const russian = botProfile("ru");
      const short = await bot.api.getMyShortDescription({ language_code: "ru" });
      expect(short.short_description).toBe(russian.shortDescription);
    });
  });
});
