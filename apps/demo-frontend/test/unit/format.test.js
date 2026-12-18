import { describe, expect, test } from "bun:test";
import {
  formatDate,
  formatDateShort,
  formatDuration,
  formatNumber,
  formatPercentage,
  formatRelativeTime,
  formatTime,
  getInitials,
  greetingForHour,
  pluralize,
  shortId,
  truncate,
} from "../../src/lib/format";

describe("formatNumber", () => {
  test("formats integers with thousands separators", () => {
    expect(formatNumber(1234567)).toBe("1,234,567");
    expect(formatNumber(0)).toBe("0");
    expect(formatNumber("42")).toBe("42");
  });

  test("falls back to zero for missing or invalid values", () => {
    expect(formatNumber(undefined)).toBe("0");
    expect(formatNumber(null)).toBe("0");
    expect(formatNumber("not-a-number")).toBe("0");
    expect(formatNumber(Number.NaN)).toBe("0");
  });
});

describe("date and time helpers", () => {
  test("formatDate and formatDateShort handle empty and invalid input", () => {
    expect(formatDate(null)).toBe("—");
    expect(formatDate("nope")).toBe("—");
    expect(formatDateShort(undefined)).toBe("—");
    expect(formatDateShort(new Date("invalid"))).toBe("—");
  });

  test("formatDate includes date and time, formatDateShort only the date", () => {
    const date = new Date("2026-03-04T05:06:00Z");
    expect(formatDate(date)).toMatch(/2026/);
    expect(formatDate(date)).toMatch(/Mar/);
    expect(formatDateShort(date)).toMatch(/Mar/);
    expect(formatDateShort(date)).not.toMatch(/:/);
  });

  test("formatTime renders local HH:MM:SS.mmm", () => {
    const local = new Date(2026, 0, 2, 5, 6, 7, 8);
    expect(formatTime(local)).toBe("05:06:07.008");
    expect(formatTime("invalid")).toBe("--:--:--");
    expect(formatTime(new Date(2026, 0, 2, 23, 59, 59, 999))).toBe("23:59:59.999");
  });

  test("formatRelativeTime picks the right bucket", () => {
    const now = Date.UTC(2026, 5, 1, 12, 0, 0);
    const ago = (ms) => new Date(now - ms).toISOString();
    expect(formatRelativeTime(null, now)).toBe("—");
    expect(formatRelativeTime("bad", now)).toBe("—");
    expect(formatRelativeTime(ago(3_000), now)).toBe("just now");
    expect(formatRelativeTime(ago(35_000), now)).toBe("35s ago");
    expect(formatRelativeTime(ago(5 * 60_000), now)).toBe("5m ago");
    expect(formatRelativeTime(ago(2 * 3_600_000), now)).toBe("2h ago");
    expect(formatRelativeTime(ago(3 * 86_400_000), now)).toBe("3d ago");
    expect(formatRelativeTime(ago(45 * 86_400_000), now)).toBe(formatDateShort(now - 45 * 86_400_000));
  });

  test("formatRelativeTime clamps future timestamps to just now", () => {
    const now = Date.UTC(2026, 0, 1);
    expect(formatRelativeTime(new Date(now + 60_000).toISOString(), now)).toBe("just now");
  });
});

describe("formatDuration", () => {
  test("uses milliseconds below one second and seconds above", () => {
    expect(formatDuration(0.5)).toBe("0.50 ms");
    expect(formatDuration(5)).toBe("5.0 ms");
    expect(formatDuration(123)).toBe("123 ms");
    expect(formatDuration(1500)).toBe("1.50 s");
    expect(formatDuration(undefined)).toBe("0.00 ms");
    expect(formatDuration("bad")).toBe("0 ms");
  });
});

describe("formatPercentage", () => {
  test("formats ratios with one or two decimals", () => {
    expect(formatPercentage(0.1234)).toBe("12.3%");
    expect(formatPercentage(0.005)).toBe("0.50%");
    expect(formatPercentage(1)).toBe("100.0%");
    expect(formatPercentage(null)).toBe("0.0%");
    expect(formatPercentage("bad")).toBe("0%");
  });
});

describe("string helpers", () => {
  test("truncate and shortId shorten long strings with an ellipsis", () => {
    expect(truncate("hello", 10)).toBe("hello");
    expect(truncate("hello world", 8)).toBe("hello w…");
    expect(truncate("hello world", 8)).toHaveLength(8);
    expect(shortId("abcdefghijklmnop", 10)).toBe("abcdefghij…");
    expect(shortId("short", 10)).toBe("short");
  });

  test("getInitials derives up to two uppercase letters", () => {
    expect(getInitials("Ada Lovelace")).toBe("AL");
    expect(getInitials("", "grace.hopper@example.com")).toBe("GH");
    expect(getInitials("admin")).toBe("AD");
    expect(getInitials("")).toBe("?");
    expect(getInitials("   ")).toBe("?");
  });

  test("greetingForHour changes at day boundaries", () => {
    expect(greetingForHour(0)).toBe("Working late");
    expect(greetingForHour(4)).toBe("Working late");
    expect(greetingForHour(5)).toBe("Good morning");
    expect(greetingForHour(11)).toBe("Good morning");
    expect(greetingForHour(12)).toBe("Good afternoon");
    expect(greetingForHour(17)).toBe("Good afternoon");
    expect(greetingForHour(18)).toBe("Good evening");
    expect(greetingForHour(23)).toBe("Good evening");
  });

  test("pluralize formats the count and picks singular or plural", () => {
    expect(pluralize(1, "project")).toBe("1 project");
    expect(pluralize(2, "project")).toBe("2 projects");
    expect(pluralize(1, "entry", "entries")).toBe("1 entry");
    expect(pluralize(1200, "request")).toBe("1,200 requests");
  });
});
