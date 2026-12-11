import { describe, expect, it } from "vitest";
import { hashLoginCode, loginCodeMatches, newLoginCode, normalizeLoginCode } from "./login-code";

const secret = "x".repeat(32);
const id = "8f0c2a64-5f1e-4c41-9d3e-1f8b2a6c7d90";

describe("login codes", () => {
  it("are 6 digits, leading zeros kept", () => {
    for (let i = 0; i < 200; i++) expect(newLoginCode()).toMatch(/^\d{6}$/);
  });

  it("hash to 64 hex characters, bound to the key and the row id", () => {
    const hash = hashLoginCode(secret, id, "012345");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashLoginCode("y".repeat(32), id, "012345")).not.toBe(hash);
    expect(hashLoginCode(secret, "another-id", "012345")).not.toBe(hash);
  });

  it("match only the same code", () => {
    const hash = hashLoginCode(secret, id, "012345");
    expect(loginCodeMatches(secret, id, "012345", hash)).toBe(true);
    expect(loginCodeMatches(secret, id, "012346", hash)).toBe(false);
    expect(loginCodeMatches(secret, id, "012345", "00")).toBe(false);
  });

  it("accept spaces and dashes when typed", () => {
    expect(normalizeLoginCode(" 12 34 56 ")).toBe("123456");
    expect(normalizeLoginCode("123-456")).toBe("123456");
    expect(normalizeLoginCode("12345")).toBeNull();
    expect(normalizeLoginCode("12345a")).toBeNull();
  });
});
