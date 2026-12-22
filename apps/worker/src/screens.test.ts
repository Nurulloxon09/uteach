import { describe, expect, it } from "vitest";
import type { LessonRow, MarkRow, SubjectRow } from "./db";
import { translator } from "./i18n";
import {
  attendanceText,
  bold,
  contactsText,
  esc,
  homeText,
  joinLines,
  nextLesson,
  paymentsText,
  scheduleText,
  tabNames,
  titled,
} from "./screens";

const t = translator("en");

const subject = (name = "Ali Valiyev"): SubjectRow => ({
  center_id: "c",
  center_name: "Center A",
  timezone: "Asia/Tashkent",
  currency: "UZS",
  student_id: "s",
  student_name: name,
  relation: "child",
});

const lesson = (day: string, utcHour: string, extra: Partial<LessonRow> = {}): LessonRow => ({
  lesson_id: `${day}-${utcHour}`,
  local_date: day,
  starts_at: new Date(`${day}T${utcHour}:00:00Z`),
  ends_at: new Date(`${day}T${utcHour}:30:00Z`),
  timezone: "Asia/Tashkent",
  group_name: "IELTS-2",
  room_name: "Room 3",
  teacher_name: "Aziza",
  status: "scheduled",
  ...extra,
});

const mark = (day: string, status: MarkRow["status"], late_minutes: number | null = null) => ({
  local_date: day,
  group_name: "IELTS-2",
  status,
  late_minutes,
});

describe("html", () => {
  it("escapes what Telegram would refuse", () => {
    expect(esc("A<B> & Co")).toBe("A&lt;B&gt; &amp; Co");
    expect(bold("A&B")).toBe("<b>A&amp;B</b>");
  });

  it("stops at a whole line, never inside an entity", () => {
    const text = joinLines(Array.from({ length: 300 }, () => `${"x".repeat(30)} &amp;`));
    expect(text.length).toBeLessThanOrEqual(4000);
    expect(text.endsWith("&amp;\n…")).toBe(true);
  });

  it("titled text bolds the first line and escapes the rest", () => {
    expect(titled("Ali & Co\n\n1 < 2")).toBe("<b>Ali &amp; Co</b>\n\n1 &lt; 2");
  });
});

describe("home", () => {
  const today = "2026-11-06";

  it("the next lesson skips cancelled and finished ones", () => {
    const now = new Date(`${today}T10:00:00Z`);
    const lessons = [
      lesson(today, "08"),
      lesson(today, "11", { status: "cancelled" }),
      lesson(today, "13"),
    ];
    expect(nextLesson(lessons, now)?.lesson_id).toBe(`${today}-13`);
    expect(nextLesson([lessons[0]!], now)).toBeNull();
    // Under way counts: it hasn't ended yet.
    const during = new Date(`${today}T08:10:00Z`);
    expect(nextLesson(lessons, during)?.lesson_id).toBe(`${today}-08`);
  });

  it("shows each child's next lesson and balance, in the branch's time", () => {
    const text = homeText(
      [
        {
          subject: subject(),
          today,
          next: lesson(today, "13"),
          balance: -50_000_000n,
          currency: "UZS",
        },
        {
          subject: subject("Madina"),
          today,
          next: lesson("2026-11-07", "13"),
          balance: 0n,
          currency: "UZS",
        },
        { subject: subject("Vali"), today, next: null, balance: 10_000_000n, currency: "UZS" },
      ],
      "Center: A",
      "en",
      t,
    );
    expect(text).toContain("<b>Center: A</b>");
    expect(text).toContain("<b>Ali Valiyev</b>\n📅 Today, 18:00 · IELTS-2\n💳 Owes:");
    expect(text).toContain("<b>Madina</b>\n📅 Tomorrow, 18:00 · IELTS-2\n💳 Nothing is owed.");
    expect(text).toContain("<b>Vali</b>\n📅 No lessons in the next two weeks\n💳 Prepaid:");
    expect(text.endsWith("What would you like to see?")).toBe(true);
  });

  it("a name with markup can't break the message", () => {
    const text = homeText(
      [{ subject: subject("A<B"), today, next: null, balance: 0n, currency: "UZS" }],
      null,
      "en",
      t,
    );
    expect(text).toContain("<b>A&lt;B</b>");
  });
});

