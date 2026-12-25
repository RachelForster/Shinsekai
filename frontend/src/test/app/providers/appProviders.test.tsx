import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppRuntimeProviders } from "../../../app/providers/AppProviders";
import type { AppConfig } from "../../../entities/config/types";
import { AppStateProvider, useAppState } from "../../../shared/app-state/AppState";
import { resetPlatformForModeSwitch } from "../../../shared/platform/platform";

const mockApplyThemeColor = vi.fn<(color: string | null | undefined) => void>();
const mockGetAppConfig = vi.fn<() => Promise<unknown>>();
const mockGetPluginLoadStatus = vi.fn();

vi.mock("../../../entities/config/repository", () => ({
  configQueryKey: ["config"],
  getAppConfig: () => mockGetAppConfig(),
}));

vi.mock("../../../entities/files/repository", () => ({
  browseFiles: vi.fn(),
}));

vi.mock("../../../entities/character/repository", () => ({
  charactersQueryKey: ["characters"],
  getCharactersRevision: async () => "unchanged",
}));

vi.mock("../../../entities/plugin/repository", () => ({
  getPluginLoadStatus: () => mockGetPluginLoadStatus(),
  pluginLoadStatusQueryKey: ["plugins", "status"],
  pluginsQueryKey: ["plugins"],
}));

vi.mock("../../../shared/theme/appTheme", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../shared/theme/appTheme")>();
  return {
    ...actual,
    applyThemeColor: (color: string | null | undefined) => mockApplyThemeColor(color),
  };
});

function renderRuntimeProviders(
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  }),
) {
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <AppRuntimeProviders>
          <div>Runtime ready</div>
        </AppRuntimeProviders>
      </QueryClientProvider>,
    ),
  };
}

