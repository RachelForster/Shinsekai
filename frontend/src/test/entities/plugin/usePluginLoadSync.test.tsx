import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  listPluginSidebarPages,
  pluginCatalogQueryKey,
  pluginLoadStatusQueryKey,
  pluginPageSectionsQueryKey,
  pluginSessionBehaviorsQueryKey,
  pluginSidebarPagesQueryKey,
  pluginSlotContributionsQueryKey,
  pluginUiQueryKey,
  pluginsQueryKey,
  mcpConfigQueryKey,
} from "../../../entities/plugin/repository";
import { isRuntimePluginQuery, usePluginLoadSync } from "../../../entities/plugin/usePluginLoadSync";
import type { PluginSidebarPageContribution } from "../../../entities/plugin/types";
import type { PluginLoadStatus } from "../../../shared/platform/types";

const mocks = vi.hoisted(() => ({
  getPluginLoadStatus: vi.fn<() => Promise<PluginLoadStatus>>(),
  listPluginSidebarPages: vi.fn<() => Promise<PluginSidebarPageContribution[]>>(),
}));

vi.mock("../../../entities/plugin/repository", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../entities/plugin/repository")>();
  return {
    ...actual,
    getPluginLoadStatus: () => mocks.getPluginLoadStatus(),
    listPluginSidebarPages: () => mocks.listPluginSidebarPages(),
  };
});

function SidebarProbe({ onPluginsReady }: { onPluginsReady?: () => void }) {
  usePluginLoadSync({ onPluginsReady });
  const sidebarQuery = useQuery({
    queryFn: () => listPluginSidebarPages(),
    queryKey: pluginSidebarPagesQueryKey,
    retry: false,
    staleTime: 30_000,
  });
  return <div data-testid="sidebar-pages">{JSON.stringify(sidebarQuery.data ?? [])}</div>;
}

function SyncOnly({ enabled = true, onPluginsReady }: { enabled?: boolean; onPluginsReady?: () => void }) {
  usePluginLoadSync({ enabled, onPluginsReady });
  return null;
}