describe("schedule", () => {
  it("groups by day, names today and tomorrow, and strikes through what is cancelled", () => {
    const text = scheduleText(
      subject(),
      [
        lesson("2026-11-06", "13"),
        lesson("2026-11-06", "15", { room_name: null, teacher_name: null }),
        lesson("2026-11-07", "13", { status: "cancelled" }),
        lesson("2026-11-09", "13"),
      ],
      "2026-11-06",
      "2026-11-12",
      "2026-11-06",
      "en",
      t,
    );
    expect(text).toContain("<b>Today · Fri, Nov 6</b>\n18:00–18:30 · IELTS-2 · Room 3 · Aziza");
    expect(text).toContain("\n20:00–20:30 · IELTS-2\n");
    expect(text).toContain(
      "<b>Tomorrow · Sat, Nov 7</b>\n🚫 <s>18:00–18:30 · IELTS-2 · Room 3 · Aziza</s> · cancelled",
    );
    expect(text).toContain("<b>Mon, Nov 9</b>");
  });

  it("says so when the days are empty", () => {
    const text = scheduleText(subject(), [], "2026-11-13", "2026-11-19", "2026-11-06", "en", t);
    expect(text).toContain("No lessons on these days.");
  });
});

describe("attendance", () => {
  it("leads with the rate and counts, then every mark with the minutes late", () => {
    const text = attendanceText(
      subject(),
      [
        mark("2026-10-05", "present"),
        mark("2026-10-07", "late", 15),
        mark("2026-10-09", "absent"),
        mark("2026-10-12", "excused"),
      ],
      "2026-10-01",
      "en",
      t,
    );
    expect(text).toContain("<b>Ali Valiyev · attendance · October 2026</b>");
    expect(text).toContain("<b>Attendance: 66.7%</b>\n✅ 1 · 🕒 1 · ❌ 1 · 📝 1");
    expect(text).toContain("🕒 Wed, Oct 7 · IELTS-2 · late, 15 min");
    expect(text).toContain("❌ Fri, Oct 9 · IELTS-2 · absent");
  });

  it("hides counts of zero and handles an empty month", () => {
    const text = attendanceText(subject(), [mark("2026-10-05", "present")], "2026-10-01", "en", t);
    expect(text).toContain("<b>Attendance: 100%</b>\n✅ 1\n");
    expect(attendanceText(subject(), [], "2026-09-01", "en", t)).toContain("No marks this month.");
  });

  it("an all-excused month has no rate", () => {
    const text = attendanceText(subject(), [mark("2026-10-05", "excused")], "2026-10-01", "en", t);
    expect(text).toContain("<b>Attendance: —%</b>");
  });
});

describe("payments", () => {
  it("shows the balance, what is unpaid and the last payments", () => {
    const text = paymentsText(
      subject(),
      {
        balance: "-50000000",
        currency: "UZS",
        debts: [
          { dueDate: "2026-10-20", outstanding: "30000000", daysOverdue: 17 },
          { dueDate: "2026-11-20", outstanding: "20000000", daysOverdue: 0 },
        ],
        payments: [
          {
            paymentId: "p",
            paidAt: "2026-10-01T20:00:00Z",
            amount: "60000000",
            receiptNo: "CHI-2026-000001",
          },
        ],
      },
      "en",
      t,
    );
    expect(text).toContain("<b>Ali Valiyev · payments</b>");
    expect(text).toContain("<b>Owes:");
    expect(text).toContain("17 days overdue");
    // 20:00 UTC is already the 2nd in Tashkent.
    expect(text).toContain("Fri, Oct 2 ·");
    expect(text).toContain("CHI-2026-000001");
  });

  it("has a line for no payments and no debts", () => {
    const text = paymentsText(
      subject(),
      { balance: "0", currency: "UZS", debts: [], payments: [] },
      "en",
      t,
    );
    expect(text).toContain("<b>Nothing is owed.</b>");
    expect(text).toContain("No payments yet.");
    expect(text).not.toContain("Unpaid:");
  });
});

describe("contacts", () => {
  it("lists what each branch has filled in", () => {
    const text = contactsText(
      "Center A",
      [
        { branch_name: "Chilonzor", address: "Chilonzor 5", phone: "+998712000001" },
        { branch_name: "Yunusobod", address: null, phone: "+998712000002" },
        { branch_name: "Empty", address: null, phone: null },
      ],
      t,
    );
    expect(text).toContain("<b>Center A · contacts</b>");
    expect(text).toContain("<b>Chilonzor</b>\n📍 Chilonzor 5\n📞 +998712000001");
    expect(text).toContain("<b>Yunusobod</b>\n📞 +998712000002");
    expect(text).not.toContain("Empty");
  });

  it("says so when a center has filled in nothing", () => {
    expect(contactsText("A", [{ branch_name: "B", address: null, phone: null }], t)).toContain(
      "hasn't added its contacts",
    );
  });
});

describe("child tabs", () => {
  it("uses first names, and full names when those would look the same", () => {
    expect(tabNames([subject("Ali Valiyev"), subject("Madina Valiyeva")])).toEqual([
      "Ali",
      "Madina",
    ]);
    expect(tabNames([subject("Valiyev Ali"), subject("Valiyev Madina")])).toEqual([
      "Valiyev Ali",
      "Valiyev Madina",
    ]);
  });
});
