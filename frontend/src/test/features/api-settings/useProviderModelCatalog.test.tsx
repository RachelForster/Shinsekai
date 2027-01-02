import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiConfig } from "../../../entities/config/types";
import {
  PROVIDER_CATALOG_AUTO_FETCH_DELAY_MS,
  resolveProviderCredentials,
  useProviderModelCatalog,
} from "../../../features/api-settings/controllers/useProviderModelCatalog";
import { sampleConfig } from "../../../shared/platform/sampleData";

const { fetchLlmModelsMock, showToastMock } = vi.hoisted(() => ({
  fetchLlmModelsMock: vi.fn(),
  showToastMock: vi.fn(),
}));

vi.mock("../../../entities/config/repository", () => ({
  fetchLlmModels: fetchLlmModelsMock,
}));

vi.mock("../../../shared/ui", () => ({
  useToast: () => ({ showToast: showToastMock }),
}));

vi.mock("../../../shared/i18n", () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
  }),
}));

describe("useProviderModelCatalog", () => {
  const draft = {
    ...sampleConfig.api_config,
    llm_api_key: { ChatGPT: "oa-key", Gemini: "" },
    llm_base_urls: { ChatGPT: "https://api.openai.com/v1", Ollama: "http://127.0.0.1:11434/v1" },
    llm_model: { ChatGPT: "gpt-4o-mini" },
    llm_provider: "Deepseek",
  } as ApiConfig;

  beforeEach(() => {
    vi.useFakeTimers();
    fetchLlmModelsMock.mockReset();
    showToastMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("auto-fetches once per unique provider credential and merges spec defaults", async () => {
    fetchLlmModelsMock.mockResolvedValue([{ id: "gpt-5-nano", tags: ["text"] }]);
    const { result } = renderHook(() => useProviderModelCatalog(draft, ["ChatGPT", "ChatGPT"]));

    expect(resolveProviderCredentials(draft, "")).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PROVIDER_CATALOG_AUTO_FETCH_DELAY_MS + 10);
    });

    expect(fetchLlmModelsMock).toHaveBeenCalledTimes(1);
    expect(fetchLlmModelsMock).toHaveBeenCalledWith({
      apiKey: "oa-key",
      baseUrl: "https://api.openai.com/v1",
      provider: "ChatGPT",
    });

    const options = result.current.modelOptions("ChatGPT");
    expect(options.map((item) => item.id)).toContain("gpt-5-nano");
    expect(options.map((item) => item.id)).toContain("gpt-4o-mini");
    expect(showToastMock).not.toHaveBeenCalled();
  });

  it("reports missing credentials and manual fetch results via toast", async () => {
    const { result } = renderHook(() => useProviderModelCatalog(draft, []));

    await act(async () => {
      await result.current.fetchModels("Gemini");
    });
    expect(fetchLlmModelsMock).not.toHaveBeenCalled();
    expect(showToastMock).toHaveBeenCalledWith(expect.objectContaining({ kind: "error" }));

    fetchLlmModelsMock.mockResolvedValueOnce([{ id: "qwen2.5:14b", tags: [] }]);
    await act(async () => {
      await result.current.fetchModels("Ollama");
    });
    expect(fetchLlmModelsMock).toHaveBeenCalledWith({
      apiKey: "",
      baseUrl: "http://127.0.0.1:11434/v1",
      provider: "Ollama",
    });
    expect(showToastMock).toHaveBeenCalledWith(expect.objectContaining({ kind: "success" }));
  });
});
