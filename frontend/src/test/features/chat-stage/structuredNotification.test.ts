import { describe, expect, it } from "vitest";

import { buildChatStageViewModel, emptyChatState } from "../../../features/chat-stage/chatState";
import { applyStageEvent } from "../../../features/chat-stage/state/events";
import { hydrateFromSnapshot } from "../../../features/chat-stage/state/snapshot";
import { translateMessage, type TranslateFn } from "../../../shared/i18n";

const makeTranslator =
  (language: "en" | "ja" | "zh_CN"): TranslateFn =>
  (key, values) =>
    translateMessage(language, key, values);

describe("structured stage notification", () => {
  it("translates notification.change messageKey and clears it on empty notification", () => {
    const tEn = makeTranslator("en");
    const tZh = makeTranslator("zh_CN");
    const tJa = makeTranslator("ja");

    const shown = applyStageEvent(
      emptyChatState,
      {
        messageKey: "chat.stage.ttsFailed",
        messageParams: { name: "Alice" },
        seq: 1,
        text: "",
        ts: 1,
        type: "notification.change",
        v: 1,
      },
      10,
    );

    expect(shown.layers.notification).toBe(true);
    expect(buildChatStageViewModel(shown, tEn).notificationText).toBe(
      "Couldn't synthesize Alice's voice for this line",
    );
    expect(buildChatStageViewModel(shown, tZh).notificationText).toBe("「Alice」这句语音合成失败了");
    expect(buildChatStageViewModel(shown, tJa).notificationText).toBe("「Alice」のこのセリフの音声合成に失敗しました");

    const hydrated = hydrateFromSnapshot(
      emptyChatState,
      {
        dialogText: "",
        eventSeq: 1,
        inputDraft: "",
        notificationMessageKey: "chat.stage.ttsFailed",
        notificationMessageParams: { name: "Alice" },
        notificationText: "",
        options: [],
        sprites: [],
        status: "speaking",
      },
      20,
    );
    expect(buildChatStageViewModel(hydrated, tEn).notificationText).toBe(
      "Couldn't synthesize Alice's voice for this line",
    );

    const cleared = applyStageEvent(
      shown,
      {
        seq: 2,
        text: "",
        ts: 2,
        type: "notification.change",
        v: 1,
      },
      30,
    );
    expect(cleared.layers.notification).toBe(false);
    expect(cleared.notificationMessageKey).toBeUndefined();
    expect(buildChatStageViewModel(cleared, tEn).notificationText).toBeUndefined();
  });
});
