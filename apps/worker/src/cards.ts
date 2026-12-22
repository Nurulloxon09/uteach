import { attendanceRateBp, countMarks, formatScore } from "@uteach/core";
import { intlLocale, type Locale } from "@uteach/i18n";
import { Resvg } from "@resvg/resvg-js";
import { cardFonts } from "@uteach/receipts";
import { BRAND, iconSvg, wordmark } from "./brand";
import type { MarkRow, SubjectRow } from "./db";
import { formatDay, formatMonth, type Translate } from "./i18n";
import type { ScoreCard } from "./scores";

/** The bot's purple pictures (17, M7l): SVG drawn as PNG in the worker, no browser. */
const FONT = {
  loadSystemFonts: false,
  fontFiles: cardFonts(),
  defaultFontFamily: "Manrope",
};

/** Manrope has no Uzbek ʻ and ʼ, so pictures use the look-alikes ‘ and ’, as receipts do. */
const clean = (text: string) =>
  text
    .replace(/ʻ/g, "‘")
    .replace(/ʼ/g, "’")
    // Control characters are not allowed in XML at all, escaped or not.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\ufffe\uffff]/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

type TextStyle = {
  size: number;
  weight?: number;
  color?: string;
  anchor?: "start" | "middle" | "end";
};

function rawText(x: number, y: number, value: string, style: TextStyle): string {
  const { size, weight = 700, color = BRAND.navy, anchor = "start" } = style;
  return `<text x="${x}" y="${y}" font-family="Manrope" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}">${clean(value)}</text>`;
}

