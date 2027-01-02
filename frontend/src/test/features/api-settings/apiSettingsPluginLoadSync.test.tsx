import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppRuntimeProviders } from "../../../app/providers/AppProviders";
import type { ApiSettingsPageContext } from "../../../features/api-settings/apiSettingsContext";
import { useApiSettingsPageController } from "../../../features/api-settings/controllers/useApiSettingsPageController";
import { AppStateProvider } from "../../../shared/app-state/AppState";
import { I18nProvider } from "../../../shared/i18n";
import { sampleConfig } from "../../../shared/platform/sampleData";

const mocks = vi.hoisted(() => ({
  applyThemeColor: vi.fn(),
  getAppConfig: vi.fn(),
  getPluginLoadStatus: vi.fn(),
  saveApiConfig: vi.fn(),
  saveSystemConfig: vi.fn(),
}));

vi.mock("../../../entities/config/repository", () => ({
  configQueryKey: ["config"],
  getAppConfig: () => mocks.getAppConfig(),
  saveApiConfig: (...args: unknown[]) => mocks.saveApiConfig(...args),
  saveSystemConfig: (...args: unknown[]) => mocks.saveSystemConfig(...args),
}));

vi.mock("../../../entities/files/repository", () => ({
  browseFiles: vi.fn(),
}));

vi.mock("../../../entities/character/repository", () => ({
  charactersQueryKey: ["characters"],
  getCharactersRevision: async () => "unchanged",
}));

vi.mock("../../../entities/chat/repository", () => ({
  chatQueryKey: ["chat"],
  installMissingRuntimeDependency: vi.fn(),
  resumeLastChat: vi.fn(),
}));

vi.mock("../../../entities/plugin/repository", () => ({
  getPluginLoadStatus: () => mocks.getPluginLoadStatus(),
  pluginLoadStatusQueryKey: ["plugins", "status"],
  pluginsQueryKey: ["plugins"],
}));

vi.mock("../../../features/chat-stage/theme/ChatThemeProvider", () => ({
  ChatThemeProvider: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("../../../features/chat-startup/useChatLaunchGuard", () => ({
  useChatLaunchGuard: () => ({
    refreshRuntimeStatus: vi.fn(),
    runtimeLaunchDisabled: false,
    updateRuntimeStatusFromSnapshot: vi.fn(),
  }),
}));

vi.mock("../../../shared/desktop/chatWindow", () => ({
  showChatSurface: vi.fn(),
}));

vi.mock("../../../shared/theme/appTheme", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../shared/theme/appTheme")>();
  return {
    ...actual,
    applyThemeColor: (color: string | null | undefined) => mocks.applyThemeColor(color),
  };
});

function ControllerProbe({ onContext }: { onContext: (ctx: ApiSettingsPageContext | null) => void }) {
  const { ctx } = useApiSettingsPageController();
  onContext(ctx);
  if (!ctx) {
    return <div>Loading</div>;
  }
  const asrAdapters = (ctx.adapterCatalog?.asr ?? []).map((item) => item.value).join(",");
  return (
    <div>
      <div data-testid="draft-key">{ctx.draft.llm_api_key?.Deepseek ?? ""}</div>
      <div data-testid="system-voice">{ctx.systemDraft.voice_language}</div>
      <div data-testid="asr-adapters">{asrAdapters}</div>
      <div data-testid="vision-available">{String(ctx.data.vision_available)}</div>
      <div data-testid="reload-revision">{String(ctx.configReloadRevision)}</div>
    </div>
  );
}

describe("AppRuntimeProviders and API settings draft preservation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("preserves unsaved API and system drafts when slow plugins finish loading", async () => {
    const initialConfig = {
      ...structuredClone(sampleConfig),
      adapter_catalog: {
        ...structuredClone(sampleConfig.adapter_catalog!),
        asr: [{ label: "Built-in ASR", schema: {}, value: "vosk" }],
      },
      api_config: {
        ...structuredClone(sampleConfig.api_config),
        llm_api_key: { Deepseek: "old-server-key" },
      },
      system_config: {
        ...structuredClone(sampleConfig.system_config),
        voice_language: "zh",
      },
      vision_available: false,
    };
    const refreshedConfig = {
      ...structuredClone(initialConfig),
      adapter_catalog: {
        ...structuredClone(initialConfig.adapter_catalog),
        asr: [
          { label: "Built-in ASR", schema: {}, value: "vosk" },
          { label: "Plugin Speech", schema: {}, value: "plugin_speech" },
        ],
      },
      api_config: {
        ...structuredClone(initialConfig.api_config),
        llm_api_key: { Deepseek: "old-server-key" },
      },
      system_config: {
        ...structuredClone(initialConfig.system_config),
        voice_language: "zh",
      },
      vision_available: true,
    };

    let pluginStatus: { completedAt: number; status: "loading" | "ready" } = { completedAt: 0, status: "loading" };
    mocks.getPluginLoadStatus.mockImplementation(async () => pluginStatus);
    mocks.getAppConfig.mockResolvedValueOnce(initialConfig).mockResolvedValue(refreshedConfig);

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    let latestCtx: ApiSettingsPageContext | null = null;

    const { unmount } = render(
      <QueryClientProvider client={client}>
        <AppStateProvider>
          <I18nProvider language="zh_CN">
            <AppRuntimeProviders>
              <ControllerProbe onContext={(ctx) => (latestCtx = ctx)} />
            </AppRuntimeProviders>
          </I18nProvider>
        </AppStateProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("draft-key")).toHaveTextContent("old-server-key"));
    const initialReloadRevision = Number(screen.getByTestId("reload-revision").textContent);

    act(() => {
      latestCtx?.updateDraft({ llm_api_key: { Deepseek: "unsaved-user-key" } });
      latestCtx?.updateSystemDraft({ voice_language: "ja" });
    });

    expect(screen.getByTestId("draft-key")).toHaveTextContent("unsaved-user-key");
    expect(screen.getByTestId("system-voice")).toHaveTextContent("ja");

    pluginStatus = { completedAt: 200, status: "ready" };

    await waitFor(
      () => {
        expect(screen.getByTestId("asr-adapters")).toHaveTextContent("vosk,plugin_speech");
        expect(screen.getByTestId("vision-available")).toHaveTextContent("true");
      },
      { timeout: 2_000 },
    );

    expect(screen.getByTestId("draft-key")).toHaveTextContent("unsaved-user-key");
    expect(screen.getByTestId("system-voice")).toHaveTextContent("ja");
    expect(Number(screen.getByTestId("reload-revision").textContent)).toBe(initialReloadRevision);

    unmount();
    client.clear();
  });
});
