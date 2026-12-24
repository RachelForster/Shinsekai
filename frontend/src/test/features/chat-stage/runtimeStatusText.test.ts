import { describe, expect, it } from "vitest";

import { runtimeStatusText } from "../../../features/chat-stage/chatStageUtils";
import { enMessages } from "../../../shared/i18n/messages/en";
import { jaMessages } from "../../../shared/i18n/messages/ja";
import { zhCNMessages } from "../../../shared/i18n/messages/zh_CN";

const STATUSES = [
  "idle",
  "listening",
  "generating",
  "streaming",
  "speaking",
  "paused",
  "replaying",
  "error",
  "initializing",
];

describe("runtimeStatusText", () => {
  it("gives every runtime status its own text, except that a character between two lines is still thinking", () => {
    for (const messages of [zhCNMessages, enMessages, jaMessages] as Array<Record<string, string>>) {
      const t = (key: string) => messages[key] ?? key;
      for (const wording of ["plain", "character"] as const) {
        const texts = STATUSES.map((status) => runtimeStatusText(t, status, wording));
        expect(texts.every((text) => text.length > 0 && !text.startsWith("chat."))).toBe(true);
        const streaming = runtimeStatusText(t, "streaming", wording);
        const generating = runtimeStatusText(t, "generating", wording);
        expect(streaming === generating).toBe(wording === "character");
        expect(new Set(texts).size).toBe(wording === "character" ? STATUSES.length - 1 : STATUSES.length);
      }
    }
  });

  it("shows an unknown status as it came", () => {
    expect(runtimeStatusText((key) => key, "plugin-busy")).toBe("plugin-busy");
  });
});
