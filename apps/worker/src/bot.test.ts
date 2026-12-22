import type { Update } from "grammy/types";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createBot } from "./bot";
import type {
  BotState,
  BranchContact,
  LessonRow,
  LinkRow,
  MarkRow,
  StaffDay,
  SubjectRow,
  WorkerDb,
} from "./db";
import { addDays, monthStart, todayIn } from "./i18n";
import { startFakeTelegram, type FakeTelegram } from "./testing/fake-telegram";

/**
 * The bot's flows against a fake Bot API and an in-memory database, so they run with `pnpm test`. The real database
 * side is covered by worker.integration.test.ts and pgTAP (m4_telegram, m7h_bot).
 */
const CENTER_A = "a0000000-0000-4000-8000-000000000001";
const CENTER_B = "b0000000-0000-4000-8000-000000000001";
const ALI = "a0000000-0000-4000-8000-00000000000a";
const MADINA = "a0000000-0000-4000-8000-00000000000b";
const VALI = "b0000000-0000-4000-8000-00000000000a";
const USER = 5001;

const subject = (id: string, name: string, center = CENTER_A): SubjectRow => ({
  center_id: center,
  center_name: center === CENTER_A ? "Center A" : "Center B",
  timezone: "Asia/Tashkent",
  currency: "UZS",
  student_id: id,
  student_name: name,
  relation: "child",
});

const link = (subjectKind: LinkRow["subject"], center = CENTER_A): LinkRow => ({
  link_id: `l-${subjectKind}-${center}`,
  center_id: center,
  center_name: center === CENTER_A ? "Center A" : "Center B",
  subject: subjectKind,
  subject_id: `s-${subjectKind}`,
  name: "Someone",
});

/** What the database would answer; each test sets the parts it cares about. */
type World = {
  subjects: SubjectRow[];
  links: LinkRow[];
  matches: LinkRow[];
  contacts: BranchContact[];
  marks: MarkRow[];
  staffDays: StaffDay[];
  staffOffsets: number[];
  sessions: Map<number, BotState>;
  scheduleRanges: { student: string; from: string; to: string }[];
  attendanceRanges: { student: string; from: string; to: string }[];
};

const world = {} as World;

function resetWorld() {
  Object.assign(world, {
    subjects: [subject(ALI, "Ali Valiyev")],
    links: [link("guardian")],
    matches: [],
    contacts: [],
    marks: [],
    staffDays: [],
    staffOffsets: [],
    sessions: new Map<number, BotState>(),
    scheduleRanges: [],
    attendanceRanges: [],
  } satisfies World);
}

const memoryDb = {
  getSession: async (uid: number) => world.sessions.get(uid) ?? null,
  setSession: async (uid: number, state: BotState) => void world.sessions.set(uid, state),
  setLocale: async () => undefined,
  centerBySlug: async (slug: string) => (slug === "center-b" ? CENTER_B : null),
  subjects: async () => world.subjects,
  refreshLinks: async () => world.links,
  linkContact: async () => {
    world.links = world.matches;
    return world.links;
  },
  unlink: async () => {
    const n = world.links.length;
    world.links = [];
    world.subjects = [];
    return n;
  },
  schedule: async (_: number, student: string, from: string, to: string): Promise<LessonRow[]> => {
    world.scheduleRanges.push({ student, from, to });
    return [
      {
        lesson_id: `lesson-${from}`,
        local_date: from,
        starts_at: new Date(`${from}T13:00:00Z`),
        ends_at: new Date(`${from}T14:00:00Z`),
        timezone: "Asia/Tashkent",
        group_name: "IELTS-2",
        room_name: null,
        teacher_name: null,
        status: "scheduled",
      },
    ];
  },
  attendance: async (_: number, student: string, from: string, to: string) => {
    world.attendanceRanges.push({ student, from, to });
    return world.marks;
  },
  payments: async () => ({ balance: "-50000000", currency: "UZS", debts: [], payments: [] }),
  scores: async () => [],
  contacts: async () => world.contacts,
  staffDay: async (_: number, offset: number) => {
    world.staffOffsets.push(offset);
    return world.staffDays;
  },
} as unknown as WorkerDb;

let updateId = 1;
const tgUser = { id: USER, is_bot: false, first_name: "Parent", language_code: "en" };
const chat = { id: USER, type: "private" as const, first_name: "Parent" };

