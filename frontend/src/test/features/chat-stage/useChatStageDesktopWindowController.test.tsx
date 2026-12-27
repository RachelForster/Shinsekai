import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ChatStageState } from "../../../features/chat-stage/chatState";
import { useChatStageDesktopWindowController } from "../../../features/chat-stage/controllers/useChatStageDesktopWindowController";
import { stubViewport } from "../chat-workspace/viewport";

/** Ends a chat in the browser and returns the address the stage went to. */
async function addressAfterClosing(state: Partial<ChatStageState>) {
  const navigate = vi.fn();
  const { result } = renderHook(() =>
    useChatStageDesktopWindowController({
      activeReplay: null,
      alwaysOnTop: false,
      cgVisible: false,
      desktopApp: false,
      miniAvatarActive: false,
      modalOpen: false,
      navigate,
      onBeforeEnterMiniAvatar: vi.fn(),
      remoteMobileAccess: false,
      setRuntimeConfig: vi.fn(),
      standaloneDesktopWindow: false,
      state: state as ChatStageState,
      transparentBackground: false,
    }),
  );
  await result.current.closeSurface();
  expect(navigate).toHaveBeenCalledTimes(1);
  return navigate.mock.calls[0][0];
}

const story = { storyId: "story-1" } as ChatStageState["story"];

describe("where closing a chat leads", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("a story chat goes to the scripts on a wide screen, and to the list of chats on a phone", async () => {
    stubViewport(false);
    expect(await addressAfterClosing({ story })).toBe("/settings/templates?mode=story&view=library");
    stubViewport(true);
    expect(await addressAfterClosing({ story })).toBe("/settings/launch");
  });

  it("an ordinary chat goes to the list of chats on both", async () => {
    for (const phone of [false, true]) {
      stubViewport(phone);
      expect(await addressAfterClosing({})).toBe("/settings/launch");
    }
  });
});
