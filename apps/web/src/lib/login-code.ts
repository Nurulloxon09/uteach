import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

/**
 * Telegram login codes (30 M7i plan): 6 random digits, stored only as an HMAC under `LOGIN_CODE_SECRET` and bound
 * to their row id, so a leaked table can't be turned back into codes.
 */
export const LOGIN_CODE_PATTERN = /^\d{6}$/;

export function newLoginCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export function hashLoginCode(secret: string, id: string, code: string): string {
  return createHmac("sha256", secret).update(`${id}:${code}`).digest("hex");
}

/** Constant-time comparison of a typed code with the stored hash. */
export function loginCodeMatches(secret: string, id: string, code: string, hash: string): boolean {
  const a = Buffer.from(hashLoginCode(secret, id, code), "hex");
  const b = Buffer.from(hash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** What people type ("12 34 56", "123-456") → the 6 digits, or null. */
export function normalizeLoginCode(value: string): string | null {
  const digits = value.replace(/[\s-]/g, "");
  return LOGIN_CODE_PATTERN.test(digits) ? digits : null;
}
