/**
 * One-time setup of the bot's name and picture (17, M7l): `pnpm --filter @uteach/worker brand`. The commands and
 * descriptions are kept up to date by the worker itself; Telegram limits name changes, so this runs by hand.
 */
import { Bot, InputFile } from "grammy";
import { BRAND } from "./brand";
import { profilePicture } from "./cards";

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) throw new Error("TELEGRAM_BOT_TOKEN is missing (apps/worker/.env.local)");
const { api } = new Bot(token);

const me = await api.getMe();
if ((await api.getMyName()).name !== BRAND.name) await api.setMyName(BRAND.name);
await api.setMyProfilePhoto({
  type: "static",
  photo: new InputFile(profilePicture(), "tartib.png"),
});
console.info(`[brand] @${me.username} is now "${BRAND.name}" with the purple picture`);
