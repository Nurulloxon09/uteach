import { attendanceRateBp, countMarks } from "@uteach/core";
import { formatMoney, intlLocale, type Locale } from "@uteach/i18n";
import type {
  BranchContact,
  LessonRow,
  MarkRow,
  PaymentsSummary,
  StaffDay,
  SubjectRow,
} from "./db";
import { addDays, formatDay, formatMonth, formatTime, todayIn, type Translate } from "./i18n";

/**
 * The bot's screens as Telegram HTML (17, M7h): data in, text out, no I/O. Names and everything else people type
 * go through `esc`, because Telegram refuses a message with a stray `<` or `&`.
 */
const MAX_TEXT = 4000;

export const esc = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const bold = (text: string) => `<b>${esc(text)}</b>`;

/** Joins lines and stops at a whole line: a cut inside a tag or an entity would be refused too. */
export function joinLines(lines: readonly string[]): string {
  let out = "";
  for (const line of lines) {
    const next = out ? `${out}\n${line}` : line;
    if (next.length > MAX_TEXT - 2) return `${out}\n…`;
    out = next;
  }
  return out;
}

/** Plain text whose first line is the title. */
export function titled(plain: string): string {
  const [title = "", ...rest] = plain.split("\n");
  return joinLines([bold(title), ...rest.map(esc)]);
}

/** "Today" and "Tomorrow" in words, any other day as a date. */
function dayWord(day: string, today: string, locale: Locale, t: Translate): string {
  if (day === today) return t("bot.today");
  if (day === addDays(today, 1)) return t("bot.tomorrow");
  return formatDay(day, locale);
}

function balanceLine(balance: bigint, currency: string, locale: Locale, t: Translate): string {
  const amount = formatMoney(balance < 0n ? -balance : balance, currency, locale);
  if (balance < 0n) return t("bot.balanceDebt", { amount });
  if (balance > 0n) return t("bot.balanceCredit", { amount });
  return t("bot.balanceZero");
}

/** The next lesson that hasn't ended and isn't cancelled (`lessons` in time order). */
export function nextLesson(lessons: readonly LessonRow[], now: Date): LessonRow | null {
  return (
    lessons.find(
      (l) => l.status !== "cancelled" && new Date(l.ends_at).getTime() > now.getTime(),
    ) ?? null
  );
}

export type ChildGlance = {
  subject: SubjectRow;
  today: string;
  next: LessonRow | null;
  balance: bigint;
  currency: string;
};

/** The home screen: each child's next lesson and balance at a glance, then the question the buttons answer. */
export function homeText(
  children: readonly ChildGlance[],
  header: string | null,
  locale: Locale,
  t: Translate,
): string {
  const lines = header ? [bold(header), ""] : [];
  for (const child of children) {
    const { next, subject, today } = child;
    lines.push(
      bold(subject.student_name),
      esc(
        next
          ? t("bot.homeNext", {
              when: dayWord(next.local_date, today, locale, t),
              time: formatTime(next.starts_at, next.timezone),
              group: next.group_name,
            })
          : t("bot.homeNoLessons"),
      ),
      `💳 ${esc(balanceLine(child.balance, child.currency, locale, t))}`,
      "",
    );
  }
  lines.push(esc(t("bot.menu")));
  return joinLines(lines);
}

/** Lessons grouped by day; a cancelled lesson is struck through. */
export function scheduleText(
  subject: SubjectRow,
  lessons: readonly LessonRow[],
  from: string,
  to: string,
  today: string,
  locale: Locale,
  t: Translate,
): string {
  const lines = [
    bold(
      t("bot.scheduleTitle", {
        student: subject.student_name,
        from: formatDay(from, locale),
        to: formatDay(to, locale),
      }),
    ),
  ];
  if (lessons.length === 0) lines.push("", esc(t("bot.scheduleEmpty")));
  let day: string | null = null;
  for (const lesson of lessons) {
    if (lesson.local_date !== day) {
      day = lesson.local_date;
      const word = dayWord(day, today, locale, t);
      const date = formatDay(day, locale);
      lines.push("", bold(word === date ? date : `${word} · ${date}`));
    }
    const time = `${formatTime(lesson.starts_at, lesson.timezone)}–${formatTime(lesson.ends_at, lesson.timezone)}`;
    const parts = [time, lesson.group_name];
    if (lesson.room_name) parts.push(lesson.room_name);
    if (lesson.teacher_name) parts.push(lesson.teacher_name);
    const line = esc(parts.join(" · "));
    lines.push(
      lesson.status === "cancelled"
        ? `🚫 <s>${line}</s> · ${esc(t("bot.scheduleCancelled"))}`
        : line,
    );
  }
  return joinLines(lines);
}

const MARK: Record<MarkRow["status"], string> = {
  present: "✅",
  late: "🕒",
  absent: "❌",
  excused: "📝",
};

/** One month: the rate and counts first, then every mark. */
export function attendanceText(
  subject: SubjectRow,
  marks: readonly MarkRow[],
  month: string,
  locale: Locale,
  t: Translate,
): string {
  const lines = [
    bold(
      t("bot.attendanceTitle", {
        student: subject.student_name,
        month: formatMonth(month, locale),
      }),
    ),
    "",
  ];
  if (marks.length === 0) {
    lines.push(esc(t("bot.attendanceEmpty")));
    return joinLines(lines);
  }
  const counts = countMarks(marks.map((m) => m.status));
  const bp = attendanceRateBp(counts);
  const rate =
    bp === null
      ? "—"
      : new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 1 }).format(bp / 100);
  const tally = (Object.keys(MARK) as MarkRow["status"][])
    .filter((status) => counts[status] > 0)
    .map((status) => `${MARK[status]} ${counts[status]}`)
    .join(" · ");
  lines.push(bold(t("bot.attendanceRate", { rate })), tally, "");
  for (const mark of marks) {
    const status =
      mark.status === "late" && mark.late_minutes
        ? t("bot.attendanceLate", { minutes: mark.late_minutes })
        : t(`bot.attendanceStatus.${mark.status}`);
    lines.push(
      `${MARK[mark.status]} ${esc(`${formatDay(mark.local_date, locale)} · ${mark.group_name} · ${status}`)}`,
    );
  }
  return joinLines(lines);
}