const message = (extra: Record<string, unknown>) =>
  ({
    update_id: updateId++,
    message: {
      message_id: updateId,
      date: Math.floor(Date.now() / 1000),
      chat,
      from: tgUser,
      ...extra,
    },
  }) as unknown as Update;

const command = (text: string) =>
  message({
    text,
    entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]!.length }],
  });

const press = (data: string) =>
  ({
    update_id: updateId++,
    callback_query: {
      id: `cq${updateId}`,
      from: tgUser,
      chat_instance: "ci",
      data,
      message: { message_id: 1, date: 0, chat, text: "a screen" },
    },
  }) as unknown as Update;

const ownContact = () =>
  message({ contact: { phone_number: "998901112233", first_name: "Parent", user_id: USER } });

describe("the bot", () => {
  let fake: FakeTelegram;
  let bot: ReturnType<typeof createBot>;
  const last = () => fake.sentTo(USER).at(-1)!;
  const buttons = () => {
    const markup = JSON.parse(last().replyMarkup ?? "{}") as {
      inline_keyboard?: { text: string; callback_data: string }[][];
    };
    return (markup.inline_keyboard ?? []).flat();
  };
  const labels = () => buttons().map((b) => b.text);
  const data = () => buttons().map((b) => b.callback_data);

  beforeAll(async () => {
    fake = await startFakeTelegram();
    bot = createBot(
      "123:TEST",
      { db: memoryDb, log: () => {} },
      { client: { apiRoot: fake.apiRoot } },
    );
    await bot.init();
  });

  afterAll(async () => {
    await fake.close();
  });

  beforeEach(() => {
    resetWorld();
    fake.clearFailures();
    fake.calls.length = 0;
    world.sessions.set(USER, { locale: "en" });
  });

  describe("screens change in place", () => {
    it("a button press edits the message it sits on, as HTML", async () => {
      await bot.handleUpdate(press("m:s"));
      expect(fake.sentTo(USER)).toHaveLength(1);
      expect(last().method).toBe("editMessageText");
      expect(last().parseMode).toBe("HTML");
      expect(last().text).toContain("<b>Ali Valiyev · lessons");

      await bot.handleUpdate(press("m:menu"));
      expect(fake.sentTo(USER).map((c) => c.method)).toEqual([
        "editMessageText",
        "editMessageText",
      ]);
      expect(last().text).toContain("What would you like to see?");
    });

    it("pressing the same button twice is not an error", async () => {
      fake.failNext("editMessageText", {
        error_code: 400,
        description: "Bad Request: message is not modified",
      });
      await bot.handleUpdate(press("m:s"));
      expect(fake.calls.some((c) => c.method === "sendMessage")).toBe(false);
    });

    it("a message that can't be edited gets a new one", async () => {
      fake.failNext("editMessageText", {
        error_code: 400,
        description: "Bad Request: there is no text in the message to edit",
      });
      await bot.handleUpdate(press("m:s"));
      expect(last().method).toBe("sendMessage");
      expect(last().text).toContain("Ali Valiyev");
    });

    it("Telegram being down is not hidden behind a second message", async () => {
      fake.failNext("editMessageText", { error_code: 502, description: "Bad Gateway" });
      await expect(bot.handleUpdate(press("m:s"))).rejects.toThrow();
      expect(fake.calls.some((c) => c.method === "sendMessage")).toBe(false);
    });

    it("a press too old to answer still does its work", async () => {
      fake.failNext("answerCallbackQuery", {
        error_code: 400,
        description: "Bad Request: query is too old and response timeout expired",
      });
      await bot.handleUpdate(press("m:s"));
      expect(last().text).toContain("Ali Valiyev");
    });

    it("a button this version doesn't know goes home", async () => {
      await bot.handleUpdate(press("old:thing"));
      expect(fake.calls.map((c) => c.method)).toContain("answerCallbackQuery");
      expect(last().text).toContain("What would you like to see?");
    });

    it("/commands send a new message", async () => {
      await bot.handleUpdate(command("/payments"));
      expect(last().method).toBe("sendMessage");
      expect(last().text).toContain("<b>Ali Valiyev · payments</b>");
      await bot.handleUpdate(command("/help"));
      expect(last().text).toContain("/menu");
    });
  });

  describe("the home screen", () => {
    it("shows each child's next lesson and balance with every item", async () => {
      world.subjects = [subject(ALI, "Ali Valiyev"), subject(MADINA, "Madina Valiyeva")];
      await bot.handleUpdate(command("/menu"));
      expect(last().text).toContain("<b>Ali Valiyev</b>");
      expect(last().text).toContain("<b>Madina Valiyeva</b>");
      expect(last().text).toContain("💳 Owes:");
      expect(data()).toEqual(["m:s", "m:a", "m:p", "m:x", "m:r", "m:k", "m:o"]);
    });

    it("a name with markup doesn't break the message", async () => {
      world.subjects = [subject(ALI, "A<B & Co")];
      await bot.handleUpdate(command("/menu"));
      expect(last().text).toContain("<b>A&lt;B &amp; Co</b>");
      await bot.handleUpdate(press("m:s"));
      expect(last().text).toContain("A&lt;B &amp; Co");
    });

    it("with several centers it asks which, then says which it shows", async () => {
      world.subjects = [subject(ALI, "Ali"), subject(VALI, "Vali", CENTER_B)];
      await bot.handleUpdate(command("/menu"));
      expect(last().text).toContain("Choose a center");
      await bot.handleUpdate(press(`c:${CENTER_B}`));
      expect(last().text).toContain("<b>Center: Center B</b>");
      expect(last().text).toContain("<b>Vali</b>");
      expect(last().text).not.toContain("<b>Ali</b>");
      expect(data()).toContain("m:c");
    });

    it("contacts show the center's branches", async () => {
      world.contacts = [{ branch_name: "Main", address: "Street 1", phone: "+998712000001" }];
      await bot.handleUpdate(press("m:k"));
      expect(last().text).toContain("<b>Center A · contacts</b>");
      expect(last().text).toContain("+998712000001");
      expect(data()).toEqual(["m:menu"]);
    });
  });

  describe("children and paging", () => {
    beforeEach(() => {
      world.subjects = [subject(ALI, "Ali Valiyev"), subject(MADINA, "Madina Valiyeva")];
    });

    it("several children: pick one, then switch with tabs", async () => {
      await bot.handleUpdate(press("m:s"));
      expect(last().text).toContain("Choose a student");
      expect(data()).toEqual([`s:s:${ALI}`, `s:s:${MADINA}`, "m:menu"]);

      await bot.handleUpdate(press(`s:s:${ALI}`));
      expect(last().text).toContain("Ali Valiyev · lessons");
      expect(labels()).toContain("• Ali");
      expect(labels()).toContain("Madina");

      await bot.handleUpdate(press(`s:s:${MADINA}`));
      expect(last().method).toBe("editMessageText");
      expect(last().text).toContain("Madina Valiyeva · lessons");
      expect(labels()).toContain("• Madina");
    });

    it("the schedule pages by week, 8 weeks at most", async () => {
      const today = todayIn("Asia/Tashkent");
      await bot.handleUpdate(press(`s:s:${ALI}`));
      expect(world.scheduleRanges.at(-1)).toEqual({
        student: ALI,
        from: today,
        to: addDays(today, 6),
      });
      expect(data()).toContain(`s:s:${ALI}:1`);
      expect(labels()).not.toContain("◀️ Earlier");

      await bot.handleUpdate(press(`s:s:${ALI}:1`));
      expect(world.scheduleRanges.at(-1)?.from).toBe(addDays(today, 7));
      expect(data()).toEqual(
        expect.arrayContaining([`s:s:${ALI}:0`, `s:s:${ALI}:2`, `s:s:${MADINA}`]),
      );

      // Asking past the end (an old button, a made-up one) stops at the last week.
      await bot.handleUpdate(press(`s:s:${ALI}:99`));
      expect(world.scheduleRanges.at(-1)?.from).toBe(addDays(today, 7 * 7));
      expect(labels()).not.toContain("Later ▶️");
    });

    it("attendance pages by month, 12 months at most", async () => {
      const today = todayIn("Asia/Tashkent");
      await bot.handleUpdate(press(`s:a:${ALI}`));
      expect(world.attendanceRanges.at(-1)).toEqual({
        student: ALI,
        from: monthStart(today),
        to: today,
      });
      expect(data()).toContain(`s:a:${ALI}:-1`);
      expect(labels()).not.toContain("Later ▶️");

      await bot.handleUpdate(press(`s:a:${ALI}:-1`));
      expect(world.attendanceRanges.at(-1)).toEqual({
        student: ALI,
        from: monthStart(today, -1),
        to: addDays(monthStart(today), -1),
      });
      expect(data()).toContain(`s:a:${ALI}:0`);

      await bot.handleUpdate(press(`s:a:${ALI}:-50`));
      expect(world.attendanceRanges.at(-1)?.from).toBe(monthStart(today, -11));
      expect(labels()).not.toContain("◀️ Earlier");
    });

    it("someone else's student goes home", async () => {
      await bot.handleUpdate(press(`s:s:${VALI}`));
      expect(world.scheduleRanges.some((r) => r.student === VALI)).toBe(false);
      expect(last().text).toContain("What would you like to see?");
    });
  });

  describe("the button under an alert", () => {
    it("opens that child in a new message and leaves the alert alone", async () => {
      world.subjects = [subject(ALI, "Ali Valiyev"), subject(MADINA, "Madina Valiyeva")];
      await bot.handleUpdate(press(`n:a:${MADINA}`));
      expect(last().method).toBe("sendMessage");
      expect(fake.calls.some((c) => c.method === "editMessageText")).toBe(false);
      expect(last().text).toContain("Madina Valiyeva · attendance");
    });

    it("moves to the alert's center, so going home stays there", async () => {
      world.subjects = [subject(ALI, "Ali"), subject(VALI, "Vali", CENTER_B)];
      world.sessions.set(USER, { locale: "en", activeCenterId: CENTER_A });
      await bot.handleUpdate(press(`n:s:${VALI}`));
      expect(last().text).toContain("Vali · lessons");
      expect(world.sessions.get(USER)?.activeCenterId).toBe(CENTER_B);
      expect(labels()).not.toContain("Ali");
    });

    it("an alert that only knows the center asks which child, in a new message", async () => {
      world.subjects = [
        subject(ALI, "Ali"),
        subject(MADINA, "Madina"),
        subject(VALI, "Vali", CENTER_B),
      ];
      await bot.handleUpdate(press(`n:s:${CENTER_A}`));
      expect(last().method).toBe("sendMessage");
      expect(last().text).toContain("Choose a student");
      expect(data()).toEqual([`s:s:${ALI}`, `s:s:${MADINA}`, "m:menu"]);
    });

    it("after unlinking it says how to link again", async () => {
      world.subjects = [];
      world.links = [];
      await bot.handleUpdate(press(`n:a:${ALI}`));
      expect(last().text).toContain("/start");
    });
  });

  describe("linking", () => {
    const contactButton = () => last().replyMarkup?.includes("request_contact") ?? false;

    beforeEach(() => {
      world.links = [];
      world.subjects = [];
      world.sessions.clear();
    });

    it("a new user picks a language; the picker goes and the contact button comes", async () => {
      await bot.handleUpdate(command("/start"));
      expect(last().text).toContain("Tilni tanlang");
      await bot.handleUpdate(press("l:ru"));
      expect(fake.calls.map((c) => c.method)).toContain("deleteMessage");
      expect(last().text).toContain("Отправьте свой номер");
      expect(contactButton()).toBe(true);
    });

    it("someone who already chose a language goes straight to the contact", async () => {
      world.sessions.set(USER, { locale: "en" });
      await bot.handleUpdate(command("/start"));
      expect(last().text).toContain("Share your phone number");
      expect(contactButton()).toBe(true);
    });

    it("typing mid-way asks for the contact again, not the language", async () => {
      world.sessions.set(USER, { locale: "en" });
      await bot.handleUpdate(message({ text: "hello?" }));
      expect(last().text).toContain("Share your phone number");
    });

    it("an unknown number keeps the button, for when the center adds it", async () => {
      world.sessions.set(USER, { locale: "en" });
      await bot.handleUpdate(ownContact());
      expect(last().text).toContain("couldn't find this number");
      expect(contactButton()).toBe(true);
    });

    it("a guardian with no active students gets a reply, not an empty message", async () => {
      world.sessions.set(USER, { locale: "en" });
      world.matches = [link("guardian")];
      await bot.handleUpdate(ownContact());
      expect(last().text).toContain("no active students");
      await bot.handleUpdate(command("/menu"));
      expect(last().text).toContain("no active students");
      expect(data()).toEqual(["m:o"]);
    });

    it("sharing the contact links and opens home", async () => {
      world.sessions.set(USER, { locale: "en" });
      world.matches = [link("guardian")];
      world.subjects = [subject(ALI, "Ali")];
      await bot.handleUpdate(ownContact());
      const texts = fake.sentTo(USER).map((c) => c.text);
      expect(texts[0]).toContain("Linked: Ali (Center A)");
      expect(fake.sentTo(USER)[0]?.replyMarkup).toContain("remove_keyboard");
      expect(texts[1]).toContain("What would you like to see?");
    });

    it("a center's deep link is remembered until they link", async () => {
      world.matches = [link("guardian"), link("guardian", CENTER_B)];
      world.subjects = [subject(ALI, "Ali"), subject(VALI, "Vali", CENTER_B)];
      world.sessions.set(USER, { locale: "en" });
      await bot.handleUpdate(command("/start c_center-b"));
      expect(world.sessions.get(USER)?.startCenterId).toBe(CENTER_B);
      await bot.handleUpdate(ownContact());
      expect(world.sessions.get(USER)?.activeCenterId).toBe(CENTER_B);
      expect(world.sessions.get(USER)?.startCenterId).toBeNull();
      expect(last().text).toContain("<b>Vali</b>");
    });
  });

  describe("someone already linked", () => {
    it("/start goes home instead of asking for the language again", async () => {
      await bot.handleUpdate(command("/start"));
      expect(last().text).toContain("What would you like to see?");
      expect(last().text).not.toContain("Choose your language");
    });

    it("a center's deep link opens that center", async () => {
      world.subjects = [subject(ALI, "Ali"), subject(VALI, "Vali", CENTER_B)];
      world.links = [link("guardian"), link("guardian", CENTER_B)];
      world.sessions.set(USER, { locale: "en", activeCenterId: CENTER_A });
      await bot.handleUpdate(command("/start c_center-b"));
      expect(world.sessions.get(USER)?.activeCenterId).toBe(CENTER_B);
      expect(last().text).toContain("<b>Vali</b>");
    });

    it("a deep link to a center they aren't in changes nothing they see", async () => {
      world.sessions.set(USER, { locale: "en", activeCenterId: CENTER_A });
      await bot.handleUpdate(command("/start c_center-b"));
      expect(world.sessions.get(USER)?.activeCenterId).toBe(CENTER_A);
      expect(last().text).toContain("<b>Ali Valiyev</b>");
    });

    it("changing the language redraws the screen in it", async () => {
      await bot.handleUpdate(press("o:lang"));
      expect(last().method).toBe("editMessageText");
      expect(last().text).toContain("Выберите язык");
      await bot.handleUpdate(press("l:ru"));
      expect(last().method).toBe("editMessageText");
      expect(last().text).toContain("Что показать?");
      expect(world.sessions.get(USER)?.locale).toBe("ru");
    });

    it("settings offer unlinking only to someone linked", async () => {
      await bot.handleUpdate(command("/settings"));
      expect(data()).toEqual(["o:lang", "u:ask", "m:menu"]);
      world.links = [];
      await bot.handleUpdate(command("/settings"));
      expect(data()).toEqual(["o:lang", "m:menu"]);
    });

    it("unlinking asks first, then confirms in place", async () => {
      await bot.handleUpdate(press("u:ask"));
      expect(data()).toEqual(["u:yes", "m:menu"]);
      await bot.handleUpdate(press("u:yes"));
      expect(last().method).toBe("editMessageText");
      expect(last().text).toContain("/start");
      expect(world.links).toEqual([]);
    });
  });

  describe("the report", () => {
    /** A press on a button under a picture. */
    const pressPicture = (what: string) => {
      const update = press(what) as unknown as { callback_query: { message: object } };
      Object.assign(update.callback_query.message, {
        text: undefined,
        caption: "report",
        photo: [{ file_id: "x", file_unique_id: "x", width: 1, height: 1 }],
      });
      return update as unknown as Update;
    };

    it("is a picture with the child and month under it", async () => {
      await bot.handleUpdate(press("m:r"));
      expect(last().method).toBe("sendPhoto");
      expect(last().text).toContain("Ali Valiyev · ");
      expect(data()).toEqual([`s:r:${ALI}:-1`, "m:menu"]);
    });

    it("pages in place, and the menu comes as a new message under it", async () => {
      await bot.handleUpdate(pressPicture(`s:r:${ALI}:-1`));
      expect(last().method).toBe("editMessageMedia");
      const today = todayIn("Asia/Tashkent");
      expect(world.attendanceRanges.at(-1)).toEqual({
        student: ALI,
        from: monthStart(today, -1),
        to: addDays(monthStart(today), -1),
      });
      await bot.handleUpdate(pressPicture("m:menu"));
      expect(last().method).toBe("sendMessage");
    });

    it("never opens for someone else's child", async () => {
      await bot.handleUpdate(press(`s:r:${VALI}`));
      expect(fake.calls.some((c) => c.method === "sendPhoto")).toBe(false);
    });
  });

  it("a new user meets the banner with the languages under it", async () => {
    world.links = [];
    world.subjects = [];
    world.sessions.clear();
    await bot.handleUpdate(command("/start"));
    expect(last().method).toBe("sendPhoto");
    expect(data()).toEqual(["l:uz", "l:ru", "l:en"]);
  });

  describe("staff", () => {
    beforeEach(() => {
      world.subjects = [];
      world.links = [link("staff")];
    });

    const day = (extra: Partial<StaffDay> = {}): StaffDay => ({
      center: "Center <A>",
      currency: "UZS",
      day: todayIn("Asia/Tashkent"),
      role: "owner",
      lessons: [],
      collected: null,
      debt: null,
      ...extra,
    });

    it("open on today: money for an owner, days ahead, refresh and settings", async () => {
      world.staffDays = [
        day({
          collected: { amount: "120000000", count: 3 },
          debt: { amount: "45000000", students: 2 },
        }),
      ];
      await bot.handleUpdate(command("/menu"));
      expect(last().text).toContain("Center &lt;A&gt; · Today");
      expect(last().text).toContain("Collected today:");
      expect(last().text).toContain("(students: 2)");
      expect(data()).toEqual(["t:1", "t:0", "m:o"]);
      expect(world.staffOffsets).toEqual([0]);

      await bot.handleUpdate(press("t:1"));
      expect(last().method).toBe("editMessageText");
      expect(world.staffOffsets).toEqual([0, 1]);
      expect(data()).toEqual(["t:0", "t:2", "t:1", "m:o"]);
    });

    it("no money lines when the database gives none", async () => {
      world.staffDays = [day({ role: "teacher" })];
      await bot.handleUpdate(command("/today"));
      expect(last().text).not.toContain("Collected");
      expect(last().text).not.toContain("Debts");
      expect(last().text).toContain("No lessons on this day.");
    });

    it("without active access get told so", async () => {
      await bot.handleUpdate(command("/today"));
      expect(last().text).toContain("don't have active staff access");
      expect(data()).toEqual(["m:o"]);
    });

    it("who are also parents reach both from the home screen", async () => {
      world.subjects = [subject(ALI, "Ali Valiyev")];
      world.links = [link("guardian"), link("staff")];
      world.staffDays = [day()];
      await bot.handleUpdate(command("/menu"));
      expect(data()).toContain("t:0");
      await bot.handleUpdate(press("t:0"));
      expect(data()).toContain("m:menu");
    });

    it("parents who type /today get their own menu", async () => {
      world.subjects = [subject(ALI, "Ali Valiyev")];
      world.links = [link("guardian")];
      await bot.handleUpdate(command("/today"));
      expect(last().text).toContain("What would you like to see?");
      expect(world.staffOffsets).toEqual([]);
    });

    it("who blocked the bot are asked for their contact when they come back", async () => {
      world.links = [];
      // A session from before M7h still says `staff`.
      world.sessions.set(USER, { locale: "en", staff: true } as BotState);
      await bot.handleUpdate(command("/start"));
      expect(last().text).toContain("Share your phone number");
    });
  });

  it("an error is apologised for in the language the user chose", async () => {
    world.sessions.set(USER, { locale: "uz" });
    const failing = createBot(
      "123:TEST",
      {
        db: {
          ...memoryDb,
          subjects: async () => {
            throw new Error("database down");
          },
        } as unknown as WorkerDb,
        log: () => {},
      },
      { client: { apiRoot: fake.apiRoot } },
    );
    await failing.init();
    const error = await failing.handleUpdate(press("m:s")).catch((e: unknown) => e);
    await (failing as unknown as { errorHandler(e: unknown): Promise<void> }).errorHandler(error);
    expect(last().text).toBe("Nimadir xato ketdi. Qaytadan urinib koʻring.");
  });

  it("ignores groups", async () => {
    const before = fake.calls.length;
    await bot.handleUpdate({
      update_id: updateId++,
      message: {
        message_id: 1,
        date: 0,
        chat: { id: -100, type: "group", title: "Parents" },
        from: tgUser,
        text: "hello",
      },
    } as unknown as Update);
    expect(fake.calls.length).toBe(before);
  });
});
