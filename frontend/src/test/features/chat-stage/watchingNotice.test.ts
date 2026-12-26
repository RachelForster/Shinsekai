import { describe, expect, it } from "vitest";

import { buildChatStageViewModel, emptyChatState } from "../../../features/chat-stage/chatState";
import type { PerceptionRuntimeState } from "../../../shared/platform/types";

const perception = (serviceUnreachable?: boolean) =>
  ({ lastError: "", screenShareActive: true, serviceUnreachable }) as PerceptionRuntimeState;

describe("watching notice", () => {
  it("stays in the view model while nobody can watch, apart from ordinary notifications", () => {
    const t = (key: string) => key;
    const blind = { ...emptyChatState, notificationText: "Saved", perception: perception(true) };
    expect(buildChatStageViewModel(blind, t)).toMatchObject({
      notificationText: "Saved",
      watchingNotice: "chat.perception.notWatching",
    });
    expect(buildChatStageViewModel({ ...blind, perception: perception(false) }, t).watchingNotice).toBeUndefined();
    expect(buildChatStageViewModel({ ...blind, perception: null }, t).watchingNotice).toBeUndefined();
  });
});
