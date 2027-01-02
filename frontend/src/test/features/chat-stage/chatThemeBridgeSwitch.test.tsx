import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const repoMocks = vi.hoisted(() => ({
  getActiveChatThemeId: vi.fn(),
  getChatTheme: vi.fn(),
  getChatThemeManifest: vi.fn(),
  listChatThemes: vi.fn(),
}));

const modeListeners = vi.hoisted(() => new Set<() => void>());

vi.mock("../../../entities/chat/repository", () => ({
  deleteChatTheme: vi.fn(),
  deleteChatThemeAsset: vi.fn(),
  exportChatTheme: vi.fn(),
  getActiveChatThemeId: () => repoMocks.getActiveChatThemeId(),
  getChatTheme: () => repoMocks.getChatTheme(),
  getChatThemeManifest: (id: string) => repoMocks.getChatThemeManifest(id),
  listChatThemeAssets: vi.fn(),
  listChatThemes: () => repoMocks.listChatThemes(),
  saveChatTheme: vi.fn(),
  setActiveChatTheme: vi.fn(),
  uploadChatTheme: vi.fn(),
  uploadChatThemeAsset: vi.fn(),
}));

vi.mock("../../../shared/platform/platform", () => ({
  getPlatform: () => ({ files: { fileUrl: (rel: string) => `/files/${rel}` } }),
  onPlatformModeChange: (listener: () => void) => {
    modeListeners.add(listener);
    return () => modeListeners.delete(listener);
  },
  resolveEffectiveRemoteBridge: () => null,
}));

import { ChatThemeProvider, useChatTheme } from "../../../features/chat-stage/theme/ChatThemeProvider";
import type { ChatThemeSummary } from "../../../shared/theme/chatTheme";

function ThemeIds() {
  const { themes } = useChatTheme();
  return <output data-testid="themes">{themes.map((theme) => theme.id).join(",")}</output>;
}

const summary = (id: string) => ({ id, name: id }) as unknown as ChatThemeSummary;

describe("ChatThemeProvider bridge switches", () => {
  it("drops a theme list that arrives from the previous bridge after a switch", async () => {
    let resolveOldList: (list: ChatThemeSummary[]) => void = () => undefined;
    repoMocks.getActiveChatThemeId.mockResolvedValue("");
    repoMocks.getChatTheme.mockResolvedValue(null);
    repoMocks.getChatThemeManifest.mockRejectedValue(new Error("offline"));
    repoMocks.listChatThemes
      .mockReturnValueOnce(new Promise((resolve) => (resolveOldList = resolve)))
      .mockResolvedValue([summary("current-pc-theme")]);

    render(
      <ChatThemeProvider>
        <ThemeIds />
      </ChatThemeProvider>,
    );

    act(() => {
      for (const listener of modeListeners) listener();
    });
    await waitFor(() => expect(screen.getByTestId("themes").textContent).toBe("current-pc-theme"));

    await act(async () => {
      resolveOldList([summary("old-pc-theme")]);
    });
    expect(screen.getByTestId("themes").textContent).toBe("current-pc-theme");
  });
});
