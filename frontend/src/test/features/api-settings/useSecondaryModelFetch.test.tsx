import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { newSecondaryModel } from "../../../entities/config/llmRoutingSchema";
import {
  SECONDARY_MODEL_AUTO_FETCH_DELAY_MS,
  secondaryModelCredentials,
  useSecondaryModelFetch,
} from "../../../features/api-settings/controllers/useSecondaryModelFetch";
import type { LlmSecondaryModel } from "../../../shared/config/generatedConfigTypes";
import { I18nProvider } from "../../../shared/i18n";
import { ToastProvider } from "../../../shared/ui";

const mocks = vi.hoisted(() => ({ fetchLlmModels: vi.fn(), showToast: vi.fn() }));

vi.mock("../../../entities/config/repository", () => ({
  fetchLlmModels: (...args: unknown[]) => mocks.fetchLlmModels(...args),
}));

vi.mock("../../../shared/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../shared/ui")>()),
  useToast: () => ({ showToast: mocks.showToast }),
}));

function model(overrides: Partial<LlmSecondaryModel>): LlmSecondaryModel {
  return { ...newSecondaryModel([], "cheap"), ...overrides };
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    <I18nProvider language="en">
      <ToastProvider>{children}</ToastProvider>
    </I18nProvider>
  );
}

const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai";

beforeEach(() => {
  vi.useFakeTimers();
  mocks.fetchLlmModels.mockReset();
  mocks.showToast.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(SECONDARY_MODEL_AUTO_FETCH_DELAY_MS + 10);
  });
}

describe("secondary model list fetching", () => {
  it("uses only the model's own provider, default endpoint and key", () => {
    expect(secondaryModelCredentials(model({ api_key: "ignored-without-provider" }))).toBeNull();
    expect(secondaryModelCredentials(model({ api_key: "own-key", provider: "Gemini" }))).toEqual({
      apiKey: "own-key",
      baseUrl: GEMINI_URL,
      provider: "Gemini",
    });
  });

  it("fetches on its own once the key is filled in, quietly, and only once per credentials", async () => {
    mocks.fetchLlmModels.mockResolvedValue([{ id: "gemini-2.5-flash", tags: ["text"] }]);
    const typing = model({ provider: "Gemini" });
    const { result, rerender } = renderHook(({ models }) => useSecondaryModelFetch(models), {
      initialProps: { models: [typing] },
      wrapper,
    });

    await settle();
    expect(mocks.fetchLlmModels).not.toHaveBeenCalled();

    const filled = { ...typing, api_key: "own-key" };
    rerender({ models: [filled] });
    await settle();

    expect(mocks.fetchLlmModels).toHaveBeenCalledTimes(1);
    expect(mocks.fetchLlmModels).toHaveBeenCalledWith({ apiKey: "own-key", baseUrl: GEMINI_URL, provider: "Gemini" });
    expect(result.current.modelOptions(filled).map((option) => option.id)).toEqual(["gemini-2.5-flash"]);
    expect(mocks.showToast).not.toHaveBeenCalled();

    // Editing something else (the name) does not fetch again.
    rerender({ models: [{ ...filled, name: "renamed" }] });
    await settle();
    expect(mocks.fetchLlmModels).toHaveBeenCalledTimes(1);

    // Another key: the old list is dropped and a new one is fetched.
    const rekeyed = { ...filled, api_key: "other-key" };
    rerender({ models: [rekeyed] });
    expect(result.current.modelOptions(rekeyed)).toEqual([]);
    await settle();
    expect(mocks.fetchLlmModels).toHaveBeenCalledTimes(2);
  });

  it("waits for typing to stop before fetching", async () => {
    mocks.fetchLlmModels.mockResolvedValue([]);
    const base = model({ provider: "Gemini" });
    const { rerender } = renderHook(({ models }) => useSecondaryModelFetch(models), {
      initialProps: { models: [{ ...base, api_key: "a" }] },
      wrapper,
    });

    for (const key of ["ab", "abc", "abcd"]) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SECONDARY_MODEL_AUTO_FETCH_DELAY_MS / 2);
      });
      rerender({ models: [{ ...base, api_key: key }] });
    }
    expect(mocks.fetchLlmModels).not.toHaveBeenCalled();

    await settle();
    expect(mocks.fetchLlmModels).toHaveBeenCalledTimes(1);
    expect(mocks.fetchLlmModels).toHaveBeenCalledWith(expect.objectContaining({ apiKey: "abcd" }));
  });

  it("the button asks for the model's own key instead of falling back to the main one", async () => {
    const incomplete = model({ provider: "Gemini" });
    const { result } = renderHook(() => useSecondaryModelFetch([incomplete]), { wrapper });

    await act(() => result.current.fetchModels(incomplete));

    expect(mocks.fetchLlmModels).not.toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "error", message: expect.stringContaining("API key") }),
    );
  });

  it("the button reports a failure as a toast; a fetch on its own stays quiet", async () => {
    mocks.fetchLlmModels.mockRejectedValue(new Error("HTTP 401: invalid key"));
    const bad = model({ api_key: "bad", provider: "ChatGPT" });
    const { result } = renderHook(() => useSecondaryModelFetch([bad]), { wrapper });

    await settle();
    expect(mocks.fetchLlmModels).toHaveBeenCalledTimes(1);
    expect(mocks.showToast).not.toHaveBeenCalled();

    await act(() => result.current.fetchModels(bad));
    expect(mocks.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "error", message: expect.stringContaining("invalid key") }),
    );
    expect(result.current.modelOptions(bad)).toEqual([]);
  });
});