describe("AppRuntimeProviders", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetPluginLoadStatus.mockResolvedValue({ completedAt: 100, status: "ready" });
  });

  it("does not crash when app config omits system_config", async () => {
    mockGetAppConfig.mockResolvedValue({ api_config: {}, background_list: [], characters: [] });

    renderRuntimeProviders();

    expect(screen.getByText("Runtime ready")).toBeInTheDocument();
    await waitFor(() => expect(mockApplyThemeColor).toHaveBeenCalledWith(undefined));
  });

  it("syncs AppState.language from system_config.ui_language as the single source of truth", async () => {
    mockGetAppConfig.mockResolvedValue({
      adapter_catalog: { asr: [], llm: [], t2i: [], tts: [], vision: [] },
      api_config: {},
      background_list: [],
      characters: [],
      effect_list: [],
      system_config: { ui_language: "en" },
      vision_available: false,
    });

    function LanguageProbe() {
      const { state } = useAppState();
      return <div data-testid="language">{state.language}</div>;
    }

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AppStateProvider>
          <AppRuntimeProviders>
            <LanguageProbe />
          </AppRuntimeProviders>
        </AppStateProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("language")).toHaveTextContent("en"));
  });

  it("loads the open page's sessions again when the app connects to another backend", async () => {
    mockGetAppConfig.mockResolvedValue({ api_config: {}, background_list: [], characters: [] });
    const listSessions = vi.fn().mockResolvedValueOnce(["on this phone"]);
    let finishSecondLoad: (sessions: string[]) => void = () => undefined;
    listSessions.mockReturnValueOnce(
      new Promise<string[]>((resolve) => {
        finishSecondLoad = resolve;
      }),
    );
    function Sessions() {
      const sessions = useQuery({ queryFn: listSessions, queryKey: ["chat", "conversations"] });
      return <div data-testid="sessions">{sessions.data?.join() ?? "loading"}</div>;
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    render(
      <QueryClientProvider client={client}>
        <AppRuntimeProviders>
          <Sessions />
        </AppRuntimeProviders>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("sessions")).toHaveTextContent("on this phone"));

    act(() => resetPlatformForModeSwitch());

    await waitFor(() => expect(screen.getByTestId("sessions")).toHaveTextContent("loading"));
    await act(async () => finishSecondLoad(["on the computer"]));
    await waitFor(() => expect(screen.getByTestId("sessions")).toHaveTextContent("on the computer"));
    expect(listSessions).toHaveBeenCalledTimes(2);
  });

  it("merges plugin-derived adapter catalog and vision availability without replacing cached config references", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData(["plugins", "sidebar-pages"], []);
    client.setQueryData(["plugins", "catalog"], [{ id: "demo" }]);

    const initialApiConfig = { llm_api_key: { Deepseek: "user-key" } };
    const initialSystemConfig = { theme_color: "#123456", ui_language: "zh_CN" };
    const initialConfig = {
      adapter_catalog: { asr: [], llm: [], t2i: [], tts: [], vision: [] },
      api_config: initialApiConfig,
      background_list: [],
      characters: [],
      effect_list: [],
      system_config: initialSystemConfig,
      vision_available: false,
    };
    const refreshedConfig = {
      adapter_catalog: {
        asr: [{ label: "Plugin Speech", schema: {}, value: "plugin_speech" }],
        llm: [],
        t2i: [],
        tts: [],
        vision: [],
      },
      api_config: { llm_api_key: { Deepseek: "stale-server-key" } },
      background_list: [],
      characters: [],
      effect_list: [],
      system_config: { theme_color: "#654321", ui_language: "en" },
      vision_available: true,
    };

    let status = { completedAt: 0, status: "loading" as const } as { completedAt: number; status: "loading" | "ready" };
    mockGetPluginLoadStatus.mockImplementation(async () => status);
    mockGetAppConfig.mockResolvedValueOnce(initialConfig).mockResolvedValue(refreshedConfig);

    const { unmount } = renderRuntimeProviders(client);

    await waitFor(() => expect(client.getQueryData<AppConfig>(["config"])).toBeDefined());
    status = { completedAt: 200, status: "ready" };

    await waitFor(
      () => {
        expect(client.getQueryState(["plugins", "sidebar-pages"])?.isInvalidated).toBe(true);
        expect(client.getQueryData<AppConfig>(["config"])?.vision_available).toBe(true);
      },
      { timeout: 2_000 },
    );

    const updatedConfig = client.getQueryData<AppConfig>(["config"]);
    expect(updatedConfig?.adapter_catalog?.asr.map((item) => item.value)).toEqual(["plugin_speech"]);
    expect(updatedConfig?.api_config).toBe(initialApiConfig);
    expect(updatedConfig?.system_config).toBe(initialSystemConfig);
    expect(client.getQueryState(["config"])?.isInvalidated).toBe(false);
    expect(client.getQueryState(["plugins", "catalog"])?.isInvalidated).toBe(false);
    expect(client.getQueryState(["plugins", "status"])?.isInvalidated).toBe(false);

    unmount();
    client.clear();
  });

  it("invalidates uncached config query when plugins become ready before initial config resolves", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });

    let resolveInitialConfig!: (value: unknown) => void;
    const initialConfigPromise = new Promise((resolve) => {
      resolveInitialConfig = resolve;
    });

    mockGetAppConfig
      .mockImplementationOnce(() => initialConfigPromise)
      .mockResolvedValue({
        adapter_catalog: {
          asr: [{ label: "Plugin Speech", schema: {}, value: "plugin_speech" }],
          llm: [],
          t2i: [],
          tts: [],
          vision: [],
        },
        api_config: {},
        background_list: [],
        characters: [],
        effect_list: [],
        vision_available: true,
      });
    mockGetPluginLoadStatus
      .mockResolvedValueOnce({ completedAt: 0, status: "loading" })
      .mockResolvedValue({ completedAt: 200, status: "ready" });

    const { unmount } = renderRuntimeProviders(client);

    await waitFor(
      () => {
        expect(mockGetAppConfig).toHaveBeenCalledTimes(2);
        expect(client.getQueryData<AppConfig>(["config"])?.vision_available).toBe(true);
      },
      { timeout: 2_000 },
    );

    resolveInitialConfig({
      adapter_catalog: { asr: [], llm: [], t2i: [], tts: [], vision: [] },
      api_config: {},
      background_list: [],
      characters: [],
      effect_list: [],
      vision_available: false,
    });
    await Promise.resolve();

    expect(client.getQueryData<AppConfig>(["config"])?.vision_available).toBe(true);
    expect(client.getQueryData<AppConfig>(["config"])?.adapter_catalog?.asr.map((item) => item.value)).toEqual([
      "plugin_speech",
    ]);

    unmount();
    client.clear();
  });
});
