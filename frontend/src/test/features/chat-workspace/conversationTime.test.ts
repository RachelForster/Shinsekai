import { describe, expect, it } from "vitest";

import { conversationTimestampMs, formatConversationTime } from "../../../features/chat-workspace/conversationTime";

describe("conversation time", () => {
  it("reads a value in seconds as seconds, and leaves milliseconds alone", () => {
    const ms = Date.UTC(2026, 11, 24, 15, 23, 38);
    expect(conversationTimestampMs(ms)).toBe(ms);
    expect(conversationTimestampMs(Math.floor(ms / 1000))).toBe(Math.floor(ms / 1000) * 1000);
  });

  it("treats a missing or broken value as no time at all", () => {
    expect(conversationTimestampMs(0)).toBe(0);
    expect(conversationTimestampMs(-5)).toBe(0);
    expect(conversationTimestampMs(Number.NaN)).toBe(0);
    expect(formatConversationTime(0, "en")).toBe("");
  });

  it("shows the clock time today, a word for yesterday, and a date before that", () => {
    const now = new Date(2026, 11, 25, 9, 30);
    const today = new Date(2026, 11, 25, 0, 23).getTime();
    const yesterday = new Date(2026, 11, 24, 23, 27).getTime();
    const lastYear = new Date(2025, 10, 20, 12, 0).getTime();

    expect(formatConversationTime(today, "en", now)).toMatch(/0?0:23|12:23/);
    expect(formatConversationTime(Math.floor(today / 1000), "en", now)).toBe(formatConversationTime(today, "en", now));
    expect(formatConversationTime(yesterday, "en", now)).toBe("yesterday");
    expect(formatConversationTime(lastYear, "en", now)).toContain("2025");
    expect(formatConversationTime(new Date(2026, 11, 20).getTime(), "en", now)).not.toContain("2026");
  });
});
