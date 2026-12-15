import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useSystemSettingsController } from "../../../features/system-settings/controllers/useSystemSettingsController";
import { AppStateProvider } from "../../../shared/app-state/AppState";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { sampleConfig } from "../../../shared/platform/sampleData";
import type { AppConfig, SystemConfig, SystemRemoteAccessConfig } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

const mockGetAppConfig = vi.fn<() => Promise<AppConfig>>();
const mockSaveSystemConfig = vi.fn<(config: SystemConfig) => Promise<SystemConfig>>();
const mockDetectNetworkProxy = vi.fn();
const mockListChatThemes = vi.fn();
const mockSetActiveChatTheme = vi.fn();

vi.mock("../../../entities/config/repository", () => ({
  configQueryKey: ["config"],
  detectNetworkProxy: () => mockDetectNetworkProxy(),
  getAppConfig: () => mockGetAppConfig(),
  saveSystemConfig: (config: SystemConfig) => mockSaveSystemConfig(config),
}));

vi.mock("../../../entities/chat/repository", () => ({
  chatThemeQueryKey: ["chat", "themes"],
  listChatThemes: () => mockListChatThemes(),
  setActiveChatTheme: (id: string) => mockSetActiveChatTheme(id),
}));

function buildConfig(overrides: Partial<SystemConfig> = {}): AppConfig {
  const cloned = structuredClone(sampleConfig);
  return {
    ...cloned,
    system_config: {
      ...cloned.system_config,
      chat_ui_runtime_mode: "react",
      ...overrides,
    },
  };
}

function renderController() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AppStateProvider>
          <I18nProvider language="zh_CN">
            <MemoryRouter>{children}</MemoryRouter>
          </I18nProvider>
        </AppStateProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
  const rendered = renderHook(() => useSystemSettingsController(), { wrapper });
  return { queryClient, ...rendered };
}

describe("useSystemSettingsController", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListChatThemes.mockResolvedValue([
      {
        id: "windborne-adventure",
        name: { en: "Windborne Adventure", zh_CN: "风旅冒险" },
        source: "builtin",
      },
    ]);
    mockSetActiveChatTheme.mockResolvedValue(undefined);
    mockSaveSystemConfig.mockImplementation(async (config) => config);
  });

  it("merges P2P remote_access cache updates without discarding unsaved system edits", async () => {
    const initialRemote: SystemRemoteAccessConfig = {
      enabled: false,
      device_name: "Initial PC",
      bootstrap_url: "",
      custom_relay_enabled: false,
      custom_relay_url: "",
      custom_relay_quic_port: 7842,
    };
    const updatedRemote: SystemRemoteAccessConfig = {
      ...initialRemote,
      enabled: true,
      device_name: "Studio PC",
      custom_relay_enabled: true,
      custom_relay_url: "https://relay.example.com",
    };

    mockGetAppConfig.mockResolvedValueOnce(buildConfig({ remote_access: initialRemote }));
    mockGetAppConfig.mockResolvedValue(buildConfig({ remote_access: updatedRemote }));

    const { queryClient, result } = renderController();
    await waitFor(() => expect(result.current.ctx).not.toBeNull());

    act(() => {
      result.current.ctx?.setDraft((current) =>
        current
          ? {
              ...current,
              network_proxy_enabled: true,
              http_proxy_url: "http://127.0.0.1:8888",
              theme_color: "#225588",
            }
          : current,
      );
    });

    await act(async () => {
      queryClient.setQueryData<AppConfig>(["config"], buildConfig({ remote_access: updatedRemote }));
      await queryClient.invalidateQueries({ queryKey: ["config"] });
    });

    await waitFor(() => expect(result.current.ctx?.draft.remote_access).toEqual(updatedRemote));
    expect(result.current.ctx?.draft.network_proxy_enabled).toBe(true);
    expect(result.current.ctx?.draft.http_proxy_url).toBe("http://127.0.0.1:8888");
    expect(result.current.ctx?.draft.theme_color).toBe("#225588");

    act(() => {
      result.current.handleSave();
    });

    await waitFor(() =>
      expect(mockSaveSystemConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          network_proxy_enabled: true,
          http_proxy_url: "http://127.0.0.1:8888",
          theme_color: "#225588",
          remote_access: updatedRemote,
        }),
      ),
    );
  });

  it("resets clean drafts when non-remote server config updates after a save", async () => {
    const firstConfig = buildConfig({ live_room_id: "1001" });
    const nextServerConfig = buildConfig({ live_room_id: "2002" });
    mockGetAppConfig.mockResolvedValueOnce(firstConfig);
    mockGetAppConfig.mockResolvedValue(nextServerConfig);

    const { queryClient, result } = renderController();
    await waitFor(() => expect(result.current.ctx?.draft.live_room_id).toBe("1001"));

    act(() => {
      result.current.handleSave();
    });

    await waitFor(() => expect(mockSaveSystemConfig).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.ctx?.draft.live_room_id).toBe("2002"));

    // Clean external server updates still apply when the user has not edited other fields.
    const thirdConfig = buildConfig({ live_room_id: "3003" });
    mockGetAppConfig.mockResolvedValue(thirdConfig);
    await act(async () => {
      queryClient.setQueryData<AppConfig>(["config"], thirdConfig);
      await queryClient.invalidateQueries({ queryKey: ["config"] });
    });
    await waitFor(() => expect(result.current.ctx?.draft.live_room_id).toBe("3003"));
  });

  it("reverts unsaved theme_color preview on unmount", async () => {
    mockGetAppConfig.mockResolvedValue(buildConfig({ theme_color: "#225588" }));
    try {
      const { result, unmount } = renderController();
      await waitFor(() => expect(result.current.ctx?.draft.theme_color).toBe("#225588"));
      expect(document.documentElement.style.getPropertyValue("--theme-accent")).toBe("#225588");

      act(() => {
        result.current.ctx?.setDraft((current) => (current ? { ...current, theme_color: "#00cc44" } : current));
      });
      await waitFor(() => expect(document.documentElement.style.getPropertyValue("--theme-accent")).toBe("#00cc44"));

      unmount();
      expect(document.documentElement.style.getPropertyValue("--theme-accent")).toBe("#225588");
    } finally {
      document.documentElement.style.removeProperty("--theme-accent");
    }
  });
});
