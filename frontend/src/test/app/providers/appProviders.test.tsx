import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppRuntimeProviders } from "../../../app/providers/AppProviders";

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

  it("invalidates plugin runtime queries and config after cold-start plugin loading finishes", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData(["plugins", "sidebar-pages"], []);
    client.setQueryData(["plugins", "catalog"], [{ id: "demo" }]);

    mockGetPluginLoadStatus
      .mockResolvedValueOnce({ completedAt: 0, status: "loading" })
      .mockResolvedValue({ completedAt: 200, status: "ready" });
    mockGetAppConfig
      .mockResolvedValueOnce({ api_config: {}, background_list: [], characters: [] })
      .mockResolvedValue({ api_config: {}, background_list: [], characters: [], vision_available: true });

    const { unmount } = renderRuntimeProviders(client);

    await waitFor(
      () => {
        expect(client.getQueryState(["plugins", "sidebar-pages"])?.isInvalidated).toBe(true);
        expect(mockGetAppConfig).toHaveBeenCalledTimes(2);
      },
      { timeout: 2_000 },
    );

    expect(client.getQueryState(["plugins", "catalog"])?.isInvalidated).toBe(false);
    expect(client.getQueryState(["plugins", "status"])?.isInvalidated).toBe(false);

    unmount();
    client.clear();
  });
});
