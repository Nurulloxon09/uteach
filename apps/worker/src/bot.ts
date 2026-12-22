import { locales, type Locale } from "@uteach/i18n";
import {
  Bot,
  GrammyError,
  InlineKeyboard,
  InputFile,
  Keyboard,
  type BotConfig,
  type Context,
} from "grammy";
import type { BotState, SubjectRow, WorkerDb } from "./db";
import {
  addDays,
  localeFromTelegram,
  monthStart,
  todayIn,
  toLocale,
  translator,
  type Translate,
} from "./i18n";
import { receiptPdf } from "./receipt";
import { scoresText } from "./scores";
import {
  attendanceText,
  contactsText,
  esc,
  homeText,
  nextLesson,
  paymentsText,
  scheduleText,
  tabNames,
  titled,
} from "./screens";

/**
 * The uteach bot for students and parents (17): /start → language → share contact → linked to every matching
 * student, guardian and staff member across centers; then one screen that changes in place: home (each child's next
 * lesson and balance), schedule, attendance, payments, scores and contacts, with child tabs and a center switcher
 * when needed, and settings. Staff only get alerts.
 * Every read goes through `worker.*` functions scoped to the Telegram user's own links.
 */
export type BotDeps = {
  db: WorkerDb;
  log?: (line: string) => void;
};

type Item = "s" | "a" | "p" | "x";
const ITEM_COMMANDS: Record<string, Item> = {
  schedule: "s",
  attendance: "a",
  payments: "p",
  scores: "x",
};

/** How far the paging buttons go: 8 weeks ahead, 12 months back. The home screen looks 2 weeks ahead. */
const SCHEDULE_WEEKS = 8;
const ATTENDANCE_MONTHS = 12;
const GLANCE_DAYS = 14;
const TABS_PER_ROW = 3;

type Paging = { prev: number | null; next: number | null };

type Turn = {
  uid: number;
  state: BotState;
  locale: Locale;
  t: Translate;
};