function widthOf(value: string, style: TextStyle): number {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${rawText(0, 0, value, { ...style, anchor: "start" })}</svg>`;
  return new Resvg(svg, { font: FONT }).getBBox()?.width ?? 0;
}

/** Text that never leaves its box: smaller first (down to 70 %), then cut with "…". */
function text(x: number, y: number, value: string, style: TextStyle, max: number): string {
  const width = widthOf(value, style);
  if (width <= max) return rawText(x, y, value, style);
  const size = Math.max(style.size * 0.7, (style.size * max) / width);
  const smaller = { ...style, size };
  let chars = [...value];
  let shown = value;
  while (chars.length > 1 && widthOf(shown, smaller) > max) {
    chars = chars.slice(0, -1);
    shown = `${chars.join("").trimEnd()}…`;
  }
  return rawText(x, y, shown, smaller);
}

function png(svg: string, width: number): Buffer {
  return Buffer.from(
    new Resvg(svg, { font: FONT, fitTo: { mode: "width", value: width } }).render().asPng(),
  );
}

const capital = (value: string, locale: Locale) =>
  value.charAt(0).toLocaleUpperCase(intlLocale(locale)) + value.slice(1);

export type Report = {
  subject: SubjectRow;
  /** Any day of the month ("YYYY-MM-DD"). */
  month: string;
  marks: readonly MarkRow[];
  scores: readonly ScoreCard[];
};

const STATUS_COLOR: Record<MarkRow["status"], string> = {
  present: BRAND.purple,
  late: BRAND.orange,
  absent: BRAND.red,
  excused: "#94A3B8",
};

const panel = (y: number, height: number) =>
  `<rect x="60" y="${y}" width="960" height="${height}" rx="36" fill="#FFFFFF"/>`;

function attendancePanel(y: number, report: Report, locale: Locale, t: Translate): string {
  const counts = countMarks(report.marks.map((m) => m.status));
  const bp = attendanceRateBp(counts);
  const radius = 112;
  const around = 2 * Math.PI * radius;
  const cx = 240;
  const cy = y + 232;
  const share = (bp ?? 0) / 10_000;
  const rate =
    bp === null
      ? "—"
      : `${new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 0 }).format(bp / 100)}%`;
  const parts = [
    panel(y, 390),
    text(108, y + 70, capital(t("bot.reportAttendance"), locale), { size: 34, weight: 800 }, 860),
    `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="${BRAND.purpleSoft}" stroke-width="30"/>`,
    share > 0
      ? `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="${BRAND.purple}" stroke-width="30" stroke-linecap="${share < 1 ? "round" : "butt"}" stroke-dasharray="${share * around} ${around}" transform="rotate(-90 ${cx} ${cy})"/>`
      : "",
    text(cx, cy + 20, rate, { size: 58, weight: 800, anchor: "middle" }, 180),
  ];
  if (report.marks.length === 0) {
    parts.push(
      text(
        440,
        cy + 12,
        t("bot.attendanceEmpty"),
        { size: 32, weight: 400, color: BRAND.muted },
        530,
      ),
    );
    return parts.join("");
  }
  (Object.keys(STATUS_COLOR) as MarkRow["status"][]).forEach((status, i) => {
    const line = y + 148 + i * 62;
    parts.push(
      `<rect x="440" y="${line - 22}" width="24" height="24" rx="6" fill="${STATUS_COLOR[status]}"/>`,
      text(
        484,
        line,
        capital(t(`bot.attendanceStatus.${status}`), locale),
        { size: 32, weight: 400 },
        380,
      ),
      rawText(970, line, String(counts[status]), { size: 34, weight: 800, anchor: "end" }),
    );
  });
  return parts.join("");
}

/** The newest exam with a total: the number, its day, the target, and a line through the last results. */
function scorePanel(y: number, card: ScoreCard, locale: Locale, t: Translate): string {
  const latest = card.latest!;
  const total = latest.total!;
  const target = card.target?.total ?? null;
  const parts = [
    panel(y, 390),
    text(108, y + 70, card.name, { size: 34, weight: 800 }, 540),
    text(
      970,
      y + 70,
      formatDay(latest.takenOn, locale),
      { size: 28, weight: 400, color: BRAND.muted, anchor: "end" },
      290,
    ),
    text(
      108,
      y + 220,
      formatScore(total, card.totalRule),
      { size: 116, weight: 800, color: BRAND.purple },
      290,
    ),
  ];
  if (target !== null) {
    parts.push(
      text(
        108,
        y + 290,
        t("bot.scoresTarget", { target: formatScore(target, card.totalRule) }),
        { size: 32, weight: 700, color: BRAND.muted },
        290,
      ),
    );
  }
  const points = card.recent;
  if (points.length > 1) {
    const box = { x: 460, y: y + 150, w: 480, h: 150 };
    const values = points.map((p) => p.total).concat(target ?? []);
    const low = Math.min(...values);
    const span = Math.max(...values) - low || 1;
    const at = (value: number) => box.y + box.h - ((value - low) / span) * box.h;
    const spots = points.map((p, i) => ({
      x: box.x + (i / (points.length - 1)) * box.w,
      y: at(p.total),
      label: formatScore(p.total, card.totalRule),
    }));
    if (target !== null) {
      parts.push(
        `<line x1="${box.x}" x2="${box.x + box.w}" y1="${at(target)}" y2="${at(target)}" stroke="${BRAND.orange}" stroke-width="4" stroke-dasharray="4 14" stroke-linecap="round"/>`,
      );
    }
    parts.push(
      `<polyline points="${spots.map((s) => `${s.x},${s.y}`).join(" ")}" fill="none" stroke="${BRAND.purple}" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/>`,
      ...spots.map(
        (s) =>
          `<circle cx="${s.x}" cy="${s.y}" r="11" fill="#FFFFFF" stroke="${BRAND.purple}" stroke-width="7"/>` +
          rawText(s.x, s.y + 48, s.label, { size: 26, weight: 700, anchor: "middle" }),
      ),
    );
  }
  return parts.join("");
}

/**
 * A child's month as one picture: attendance and the newest exam. It has no money on it, because parents forward it to
 * family.
 */
export function reportCard(report: Report, locale: Locale, t: Translate): Buffer {
  const exam = report.scores.find((c) => c.latest && c.latest.total !== null);
  const height = exam ? 1330 : 900;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="${height}" viewBox="0 0 1080 ${height}">
<rect width="1080" height="${height}" fill="${BRAND.background}"/>
<rect width="1080" height="470" fill="${BRAND.purple}"/>
${wordmark(68, 62, 190, "#FFFFFF")}
${text(1012, 108, capital(formatMonth(report.month, locale), locale), { size: 34, color: "#FFFFFF", anchor: "end" }, 560)}
${text(68, 262, report.subject.student_name, { size: 70, weight: 800, color: "#FFFFFF" }, 944)}
${text(68, 324, report.subject.center_name, { size: 34, weight: 400, color: BRAND.purpleSoft }, 944)}
${attendancePanel(380, report, locale, t)}
${exam ? scorePanel(800, exam, locale, t) : ""}
${text(540, height - 52, t("bot.reportFooter"), { size: 26, weight: 400, color: BRAND.muted, anchor: "middle" }, 944)}
</svg>`;
  return png(svg, 1080);
}

/** The banner over the first message, and BotFather's description picture (640 × 360). */
export function welcomeBanner(t: Translate, width = 1280): Buffer {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
<rect width="1280" height="720" fill="${BRAND.purple}"/>
${wordmark(355, 210, 570, "#FFFFFF")}
${text(640, 500, t("bot.tagline"), { size: 44, weight: 700, color: "#FFFFFF", anchor: "middle" }, 1100)}
</svg>`;
  return png(svg, width);
}

/** The bot's profile picture. */
export const profilePicture = (size = 1024): Buffer => png(iconSvg(), size);
