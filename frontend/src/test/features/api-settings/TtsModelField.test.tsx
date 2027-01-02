import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AdapterExtraFieldSchema, ApiConfig } from "../../../entities/config/types";
import { TtsSetupSection } from "../../../features/api-settings/TtsSetupSection";
import { I18nProvider } from "../../../shared/i18n";
import { sampleConfig } from "../../../shared/platform/sampleData";

const { fetchTtsModelsMock, showToastMock } = vi.hoisted(() => ({
  fetchTtsModelsMock: vi.fn(),
  showToastMock: vi.fn(),
}));

vi.mock("../../../entities/config/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/config/repository")>()),
  fetchTtsModels: fetchTtsModelsMock,
}));

vi.mock("../../../shared/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../shared/ui")>()),
  useOptionalToast: () => ({ showToast: showToastMock }),
}));

const DOUBAO_SCHEMA: Record<string, AdapterExtraFieldSchema> = {
  api_key: { default: "", label: "API Key", labelKey: "api.tts.cloud.extra.apiKey", secret: true, type: "str" },
  model: {
    default: "seed-tts-2.0",
    descriptionKey: "api.tts.cloud.extra.doubaoModelDesc",
    label: "Model",
    labelKey: "api.tts.cloud.extra.model",
    type: "str",
  },
  voice: { default: "", label: "Voice", labelKey: "api.tts.cloud.extra.voice", type: "str" },
  base_url: {
    default: "https://openspeech.bytedance.com/api/v3/tts/unidirectional",
    label: "Only before 3.0",
    type: "str",
    visibleWhen: { field: "model", notPrefixes: ["seed-tts-3", "doubao-seed-tts-3"] },
  },
  sample_rate: { choices: ["24000", "48000"], default: "24000", label: "For every model", type: "str" },
  tts3_pitch: {
    default: 0,
    label: "Only on 3.0",
    section: "advanced",
    type: "int",
    visibleWhen: { field: "model", prefixes: ["seed-tts-3", "doubao-seed-tts-3"] },
  },
};

function renderDoubao(extraValues: Record<string, unknown>, onAdapterExtraChange = vi.fn()) {
  const draft: ApiConfig = { ...structuredClone(sampleConfig.api_config), tts_provider: "doubao-tts" };
  render(
    <I18nProvider language="zh_CN">
      <TtsSetupSection
        catalog={sampleConfig.adapter_catalog}
        desktopOnlyHidden={false}
        disabled={false}
        draft={draft}
        errors={{}}
        extraSchema={DOUBAO_SCHEMA}
        extraValues={extraValues}
        onAdapterExtraChange={onAdapterExtraChange}
        onChange={vi.fn()}
      />
    </I18nProvider>,
  );
  return onAdapterExtraChange;
}

function listedModels(): string[] {
  fireEvent.focus(screen.getByLabelText("语音模型"));
  return screen.getAllByRole("option").map((option) => option.textContent ?? "");
}

describe("TtsModelField in the voice settings", () => {
  beforeEach(() => {
    fetchTtsModelsMock.mockReset();
    showToastMock.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("offers Doubao's known models in one model field and still lets the model pick the other fields", () => {
    const onChange = renderDoubao({ api_key: "volc-key", model: "doubao-seed-tts-3.0", voice: "S_voice" });

    expect(screen.getAllByLabelText("语音模型")).toHaveLength(1);
    expect(screen.getByLabelText("语音模型")).toHaveAttribute("role", "combobox");
    expect(listedModels()).toEqual(
      expect.arrayContaining(["doubao-seed-tts-3.0", "seed-tts-2.0", "seed-icl-2.0", "seed-tts-1.0", "seed-icl-1.0"]),
    );
    // The model, drawn by its own field, still decides which settings show.
    expect(screen.getByText("Only on 3.0")).toBeInTheDocument();
    expect(screen.queryByText("Only before 3.0")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("option", { name: /seed-icl-2\.0/ }));
    expect(onChange).toHaveBeenCalledWith("model", "seed-icl-2.0");
  });

  it.each([
    ["seed-icl-2.0", false],
    ["seed-tts-3.0", true],
    [undefined, false],
  ])("shows each advanced setting only for the model %s uses it on", (model, on3) => {
    renderDoubao(model === undefined ? { api_key: "volc-key" } : { api_key: "volc-key", model });

    expect(screen.queryByText("Only on 3.0") !== null).toBe(on3);
    expect(screen.queryByText("Only before 3.0") !== null).toBe(!on3);
    expect(screen.getByText("For every model")).toBeInTheDocument();
  });

  it("keeps only the models the API key and voice can use after checking", async () => {
    fetchTtsModelsMock.mockResolvedValue([
      { id: "doubao-seed-tts-3.0", tags: [] },
      { id: "seed-icl-2.0", tags: [] },
    ]);
    const values = { api_key: "volc-key", model: "seed-icl-2.0", voice: "S_voice" };
    const onChange = renderDoubao(values);

    fireEvent.click(screen.getByRole("button", { name: "获取可用模型" }));

    await waitFor(() => expect(showToastMock).toHaveBeenCalledWith(expect.objectContaining({ kind: "success" })));
    expect(fetchTtsModelsMock).toHaveBeenCalledWith({ config: values, provider: "doubao-tts" });
    expect(listedModels()).toEqual(["doubao-seed-tts-3.0", "seed-icl-2.0"]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("says so when no model works, and shows the platform's error when the check fails", async () => {
    fetchTtsModelsMock.mockResolvedValueOnce([]);
    renderDoubao({ api_key: "volc-key", voice: "S_voice" });

    fireEvent.click(screen.getByRole("button", { name: "获取可用模型" }));
    await waitFor(() => expect(showToastMock).toHaveBeenCalledWith(expect.objectContaining({ kind: "error" })));
    expect(String(showToastMock.mock.calls[0][0].message)).toContain("5");

    fetchTtsModelsMock.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByRole("button", { name: "获取可用模型" }));
    await waitFor(() => expect(showToastMock).toHaveBeenCalledTimes(2));
    expect(showToastMock.mock.calls[1][0]).toMatchObject({ kind: "error", message: "offline" });
  });
});
