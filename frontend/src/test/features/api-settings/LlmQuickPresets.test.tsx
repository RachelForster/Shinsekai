import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CN_FREE_LLM_PRESETS, GLOBAL_FREE_LLM_PRESETS } from "../../../entities/config/llmQuickPresets";
import { LlmQuickPresets } from "../../../features/api-settings/LlmQuickPresets";
import type { LocalGgufLlmPresetState } from "../../../features/api-settings/hooks/useLocalGgufLlmPreset";
import { I18nProvider } from "../../../shared/i18n";

const openExternalMock = vi.fn();

vi.mock("../../../entities/files/repository", () => ({
  openExternal: (...args: unknown[]) => openExternalMock(...args),
}));

function renderPresets({
  activeBaseUrl = "",
  activeModel = "",
  activeProvider = "",
  language = "zh_CN",
  localGguf,
  onApplyPreset = vi.fn(),
}: {
  activeBaseUrl?: string;
  activeModel?: string;
  activeProvider?: string;
  language?: "zh_CN" | "en" | "ja";
  localGguf?: LocalGgufLlmPresetState;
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
          localGguf={localGguf}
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

  it("defaults to CN free presets for zh_CN and applies preset & opens docs link", () => {
    const { onApplyPreset } = renderPresets({ language: "zh_CN" });

    expect(screen.getByText("智谱 GLM Flash")).toBeInTheDocument();
    expect(screen.getByText("魔搭 ModelScope")).toBeInTheDocument();
    expect(screen.getByText("硅基流动 SiliconFlow")).toBeInTheDocument();

    const applyButtons = screen.getAllByRole("button", { name: "一键填入" });
    fireEvent.click(applyButtons[0]);
    expect(onApplyPreset).toHaveBeenCalledWith(CN_FREE_LLM_PRESETS[0]);

    const keyButtons = screen.getAllByRole("button", { name: "免费获取 Key" });
    fireEvent.click(keyButtons[0]);
    expect(openExternalMock).toHaveBeenCalledWith(CN_FREE_LLM_PRESETS[0].docsUrl);
  });

  it("defaults to Global free presets for en and lets users switch regions", () => {
    const { onApplyPreset } = renderPresets({ language: "en" });

    expect(screen.getByText("Google Gemini Flash")).toBeInTheDocument();
    expect(screen.getByText("OpenRouter Free Router")).toBeInTheDocument();
    expect(screen.getByText("Groq Fast Free Tier")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "Use preset" })[1]);
    expect(onApplyPreset).toHaveBeenCalledWith(GLOBAL_FREE_LLM_PRESETS[1]);

    fireEvent.click(screen.getByRole("button", { name: "China Direct (Free Tier)" }));
    expect(screen.getByText("Zhipu GLM Flash")).toBeInTheDocument();
  });

  it("renders local GGUF card when visible and disables start until weights are cached", () => {
    const enableMock = vi.fn();
    const { rerender } = render(
      <I18nProvider language="en">
        <LlmQuickPresets
          activeBaseUrl=""
          activeModel=""
          activeProvider=""
          localGguf={{
            active: false,
            enable: enableMock,
            loading: false,
            modelReady: false,
            running: false,
            starting: false,
            visible: true,
          }}
          onApplyPreset={vi.fn()}
        />
      </I18nProvider>,
    );

    const disabledBtn = screen.getByRole("button", { name: "Use Local GGUF" });
    expect(disabledBtn).toBeDisabled();

    rerender(
      <I18nProvider language="en">
        <LlmQuickPresets
          activeBaseUrl=""
          activeModel=""
          activeProvider=""
          localGguf={{
            active: false,
            enable: enableMock,
            loading: false,
            modelReady: true,
            running: false,
            starting: false,
            visible: true,
          }}
          onApplyPreset={vi.fn()}
        />
      </I18nProvider>,
    );

    const enabledBtn = screen.getByRole("button", { name: "Use Local GGUF" });
    expect(enabledBtn).toBeEnabled();
    fireEvent.click(enabledBtn);
    expect(enableMock).toHaveBeenCalledTimes(1);
  });
});
