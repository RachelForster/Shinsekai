import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CN_FREE_LLM_PRESETS, GLOBAL_FREE_LLM_PRESETS } from "../../../entities/config/llmQuickPresets";
import { LlmConnectionSection } from "../../../features/api-settings/LlmConnectionSection";
import { LlmQuickPresets } from "../../../features/api-settings/LlmQuickPresets";
import { I18nProvider } from "../../../shared/i18n";
import { sampleConfig } from "../../../shared/platform/sampleData";

const openExternalMock = vi.fn();

vi.mock("../../../entities/files/repository", () => ({
  openExternal: (...args: unknown[]) => openExternalMock(...args),
}));

function renderPresets({
  activeBaseUrl = "",
  activeModel = "",
  activeProvider = "",
  language = "zh_CN",
  onApplyPreset = vi.fn(),
}: {
  activeBaseUrl?: string;
  activeModel?: string;
  activeProvider?: string;
  language?: "zh_CN" | "en" | "ja";
  onApplyPreset?: ReturnType<typeof vi.fn>;
} = {}) {
  return {
    onApplyPreset,
    ...render(
      <I18nProvider language={language}>
        <LlmQuickPresets
          activeBaseUrl={activeBaseUrl}
          activeModel={activeModel}
          activeProvider={activeProvider}
          onApplyPreset={onApplyPreset}
        />
      </I18nProvider>,
    ),
  };
}

describe("LlmQuickPresets", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    openExternalMock.mockResolvedValue(undefined);
  });

  it("stays collapsed behind the trigger button until clicked, then applies CN preset and closes", () => {
    const { onApplyPreset } = renderPresets({ language: "zh_CN" });

    expect(screen.queryByTestId("llm-quick-presets")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "想免费获取？" }));

    expect(screen.getByText("智谱 GLM Flash")).toBeInTheDocument();
    expect(screen.getByText("魔搭 ModelScope")).toBeInTheDocument();
    expect(screen.getByText("硅基流动 SiliconFlow")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "免费获取 Key" })[0]);
    expect(openExternalMock).toHaveBeenCalledWith(CN_FREE_LLM_PRESETS[0].docsUrl);
    expect(screen.getByTestId("llm-quick-presets")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "一键填入" })[0]);
    expect(onApplyPreset).toHaveBeenCalledWith(CN_FREE_LLM_PRESETS[0]);
    expect(screen.queryByTestId("llm-quick-presets")).not.toBeInTheDocument();
  });

  it("defaults to Global free presets in en modal and lets users switch regions", () => {
    const { onApplyPreset } = renderPresets({ language: "en" });

    expect(screen.queryByTestId("llm-quick-presets")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Want free API?" }));

    expect(screen.getByText("Google Gemini Flash")).toBeInTheDocument();
    expect(screen.getByText("OpenRouter Free Router")).toBeInTheDocument();
    expect(screen.getByText("Groq Fast Free Tier")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "China Direct (Free Tier)" }));
    expect(screen.getByText("Zhipu GLM Flash")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Global (Free Tier)" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Use preset" })[1]);
    expect(onApplyPreset).toHaveBeenCalledWith(GLOBAL_FREE_LLM_PRESETS[1]);
    expect(screen.queryByTestId("llm-quick-presets")).not.toBeInTheDocument();
  });

  it("renders inline trigger without block wrapper and places it inside LlmConnectionSection heading row", () => {
    const { container: standaloneContainer, unmount } = renderPresets({ language: "zh_CN" });
    expect(standaloneContainer.querySelector(".llm-quick-presets-trigger-row")).toBeNull();
    unmount();

    const { container } = render(
      <I18nProvider language="zh_CN">
        <LlmConnectionSection
          activeApiKey=""
          activeModel="deepseek-chat"
          availableModelOptions={[]}
          connectionOk={false}
          connectionTestPending={false}
          disabled={false}
          draft={sampleConfig.api_config}
          fetchModelsPending={false}
          llmExtraSchema={{}}
          llmProviderSelectOptions={[{ label: "DeepSeek", value: "Deepseek" }]}
          modelCandidateListId="test-models"
          modelUnsupportedThinking={false}
          onAdapterExtraChange={vi.fn()}
          onApplyQuickPreset={vi.fn()}
          onDraftPatch={vi.fn()}
          onFetchModels={vi.fn()}
          onProviderChange={vi.fn()}
          onProviderMapChange={vi.fn()}
          onTestConnection={vi.fn()}
        />
      </I18nProvider>,
    );

    const trigger = screen.getByRole("button", { name: "想免费获取？" });
    const titleRow = trigger.closest(".api-page__llm-header .llm-quick-presets-title-row");
    expect(titleRow).not.toBeNull();
    expect(titleRow?.querySelector("h2.section__title")).not.toBeNull();
    expect(container.querySelector(".api-page__llm-header .api-page__llm-test-button")).not.toBeNull();
  });
});