describe("usePluginLoadSync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("identifies runtime plugin queries and excludes non-runtime scopes", () => {
    expect(isRuntimePluginQuery(pluginsQueryKey)).toBe(true);
    expect(isRuntimePluginQuery(pluginSidebarPagesQueryKey)).toBe(true);
    expect(isRuntimePluginQuery(pluginPageSectionsQueryKey("templates"))).toBe(true);
    expect(isRuntimePluginQuery(pluginSlotContributionsQueryKey)).toBe(true);
    expect(isRuntimePluginQuery(pluginSessionBehaviorsQueryKey)).toBe(true);
    expect(isRuntimePluginQuery(pluginUiQueryKey("nanami_world"))).toBe(true);

    expect(isRuntimePluginQuery(pluginLoadStatusQueryKey)).toBe(false);
    expect(isRuntimePluginQuery(pluginCatalogQueryKey)).toBe(false);
    expect(isRuntimePluginQuery(mcpConfigQueryKey)).toBe(false);
    expect(isRuntimePluginQuery(["plugins", "app-update", "info"])).toBe(false);
    expect(isRuntimePluginQuery(["config"])).toBe(false);
  });

  it("polls until ready, refreshes cached sidebar pages and runtime queries, and preserves non-runtime caches", async () => {
    const sidebarPages: PluginSidebarPageContribution[] = [];
    const loadedPage: PluginSidebarPageContribution = {
      description: "Nanami World",
      frontendUrl: "/api/plugins/nanami_world/frontend/main/",
      navIcon: "puzzle",
      navLabel: "Nanami World",
      order: 10,
      pageId: "main",
      pluginId: "nanami_world",
      pluginVersion: "0.7.0",
      title: "Nanami World",
    };

    mocks.listPluginSidebarPages.mockImplementation(async () => structuredClone(sidebarPages));
    mocks.getPluginLoadStatus
      .mockResolvedValueOnce({ completedAt: 0, status: "idle" })
      .mockImplementationOnce(async () => {
        sidebarPages.push(loadedPage);
        return { completedAt: 0, status: "loading" };
      })
      .mockResolvedValue({ completedAt: 100, status: "ready" });

    const onPluginsReady = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });

    client.setQueryData(pluginsQueryKey, []);
    client.setQueryData(pluginPageSectionsQueryKey("templates", "template", "tpl-1", "en"), []);
    client.setQueryData(pluginSlotContributionsQueryKey, []);
    client.setQueryData(pluginSessionBehaviorsQueryKey, []);
    client.setQueryData(pluginUiQueryKey("nanami_world"), { pages: [], plugin: { id: "nanami_world" } });
    client.setQueryData(pluginCatalogQueryKey, [{ id: "nanami_world" }]);
    client.setQueryData(mcpConfigQueryKey, { enabled: true });
    client.setQueryData(["plugins", "app-update", "info"], { version: "2.8.0" });

    const { unmount } = render(
      <QueryClientProvider client={client}>
        <SidebarProbe onPluginsReady={onPluginsReady} />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("sidebar-pages")).toHaveTextContent("nanami_world"), {
      timeout: 2_500,
    });

    expect(mocks.listPluginSidebarPages).toHaveBeenCalledTimes(2);
    expect(onPluginsReady).toHaveBeenCalledTimes(1);
    expect(client.getQueryState(pluginsQueryKey)?.isInvalidated).toBe(true);
    expect(
      client.getQueryState(pluginPageSectionsQueryKey("templates", "template", "tpl-1", "en"))?.isInvalidated,
    ).toBe(true);
    expect(client.getQueryState(pluginSlotContributionsQueryKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(pluginSessionBehaviorsQueryKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(pluginUiQueryKey("nanami_world"))?.isInvalidated).toBe(true);

    expect(client.getQueryState(pluginLoadStatusQueryKey)?.isInvalidated).toBe(false);
    expect(client.getQueryState(pluginCatalogQueryKey)?.isInvalidated).toBe(false);
    expect(client.getQueryState(mcpConfigQueryKey)?.isInvalidated).toBe(false);
    expect(client.getQueryState(["plugins", "app-update", "info"])?.isInvalidated).toBe(false);

    const statusCallsAfterReady = mocks.getPluginLoadStatus.mock.calls.length;
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 400));
    });
    expect(mocks.getPluginLoadStatus).toHaveBeenCalledTimes(statusCallsAfterReady);

    unmount();
    client.clear();
  });

  it("does not trigger redundant invalidation when initial status is already ready", async () => {
    mocks.getPluginLoadStatus.mockResolvedValue({ completedAt: 100, status: "ready" });
    const onPluginsReady = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData(pluginSidebarPagesQueryKey, []);

    const { unmount } = render(
      <QueryClientProvider client={client}>
        <SyncOnly onPluginsReady={onPluginsReady} />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(mocks.getPluginLoadStatus).toHaveBeenCalledTimes(1));
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 350));
    });

    expect(mocks.getPluginLoadStatus).toHaveBeenCalledTimes(1);
    expect(onPluginsReady).not.toHaveBeenCalled();
    expect(client.getQueryState(pluginSidebarPagesQueryKey)?.isInvalidated).toBe(false);

    unmount();
    client.clear();
  });

  it("stops polling and invalidates runtime queries without calling onPluginsReady on terminal error", async () => {
    mocks.getPluginLoadStatus
      .mockResolvedValueOnce({ completedAt: 0, status: "loading" })
      .mockResolvedValue({ completedAt: 150, error: "bad plugin", status: "error" });
    const onPluginsReady = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData(pluginSidebarPagesQueryKey, []);

    const { unmount } = render(
      <QueryClientProvider client={client}>
        <SyncOnly onPluginsReady={onPluginsReady} />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(client.getQueryState(pluginSidebarPagesQueryKey)?.isInvalidated).toBe(true), {
      timeout: 2_000,
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 350));
    });

    expect(mocks.getPluginLoadStatus).toHaveBeenCalledTimes(2);
    expect(onPluginsReady).not.toHaveBeenCalled();

    unmount();
    client.clear();
  });

  it("stops polling cleanly if status fetch fails", async () => {
    mocks.getPluginLoadStatus.mockRejectedValue(new Error("offline"));
    const onPluginsReady = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });

    const { unmount } = render(
      <QueryClientProvider client={client}>
        <SyncOnly onPluginsReady={onPluginsReady} />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(mocks.getPluginLoadStatus).toHaveBeenCalledTimes(1));
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 350));
    });

    expect(mocks.getPluginLoadStatus).toHaveBeenCalledTimes(1);
    expect(onPluginsReady).not.toHaveBeenCalled();

    unmount();
    client.clear();
  });

  it("invalidates runtime queries when completedAt advances to a newer timestamp", async () => {
    mocks.getPluginLoadStatus
      .mockResolvedValueOnce({ completedAt: 100, status: "ready" })
      .mockResolvedValueOnce({ completedAt: 200, status: "ready" });
    const onPluginsReady = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData(pluginSidebarPagesQueryKey, []);

    const { unmount } = render(
      <QueryClientProvider client={client}>
        <SyncOnly onPluginsReady={onPluginsReady} />
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(client.getQueryState(pluginLoadStatusQueryKey)?.data).toEqual({ completedAt: 100, status: "ready" }),
    );
    expect(client.getQueryState(pluginSidebarPagesQueryKey)?.isInvalidated).toBe(false);

    await act(() => client.invalidateQueries({ exact: true, queryKey: pluginLoadStatusQueryKey }));

    await waitFor(() => expect(client.getQueryState(pluginSidebarPagesQueryKey)?.isInvalidated).toBe(true));
    expect(onPluginsReady).toHaveBeenCalledTimes(1);

    unmount();
    client.clear();
  });
});
