import type { SmsProvider } from "@uteach/adapters";
import { describe, expect, it } from "vitest";
import type { OutboxJob, WorkerDb } from "./db";
import { createSender, menuButton } from "./sender";
import { RateLimiter, type TelegramButton, type TelegramSender } from "./telegram";

const STUDENT = "a0000000-0000-4000-8000-00000000000a";
const CENTER = "c0000000-0000-4000-8000-000000000001";

const job = (extra: Partial<OutboxJob> = {}): OutboxJob => ({
  id: "job-1",
  center_id: CENTER,
  template_key: "absence_alert",
  locale: "ru",
  payload: { studentId: STUDENT, student: "Ali" },
  channel: null,
  attempts: 1,
  student_id: null,
  guardian_id: "g",
  membership_id: null,
  broadcast_id: null,
  fallback_of_id: null,
  telegram_chat_id: "5001",
  phone: null,
  telegram_body: "Ali пропустил занятие",
  telegram_enabled: true,
  sms_body: null,
  sms_template_id: null,
  sms_enabled: false,
  center_name: "Center A",
  center_timezone: "Asia/Tashkent",
  center_currency: "UZS",
  center_sms_enabled: false,
  sms_left: 0,
  ...extra,
});

describe("the button under a message", () => {
  it("leads to the screen the message is about, in the recipient's language", () => {
    expect(menuButton(job())).toEqual({ text: "✅ Посещаемость", data: `n:a:${STUDENT}` });
    expect(menuButton(job({ template_key: "payment_reminder", locale: "en" }))).toEqual({
      text: "💳 Payments",
      data: `n:p:${STUDENT}`,
    });
    expect(menuButton(job({ template_key: "score_posted" }))?.data).toBe(`n:x:${STUDENT}`);
  });

  it("uses the row's student when the message went to the student", () => {
    const own = "a0000000-0000-4000-8000-00000000000b";
    expect(menuButton(job({ student_id: own, payload: {} }))?.data).toBe(`n:a:${own}`);
  });

  it("falls back to the center when only a guardian is known", () => {
    const lessonAlert = job({ template_key: "lesson_cancelled", payload: { group: "IELTS-2" } });
    expect(menuButton(lessonAlert)?.data).toBe(`n:s:${CENTER}`);
  });

  it("fits Telegram's 64 bytes", () => {
    expect(Buffer.byteLength(menuButton(job())!.data)).toBeLessThanOrEqual(64);
  });

  it("broadcasts and staff alerts have none", () => {
    expect(menuButton(job({ template_key: "broadcast" }))).toBeUndefined();
    expect(menuButton(job({ template_key: "substitute_assigned" }))).toBeUndefined();
    expect(menuButton(job({ membership_id: "m", guardian_id: null }))).toBeUndefined();
  });
});

describe("the sender", () => {
  it("sends the button with the message", async () => {
    const sent: { chatId: string; text: string; button?: TelegramButton }[] = [];
    const telegram: TelegramSender = {
      async sendMessage(chatId, text, button) {
        sent.push({ chatId, text, ...(button ? { button } : {}) });
        return "1";
      },
      sendDocument: async () => "2",
    };
    const db = {
      claim: async () => [job(), job({ id: "job-2", template_key: "broadcast" })],
      markSent: async () => true,
    } as unknown as WorkerDb;
    const sender = createSender({
      db,
      telegram,
      sms: {} as SmsProvider,
      limiter: new RateLimiter(0, 0),
      log: () => {},
    });
    const result = await sender.tick();
    expect(result.sent).toBe(2);
    expect(sent[0]).toEqual({
      chatId: "5001",
      text: "Ali пропустил занятие",
      button: { text: "✅ Посещаемость", data: `n:a:${STUDENT}` },
    });
    expect(sent[1]?.button).toBeUndefined();
  });
});