export function paymentsText(
  subject: SubjectRow,
  summary: PaymentsSummary,
  locale: Locale,
  t: Translate,
): string {
  const money = (minor: string) => formatMoney(BigInt(minor), summary.currency, locale);
  const lines = [
    bold(t("bot.paymentsTitle", { student: subject.student_name })),
    "",
    bold(balanceLine(BigInt(summary.balance), summary.currency, locale, t)),
  ];
  if (summary.debts.length) {
    lines.push("", bold(t("bot.debtsTitle")));
    for (const debt of summary.debts) {
      const values = { amount: money(debt.outstanding), date: formatDay(debt.dueDate, locale) };
      lines.push(
        esc(
          debt.daysOverdue > 0
            ? t("bot.debtOverdue", { ...values, days: debt.daysOverdue })
            : t("bot.debtLine", values),
        ),
      );
    }
  }
  lines.push("", summary.payments.length ? bold(t("bot.paymentsList")) : esc(t("bot.noPayments")));
  for (const payment of summary.payments) {
    const day = todayIn(subject.timezone, new Date(payment.paidAt));
    lines.push(
      esc(
        t("bot.paymentLine", {
          date: formatDay(day, locale),
          amount: money(payment.amount),
          receiptNo: payment.receiptNo,
        }),
      ),
    );
  }
  return joinLines(lines);
}

/** Where to reach the center: each branch with whatever it has filled in. */
export function contactsText(
  center: string,
  branches: readonly BranchContact[],
  t: Translate,
): string {
  const lines = [bold(t("bot.contactsTitle", { center }))];
  const filled = branches.filter((b) => b.address || b.phone);
  if (filled.length === 0) lines.push("", esc(t("bot.contactsEmpty")));
  for (const branch of filled) {
    lines.push("", bold(branch.branch_name));
    if (branch.address) lines.push(`📍 ${esc(branch.address)}`);
    if (branch.phone) lines.push(`📞 ${esc(branch.phone)}`);
  }
  return joinLines(lines);
}

/** A staff member's day in each of their centers: totals first, then every lesson with its attendance. */
export function staffDayText(
  days: readonly StaffDay[],
  offset: number,
  now: Date,
  locale: Locale,
  t: Translate,
): string {
  const lines: string[] = [];
  for (const d of days) {
    const date = formatDay(d.day, locale);
    const word = offset === 0 ? t("bot.today") : offset === 1 ? t("bot.tomorrow") : null;
    if (lines.length) lines.push("");
    lines.push(
      bold(t("bot.staffTitle", { center: d.center, day: word ? `${word}, ${date}` : date })),
    );
    const real = d.lessons.filter((l) => l.status !== "cancelled");
    const done = (l: StaffDay["lessons"][number]) => l.marked > 0 && l.marked >= l.expected;
    if (real.length > 0) {
      lines.push(
        esc(t("bot.staffSummary", { lessons: real.length, marked: real.filter(done).length })),
      );
    }
    const money = (minor: string) => formatMoney(BigInt(minor), d.currency, locale);
    if (d.collected) {
      const { amount, count } = d.collected;
      lines.push(esc(t("bot.staffCollected", { amount: money(amount), count })));
    }
    if (d.debt) {
      const { amount, students } = d.debt;
      lines.push(esc(t("bot.staffDebt", { amount: money(amount), students })));
    }
    lines.push("");
    if (d.lessons.length === 0) lines.push(esc(t("bot.staffEmpty")));
    for (const l of d.lessons) {
      const time = `${formatTime(l.startsAt, l.timezone)}–${formatTime(l.endsAt, l.timezone)}`;
      const parts = [time, l.group];
      if (l.room) parts.push(l.room);
      if (l.teacher && d.role !== "teacher") parts.push(l.teacher);
      const line = esc(parts.join(" · "));
      if (l.status === "cancelled") {
        lines.push(`🚫 <s>${line}</s> · ${esc(t("bot.scheduleCancelled"))}`);
        continue;
      }
      const ended = new Date(l.endsAt).getTime() < now.getTime();
      const { expected, marked } = l;
      const [mark, note] = done(l)
        ? ["✅", t("bot.staffMarked", { marked, expected })]
        : marked > 0
          ? ["🟠", t("bot.staffMarked", { marked, expected })]
          : ended && expected > 0
            ? ["⚠️", t("bot.staffNotMarked")]
            : ["🕘", t("bot.staffStudents", { expected })];
      lines.push(`${mark} ${line} · ${esc(note)}`);
    }
  }
  return joinLines(lines);
}

/** Short names for the child tabs: first names, or full names when two children would look the same. */
export function tabNames(students: readonly SubjectRow[]): string[] {
  const first = students.map((s) => s.student_name.trim().split(/\s+/)[0] ?? s.student_name);
  return new Set(first).size === first.length ? first : students.map((s) => s.student_name);
}