export function createBot(token: string, deps: BotDeps, config?: BotConfig<Context>): Bot {
  const { db } = deps;
  const log = deps.log ?? ((line) => console.info(line));
  const bot = new Bot(token, config);

  async function turn(ctx: Context): Promise<Turn | null> {
    const from = ctx.from;
    if (!from || ctx.chat?.type !== "private") return null;
    const state = ((await db.getSession(from.id)) ?? {}) as Turn["state"];
    const locale = toLocale(state.locale ?? localeFromTelegram(from.language_code));
    return { uid: from.id, state, locale, t: translator(locale) };
  }

  const save = (tu: Turn) => db.setSession(tu.uid, tu.state);

  /**
   * Shows a screen: a button press changes the message it sits on, so the chat doesn't fill up with old menus. A button
   * under an alert (`n:`) must not overwrite the alert, so it sends a new message, as does anything that can't be edited.
   */
  async function show(ctx: Context, text: string, keyboard?: InlineKeyboard) {
    const options = { parse_mode: "HTML" as const, reply_markup: keyboard };
    const query = ctx.callbackQuery;
    if (query?.message && !query.data?.startsWith("n:")) {
      try {
        await ctx.editMessageText(text, options);
        return;
      } catch (e) {
        if (!(e instanceof GrammyError) || e.error_code !== 400) throw e;
        if (/message is not modified/i.test(e.description)) return;
      }
    }
    await ctx.reply(text, options);
  }

  function languagePicker() {
    const keyboard = new InlineKeyboard();
    for (const l of locales) keyboard.text(translator(l)(`locale.${l}`), `l:${l}`);
    return keyboard;
  }

  async function askLanguage(ctx: Context) {
    const header = locales.map((l) => translator(l)("bot.chooseLanguage")).join(" · ");
    await show(ctx, esc(header), languagePicker());
  }

  async function askContact(ctx: Context, tu: Turn, key = "bot.shareContact") {
    await ctx.reply(tu.t(key), {
      reply_markup: new Keyboard()
        .requestContact(tu.t("bot.shareContactButton"))
        .resized()
        .oneTime(),
    });
  }

  /** The home screen when linked, otherwise the next step of linking. */
  async function route(ctx: Context, tu: Turn, linked: boolean) {
    if (linked) return showMenu(ctx, tu);
    if (tu.state.locale) return askContact(ctx, tu);
    return askLanguage(ctx);
  }

  /** The user's students in the active center (all of them when there is only one center). */
  async function scope(tu: Turn) {
    const all = await db.subjects(tu.uid);
    const centers = [...new Map(all.map((s) => [s.center_id, s.center_name])).entries()].map(
      ([id, name]) => ({ id, name }),
    );
    let active: string | null = centers.length === 1 ? centers[0]!.id : null;
    if (centers.length > 1 && centers.some((c) => c.id === tu.state.activeCenterId)) {
      active = tu.state.activeCenterId ?? null;
    }
    return { all, centers, active, subjects: all.filter((s) => s.center_id === active) };
  }

  const backKeyboard = (t: Translate) => new InlineKeyboard().text(t("bot.back"), "m:menu");

  /** Linked but with no student to show: staff, or a guardian whose children are gone. */
  async function showNoStudents(ctx: Context, tu: Turn) {
    const { t } = tu;
    const links = await db.refreshLinks(tu.uid);
    if (links.length === 0) {
      await show(ctx, esc(t("bot.notLinked")));
      return;
    }
    const staff = [
      ...new Set(links.filter((l) => l.subject === "staff").map((l) => l.center_name)),
    ];
    const text = staff.length
      ? t("bot.staffLinked", { centers: staff.join(", ") })
      : t("bot.linkedNoStudents");
    await show(ctx, esc(text), new InlineKeyboard().text(t("bot.menuSettings"), "m:o"));
  }

  async function showMenu(ctx: Context, tu: Turn) {
    const sc = await scope(tu);
    if (sc.all.length === 0) return showNoStudents(ctx, tu);
    if (!sc.active) {
      await pickCenter(ctx, tu, sc.centers);
      return;
    }
    const keyboard = new InlineKeyboard()
      .text(tu.t("bot.menuSchedule"), "m:s")
      .text(tu.t("bot.menuAttendance"), "m:a")
      .row()
      .text(tu.t("bot.menuPayments"), "m:p")
      .text(tu.t("bot.menuScores"), "m:x")
      .row()
      .text(tu.t("bot.menuContacts"), "m:k")
      .text(tu.t("bot.menuSettings"), "m:o");
    if (sc.centers.length > 1) keyboard.row().text(tu.t("bot.menuCenter"), "m:c");
    const center = sc.centers.find((c) => c.id === sc.active)!;
    const header = sc.centers.length > 1 ? tu.t("bot.centerChosen", { center: center.name }) : null;
    const now = new Date();
    const children = await Promise.all(
      sc.subjects.map(async (subject) => {
        const today = todayIn(subject.timezone, now);
        const [lessons, summary] = await Promise.all([
          db.schedule(tu.uid, subject.student_id, today, addDays(today, GLANCE_DAYS - 1)),
          db.payments(tu.uid, subject.student_id),
        ]);
        return {
          subject,
          today,
          next: nextLesson(lessons, now),
          balance: BigInt(summary.balance),
          currency: summary.currency,
        };
      }),
    );
    await show(ctx, homeText(children, header, tu.locale, tu.t), keyboard);
  }

  async function pickCenter(ctx: Context, tu: Turn, centers: { id: string; name: string }[]) {
    const keyboard = new InlineKeyboard();
    for (const c of centers) keyboard.text(c.name, `c:${c.id}`).row();
    await show(ctx, esc(tu.t("bot.pickCenter")), keyboard);
  }

  async function openItem(ctx: Context, tu: Turn, item: Item) {
    const sc = await scope(tu);
    if (!sc.active) return showMenu(ctx, tu);
    if (sc.subjects.length === 1) {
      return runItem(ctx, tu, item, sc.subjects[0]!, sc.subjects);
    }
    const keyboard = new InlineKeyboard();
    for (const s of sc.subjects) keyboard.text(s.student_name, `s:${item}:${s.student_id}`).row();
    keyboard.text(tu.t("bot.back"), "m:menu");
    await show(ctx, esc(tu.t("bot.pickStudent")), keyboard);
  }

  async function showContacts(ctx: Context, tu: Turn) {
    const sc = await scope(tu);
    if (!sc.active) return showMenu(ctx, tu);
    const center = sc.centers.find((c) => c.id === sc.active)!;
    const branches = await db.contacts(tu.uid, center.id);
    await show(ctx, contactsText(center.name, branches, tu.t), backKeyboard(tu.t));
  }

  async function showSettings(ctx: Context, tu: Turn) {
    const { t } = tu;
    const keyboard = new InlineKeyboard().text(t("bot.settingsLanguage"), "o:lang").row();
    const links = await db.refreshLinks(tu.uid);
    if (links.length > 0) keyboard.text(t("bot.settingsUnlink"), "u:ask").row();
    keyboard.text(t("bot.back"), "m:menu");
    await show(ctx, esc(t("bot.settingsTitle")), keyboard);
  }

  /** Paging, tabs for the other children, and the way home, under an item's screen. */
  function itemKeyboard(
    t: Translate,
    item: Item,
    subject: SubjectRow,
    siblings: readonly SubjectRow[],
    paging?: Paging,
    keyboard = new InlineKeyboard(),
  ) {
    const id = subject.student_id;
    if (paging?.prev != null) keyboard.text(t("bot.pagePrev"), `s:${item}:${id}:${paging.prev}`);
    if (paging?.next != null) keyboard.text(t("bot.pageNext"), `s:${item}:${id}:${paging.next}`);
    if (paging?.prev != null || paging?.next != null) keyboard.row();
    if (siblings.length > 1) {
      const names = tabNames(siblings);
      siblings.forEach((s, i) => {
        const name = names[i]!;
        keyboard.text(s.student_id === id ? `• ${name}` : name, `s:${item}:${s.student_id}`);
        if (i % TABS_PER_ROW === TABS_PER_ROW - 1) keyboard.row();
      });
      if (siblings.length % TABS_PER_ROW !== 0) keyboard.row();
    }
    return keyboard.text(t("bot.back"), "m:menu");
  }

  const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

  async function runItem(
    ctx: Context,
    tu: Turn,
    item: Item,
    subject: SubjectRow,
    siblings: readonly SubjectRow[],
    page = 0,
  ) {
    const { t, locale } = tu;
    const today = todayIn(subject.timezone);
    const id = subject.student_id;
    if (item === "s") {
      const week = clamp(page, 0, SCHEDULE_WEEKS - 1);
      const from = addDays(today, week * 7);
      const to = addDays(from, 6);
      const lessons = await db.schedule(tu.uid, id, from, to);
      await show(
        ctx,
        scheduleText(subject, lessons, from, to, today, locale, t),
        itemKeyboard(t, item, subject, siblings, {
          prev: week > 0 ? week - 1 : null,
          next: week < SCHEDULE_WEEKS - 1 ? week + 1 : null,
        }),
      );
      return;
    }
    if (item === "a") {
      const month = clamp(page, 1 - ATTENDANCE_MONTHS, 0);
      const from = monthStart(today, month);
      const to = month === 0 ? today : addDays(monthStart(today, month + 1), -1);
      const marks = await db.attendance(tu.uid, id, from, to);
      await show(
        ctx,
        attendanceText(subject, marks, from, locale, t),
        itemKeyboard(t, item, subject, siblings, {
          prev: month > 1 - ATTENDANCE_MONTHS ? month - 1 : null,
          next: month < 0 ? month + 1 : null,
        }),
      );
      return;
    }
    if (item === "x") {
      const cards = await db.scores(tu.uid, id);
      await show(
        ctx,
        titled(scoresText(subject.student_name, cards, today, locale, t)),
        itemKeyboard(t, item, subject, siblings),
      );
      return;
    }
    const summary = await db.payments(tu.uid, id);
    const receipts = new InlineKeyboard();
    for (const p of summary.payments) {
      receipts.text(t("bot.receiptButton", { receiptNo: p.receiptNo }), `r:${p.paymentId}`).row();
    }
    await show(
      ctx,
      paymentsText(subject, summary, locale, t),
      itemKeyboard(t, item, subject, siblings, undefined, receipts),
    );
  }

  // Every button press is answered first, so its spinner stops. A press too old to answer still does its work.
  bot.on("callback_query", async (ctx, next) => {
    await ctx.answerCallbackQuery().catch(() => undefined);
    await next();
  });

  // /start [c_{slug}]: the home screen if linked (in the deep link's center), else linking continues.
  bot.command("start", async (ctx) => {
    const tu = await turn(ctx);
    if (!tu) return;
    const links = await db.refreshLinks(tu.uid);
    const param = typeof ctx.match === "string" ? ctx.match.trim() : "";
    if (/^c_[a-z0-9-]{2,63}$/.test(param)) {
      const center = await db.centerBySlug(param.slice(2));
      if (center && links.some((l) => l.center_id === center)) {
        tu.state.activeCenterId = center;
        tu.state.startCenterId = null;
      } else {
        tu.state.startCenterId = center;
      }
      await save(tu);
    }
    await route(ctx, tu, links.length > 0);
  });

  bot.command("menu", async (ctx) => {
    const tu = await turn(ctx);
    if (tu) await route(ctx, tu, (await db.refreshLinks(tu.uid)).length > 0);
  });

  for (const [command, item] of Object.entries(ITEM_COMMANDS)) {
    bot.command(command, async (ctx) => {
      const tu = await turn(ctx);
      if (tu) await openItem(ctx, tu, item);
    });
  }

  bot.command("settings", async (ctx) => {
    const tu = await turn(ctx);
    if (tu) await showSettings(ctx, tu);
  });

  bot.command("help", async (ctx) => {
    const tu = await turn(ctx);
    if (tu) await show(ctx, esc(tu.t("bot.help")));
  });

  bot.callbackQuery(/^l:(uz|ru|en)$/, async (ctx) => {
    const tu = await turn(ctx);
    if (!tu) return;
    tu.locale = toLocale(ctx.match[1]);
    tu.t = translator(tu.locale);
    tu.state.locale = tu.locale;
    await save(tu);
    await db.setLocale(tu.uid, tu.locale);
    if ((await db.refreshLinks(tu.uid)).length > 0) return showMenu(ctx, tu);
    // The contact button can't sit on an edited message, so the picker goes and a new message asks.
    await ctx.deleteMessage().catch(() => undefined);
    await askContact(ctx, tu);
  });

  bot.on("message:contact", async (ctx) => {
    const tu = await turn(ctx);
    if (!tu) return;
    const contact = ctx.message.contact;
    // Only the user's own number: a forwarded or picked contact has another (or no) user_id.
    if (contact.user_id !== ctx.from.id) {
      await askContact(ctx, tu, "bot.notYourContact");
      return;
    }
    const phone = `+${contact.phone_number.replace(/\D/g, "")}`;
    const links = await db.linkContact(tu.uid, ctx.chat.id, phone, tu.locale);
    const remove = { reply_markup: { remove_keyboard: true as const } };
    if (links.length === 0) {
      // The button stays: once the center adds the number, one tap links them.
      await askContact(ctx, tu, "bot.noMatch");
      return;
    }
    const subjects = await db.subjects(tu.uid);
    const staffCenters = [
      ...new Set(links.filter((l) => l.subject === "staff").map((l) => l.center_name)),
    ];
    const lines: string[] = [];
    if (subjects.length) {
      const names = subjects
        .map((s) => tu.t("bot.linkedItem", { name: s.student_name, center: s.center_name }))
        .join(", ");
      lines.push(tu.t("bot.linked", { names }));
    }
    if (staffCenters.length)
      lines.push(tu.t("bot.staffLinked", { centers: staffCenters.join(", ") }));
    if (lines.length === 0) lines.push(tu.t("bot.linkedNoStudents"));
    const centerIds = new Set(subjects.map((s) => s.center_id));
    if (tu.state.startCenterId && centerIds.has(tu.state.startCenterId)) {
      tu.state.activeCenterId = tu.state.startCenterId;
    } else if (centerIds.size === 1) {
      tu.state.activeCenterId = [...centerIds][0]!;
    }
    tu.state.startCenterId = null;
    await save(tu);
    await ctx.reply(lines.join("\n"), remove);
    if (subjects.length) await showMenu(ctx, tu);
  });

  bot.callbackQuery(/^m:(menu|s|a|p|x|k|o|c)$/, async (ctx) => {
    const tu = await turn(ctx);
    if (!tu) return;
    const what = ctx.match[1];
    if (what === "menu") return showMenu(ctx, tu);
    if (what === "s" || what === "a" || what === "p" || what === "x")
      return openItem(ctx, tu, what);
    if (what === "k") return showContacts(ctx, tu);
    if (what === "c") return pickCenter(ctx, tu, (await scope(tu)).centers);
    await showSettings(ctx, tu);
  });

  // s:{item}:{student}[:{page}]: a child picker or tab, and the paging buttons.
  bot.callbackQuery(/^s:([sapx]):([0-9a-f-]{36})(?::(-?\d{1,2}))?$/, async (ctx) => {
    const tu = await turn(ctx);
    if (!tu) return;
    const all = await db.subjects(tu.uid);
    const subject = all.find((s) => s.student_id === ctx.match[2]);
    if (!subject) return showMenu(ctx, tu);
    const siblings = all.filter((s) => s.center_id === subject.center_id);
    await runItem(ctx, tu, ctx.match[1] as Item, subject, siblings, Number(ctx.match[3] ?? 0));
  });

  // n:{item}:{student or center}: the button under an alert, which may be about any of the user's centers.
  bot.callbackQuery(/^n:([sapx]):([0-9a-f-]{36})$/, async (ctx) => {
    const tu = await turn(ctx);
    if (!tu) return;
    const item = ctx.match[1] as Item;
    const id = ctx.match[2]!;
    const all = await db.subjects(tu.uid);
    const subject = all.find((s) => s.student_id === id);
    const center = subject?.center_id ?? all.find((s) => s.center_id === id)?.center_id;
    if (center && center !== tu.state.activeCenterId) {
      tu.state.activeCenterId = center;
      await save(tu);
    }
    if (subject) {
      const siblings = all.filter((s) => s.center_id === subject.center_id);
      return runItem(ctx, tu, item, subject, siblings);
    }
    await openItem(ctx, tu, item);
  });

  bot.callbackQuery(/^c:([0-9a-f-]{36})$/, async (ctx) => {
    const tu = await turn(ctx);
    if (!tu) return;
    tu.state.activeCenterId = ctx.match[1]!;
    await save(tu);
    await showMenu(ctx, tu);
  });

  bot.callbackQuery(/^r:([0-9a-f-]{36})$/, async (ctx) => {
    const tu = await turn(ctx);
    if (!tu) return;
    const data = await db.receiptData(ctx.match[1]!, tu.uid);
    await ctx.replyWithChatAction("upload_document").catch(() => undefined);
    const pdf = await receiptPdf(data, tu.locale);
    await ctx.replyWithDocument(new InputFile(pdf, `${data.receiptNo}.pdf`));
  });

  bot.callbackQuery("o:lang", async (ctx) => {
    await askLanguage(ctx);
  });

  bot.callbackQuery("u:ask", async (ctx) => {
    const tu = await turn(ctx);
    if (!tu) return;
    await show(
      ctx,
      esc(tu.t("bot.unlinkConfirm")),
      new InlineKeyboard()
        .text(tu.t("bot.unlinkYes"), "u:yes")
        .text(tu.t("bot.unlinkNo"), "m:menu"),
    );
  });

  bot.callbackQuery("u:yes", async (ctx) => {
    const tu = await turn(ctx);
    if (!tu) return;
    await db.unlink(tu.uid);
    tu.state = { locale: tu.locale };
    await save(tu);
    await show(ctx, esc(tu.t("bot.unlinked")));
  });

  // A button from an older version of the bot: back to the home screen instead of nothing happening.
  bot.on("callback_query", async (ctx) => {
    const tu = await turn(ctx);
    if (tu) await showMenu(ctx, tu);
  });

  // Blocking the bot ends the user's links; the outbox then skips Telegram for them (SMS fallback applies).
  bot.on("my_chat_member", async (ctx) => {
    if (ctx.chat.type !== "private") return;
    const status = ctx.myChatMember.new_chat_member.status;
    if (status === "kicked") {
      const n = await db.unlink(ctx.myChatMember.from.id);
      log(`[bot] user blocked the bot; ${n} link(s) ended`);
    }
  });

  bot.on("message", async (ctx) => {
    const tu = await turn(ctx);
    if (tu) await route(ctx, tu, (await db.refreshLinks(tu.uid)).length > 0);
  });

  bot.catch(async (err) => {
    log(`[bot] update ${err.ctx.update.update_id} failed: ${String(err.error)}`);
    try {
      const tu = await turn(err.ctx).catch(() => null);
      const locale = tu?.locale ?? localeFromTelegram(err.ctx.from?.language_code);
      if (err.ctx.chat?.type === "private") await err.ctx.reply(translator(locale)("bot.error"));
    } catch {
      // The chat may be gone; nothing else to do.
    }
  });

  return bot;
}
