import type { PropsWithChildren } from "react";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useCharacterMemoryController } from "../../../features/character-editor/useCharacterMemoryController";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import type { CharacterMemoryList } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

const mockGetMem0Status = vi.fn();
const mockListCharacterMemories = vi.fn();
const mockSearchCharacterMemories = vi.fn();

vi.mock("../../../features/character-editor/memoryExport", () => ({
  saveMemoriesTextFile: vi.fn(),
}));

vi.mock("../../../entities/chat/repository", () => ({
  installMissingRuntimeDependency: vi.fn(),
}));

vi.mock("../../../entities/character/repository", () => ({
  awakenCharacterMemory: vi.fn(),
  deleteCharacterMemory: vi.fn(),
  deleteCharacterMemories: vi.fn(),
  exportCharacterMemories: vi.fn(),
  getMem0Status: () => mockGetMem0Status(),
  listCharacterMemories: (name: string, options?: unknown) => mockListCharacterMemories(name, options),
  pinCharacterMemory: vi.fn(),
  rememberCharacterMemory: vi.fn(),
  searchCharacterMemories: (input: { limit?: number; name: string; query: string }) =>
    mockSearchCharacterMemories(input),
}));

function createWrapper() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });

  function Wrapper({ children }: PropsWithChildren) {
    return (
      <QueryClientProvider client={client}>
        <ToastProvider>
          <I18nProvider language="en">{children}</I18nProvider>
        </ToastProvider>
      </QueryClientProvider>
    );
  }

  return { Wrapper };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
}

describe("useCharacterMemoryController search polling & cancellation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    mockGetMem0Status.mockResolvedValue({ status: "ready" });
    mockListCharacterMemories.mockResolvedValue({ agentId: "Mika", count: 0, memories: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps polling search across consecutive loading responses until results are ready", async () => {
    mockSearchCharacterMemories
      .mockResolvedValueOnce({ agentId: "Mika", count: 0, memories: [], status: "loading" })
      .mockResolvedValueOnce({ agentId: "Mika", count: 0, memories: [], status: "loading" })
      .mockResolvedValueOnce({
        agentId: "Mika",
        count: 1,
        memories: [{ id: "m-ready", memory: "Drinks matcha" }],
      });

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useCharacterMemoryController({ memoryName: "Mika" }), { wrapper: Wrapper });

    act(() => result.current.setSearchInput("tea"));
    await act(async () => {
      await result.current.search();
    });

    expect(mockSearchCharacterMemories).toHaveBeenCalledTimes(1);
    expect(result.current.isLoading).toBe(true);

    // First 1500ms retry also returns status: "loading"; polling must stay armed.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(mockSearchCharacterMemories).toHaveBeenCalledTimes(2);
    expect(result.current.isLoading).toBe(true);

    // Second 1500ms retry resolves ready results.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(mockSearchCharacterMemories).toHaveBeenCalledTimes(3);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.data?.memories.map((item) => item.id)).toEqual(["m-ready"]);
  });

  it("ignores in-flight search responses after clearSearch is called", async () => {
    const inflight = deferred<CharacterMemoryList>();
    mockSearchCharacterMemories
      .mockResolvedValueOnce({ agentId: "Mika", count: 0, memories: [], status: "loading" })
      .mockReturnValueOnce(inflight.promise);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useCharacterMemoryController({ memoryName: "Mika" }), { wrapper: Wrapper });

    act(() => result.current.setSearchInput("tea"));
    await act(async () => {
      await result.current.search();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(mockSearchCharacterMemories).toHaveBeenCalledTimes(2);

    act(() => result.current.clearSearch());
    expect(result.current.activeSearchQuery).toBe("");

    await act(async () => {
      inflight.resolve({
        agentId: "Mika",
        count: 1,
        memories: [{ id: "stale-id", memory: "Stale cleared result" }],
      });
      await Promise.resolve();
    });

    expect(result.current.activeSearchQuery).toBe("");
    expect(result.current.data).toBeUndefined();
  });

  it("ignores in-flight search responses after switching memoryName", async () => {
    const inflight = deferred<CharacterMemoryList>();
    mockSearchCharacterMemories.mockReturnValueOnce(inflight.promise);

    const { Wrapper } = createWrapper();
    const { rerender, result } = renderHook(({ memoryName }) => useCharacterMemoryController({ memoryName }), {
      initialProps: { memoryName: "Mika" },
      wrapper: Wrapper,
    });

    act(() => result.current.setSearchInput("tea"));
    let pendingSearch!: Promise<void>;
    await act(async () => {
      pendingSearch = result.current.search();
      await Promise.resolve();
    });
    expect(mockSearchCharacterMemories).toHaveBeenCalledWith({ limit: 200, name: "Mika", query: "tea" });

    rerender({ memoryName: "Yuna" });
    expect(result.current.activeSearchQuery).toBe("");

    await act(async () => {
      inflight.resolve({
        agentId: "Mika",
        count: 1,
        memories: [{ id: "mika-leaked", memory: "Belongs to Mika" }],
      });
      await pendingSearch;
    });

    expect(result.current.activeSearchQuery).toBe("");
    expect(result.current.data).toBeUndefined();
  });
});
