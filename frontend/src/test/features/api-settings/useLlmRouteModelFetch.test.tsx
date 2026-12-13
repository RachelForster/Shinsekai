import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiConfig } from "../../../entities/config/types";
import {
  llmRouteCredentials,
  llmRouteModelFeature,
  useLlmRouteModelFetch,
} from "../../../features/api-settings/controllers/useLlmRouteModelFetch";
import { I18nProvider } from "../../../shared/i18n";
import { sampleConfig } from "../../../shared/platform/sampleData";
import { ToastProvider } from "../../../shared/ui";

const mocks = vi.hoisted(() => ({ fetchLlmModels: vi.fn(), showToast: vi.fn() }));

vi.mock("../../../entities/config/repository", () => ({
  fetchLlmModels: (...args: unknown[]) => mocks.fetchLlmModels(...args),
}));

vi.mock("../../../shared/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../shared/ui")>()),
  useToast: () => ({ showToast: mocks.showToast }),
}));

function draft(overrides: Partial<ApiConfig> = {}): ApiConfig {
  return {
    ...(sampleConfig.api_config as ApiConfig),
    llm_api_key: { Gemini: "main-key" },
    llm_provider: "Gemini",
    ...overrides,
  } as ApiConfig;
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    <I18nProvider language="en">
      <ToastProvider>{children}</ToastProvider>
    </I18nProvider>
  );
}

beforeEach(() => {
  mocks.fetchLlmModels.mockReset();
  mocks.showToast.mockReset();
});

describe("per-slot model fetching", () => {
  it("uses only the slot's own provider, default endpoint and key", () => {
    expect(llmRouteCredentials(draft(), "memory")).toBeNull();
    expect(
      llmRouteCredentials(
        draft({ llm_route_memory_api_key: "slot-key", llm_route_memory_provider: "Gemini" }),
        "memory",
      ),
    ).toEqual({
      apiKey: "slot-key",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      provider: "Gemini",
    });
    expect(llmRouteModelFeature("llm_route_perception_model")).toBe("perception");
    expect(llmRouteModelFeature("llm_route_perception_api_key")).toBeUndefined();
  });

  it("fetches with the slot key, lists the models, and drops them when the key changes", async () => {
    mocks.fetchLlmModels.mockResolvedValue([{ id: "gemini-2.5-flash", tags: ["text"] }]);
    const slot = draft({ llm_route_memory_api_key: "slot-key", llm_route_memory_provider: "Gemini" });
    const { result, rerender } = renderHook(({ value }) => useLlmRouteModelFetch(value), {
      initialProps: { value: slot },
      wrapper,
    });

    await act(() => result.current.fetchModels("memory"));

    expect(mocks.fetchLlmModels).toHaveBeenCalledWith({
      apiKey: "slot-key",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      provider: "Gemini",
    });
    expect(result.current.modelOptions("memory").map((option) => option.id)).toEqual(["gemini-2.5-flash"]);
    expect(result.current.modelOptions("compact")).toEqual([]);

    rerender({ value: { ...slot, llm_route_memory_api_key: "other-key" } });
    expect(result.current.modelOptions("memory")).toEqual([]);
  });

  it("asks for the slot key instead of falling back to the main one", async () => {
    const { result } = renderHook(() => useLlmRouteModelFetch(draft({ llm_route_memory_provider: "Gemini" })), {
      wrapper,
    });

    await act(() => result.current.fetchModels("memory"));

    expect(mocks.fetchLlmModels).not.toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "error", message: expect.stringContaining("API key") }),
    );
  });

  it("reports fetch failures as a toast", async () => {
    mocks.fetchLlmModels.mockRejectedValue(new Error("HTTP 401: invalid key"));
    const slot = draft({ llm_route_memory_api_key: "bad", llm_route_memory_provider: "ChatGPT" });
    const { result } = renderHook(() => useLlmRouteModelFetch(slot), { wrapper });

    await act(() => result.current.fetchModels("memory"));

    expect(mocks.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "error", message: expect.stringContaining("invalid key") }),
    );
    expect(result.current.modelOptions("memory")).toEqual([]);
  });
});
