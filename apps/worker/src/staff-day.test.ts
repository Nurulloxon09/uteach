import { describe, expect, it } from "vitest";
import type { StaffDay } from "./db";
import { translator } from "./i18n";
import { cardUntil, type ScoreCard } from "./scores";
import { staffDayText } from "./screens";

const now = new Date("2026-12-22T10:00:00Z"); // 15:00 in Tashkent
const lesson = (extra: Partial<StaffDay["lessons"][number]>): StaffDay["lessons"][number] => ({
  group: "IELTS-2",
  room: "Room 1",
  teacher: "Dilnoza",
  startsAt: "2026-12-22T04:00:00Z",
  endsAt: "2026-12-22T05:30:00Z",
  timezone: "Asia/Tashkent",
  status: "scheduled",
  expected: 12,
  marked: 0,
  ...extra,
});
const day = (lessons: StaffDay["lessons"], role: StaffDay["role"] = "owner"): StaffDay => ({
  center: "Center A",
  currency: "UZS",
  day: "2026-12-22",
  role,
  lessons,
  collected: null,
  debt: null,
});
const text = (d: StaffDay) => staffDayText([d], 0, now, "en", translator("en"));

describe("a staff member's day", () => {
  it("shows what still needs marking", () => {
    const out = text(
      day([
        lesson({ marked: 12 }),
        lesson({ marked: 5 }),
        lesson({}),
        lesson({ endsAt: "2026-12-22T14:00:00Z" }),
        lesson({ status: "cancelled" }),
      ]),
    );
    expect(out).toContain("Lessons: 4 · marked: 1");
    expect(out).toContain("✅ 09:00–10:30 · IELTS-2 · Room 1 · Dilnoza · 12/12 marked");
    expect(out).toContain("🟠 09:00–10:30 · IELTS-2 · Room 1 · Dilnoza · 5/12 marked");
    expect(out).toContain("⚠️ 09:00–10:30 · IELTS-2 · Room 1 · Dilnoza · attendance not marked");
    expect(out).toContain("🕘 09:00–19:00");
    expect(out).toContain("🚫 <s>09:00–10:30");
  });

  it("leaves a teacher's own name out", () => {
    expect(text(day([lesson({})], "teacher"))).not.toContain("Dilnoza");
  });
});

describe("a past month's exam card", () => {
  const card: ScoreCard = {
    code: "ielts",
    name: "IELTS",
    totalRule: "ielts_band",
    sections: [],
    latest: { kind: "mock", takenOn: "2026-12-10", scores: {}, total: 6.5 },
    target: null,
    recent: [
      { takenOn: "2026-10-10", kind: "mock", total: 5.5 },
      { takenOn: "2026-12-10", kind: "mock", total: 6.5 },
    ],
  };
  it("shows only what was known then", () => {
    expect(cardUntil(card, "2026-12-31")).toBe(card);
    expect(cardUntil(card, "2026-11-30").latest?.total).toBe(5.5);
    expect(cardUntil(card, "2026-11-30").recent).toHaveLength(1);
    expect(cardUntil(card, "2026-09-30").latest).toBeNull();
  });
});
