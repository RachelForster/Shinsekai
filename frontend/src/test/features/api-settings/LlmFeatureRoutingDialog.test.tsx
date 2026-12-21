import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiConfig } from "../../../entities/config/types";
import { LlmConnectionSection } from "../../../features/api-settings/LlmConnectionSection";
import { LlmFeatureRoutingDialog } from "../../../features/api-settings/LlmFeatureRoutingDialog";
import { I18nProvider } from "../../../shared/i18n";
import { sampleConfig } from "../../../shared/platform/sampleData";
import { ToastProvider } from "../../../shared/ui";

const { fetchLlmModelsMock } = vi.hoisted(() => ({
  fetchLlmModelsMock: vi.fn(),
}));

vi.mock("../../../entities/config/repository", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../entities/config/repository")>();
  return {
    ...actual,
    fetchLlmModels: fetchLlmModelsMock,
  };
});

const baseDraft: ApiConfig = {
  ...sampleConfig.api_config,
  llm_api_key: {
    ChatGPT: "sk-openai-saved",
    Deepseek: "sk-deepseek-saved",
  },
  llm_base_url: "https://api.deepseek.com/v1",
  llm_base_urls: {
    ChatGPT: "https://api.openai.com/v1",
    Deepseek: "https://api.deepseek.com/v1",
    Ollama: "http://127.0.0.1:11434/v1",
  },
  llm_main_flex: false,
  llm_main_flex_standard_fallback: false,
  llm_model: {
    ChatGPT: "gpt-4o-mini",
    Deepseek: "deepseek-chat",
  },
  llm_provider: "Deepseek",
  llm_secondary_models: [],
};

const providerOptions = [
  { label: "Deepseek", value: "Deepseek" },
  { label: "ChatGPT", value: "ChatGPT" },
  { label: "Gemini", value: "Gemini" },
  { label: "Ollama", value: "Ollama" },
];

function chooseCustomSelectOption(container: HTMLElement, label: string, optionName: string) {
  fireEvent.click(within(container).getByRole("combobox", { name: label }));
  fireEvent.click(screen.getByRole("option", { name: optionName }));
}

describe("LLM header routing button & LlmFeatureRoutingDialog", () => {
  beforeEach(() => {
    fetchLlmModelsMock.mockReset();
    fetchLlmModelsMock.mockResolvedValue([{ id: "gpt-5-nano", tags: ["text"] }]);
  });

  it("places the routing button immediately left of the connectivity test button with override badge", () => {
    const onOpenRoutingDialog = vi.fn();
    render(
      <I18nProvider language="zh_CN">
        <LlmConnectionSection
          activeApiKey="sk-deepseek-saved"
          activeModel="deepseek-chat"
          availableModelOptions={[]}
          connectionOk={false}
          connectionTestPending={false}
          disabled={false}
          draft={baseDraft}
          fetchModelsPending={false}
          llmExtraSchema={{}}
          llmProviderSelectOptions={providerOptions}
          modelCandidateListId="m"
          modelUnsupportedThinking={false}
          onAdapterExtraChange={vi.fn()}
          onDraftPatch={vi.fn()}
          onFetchModels={vi.fn()}
          onOpenRoutingDialog={onOpenRoutingDialog}
          onProviderChange={vi.fn()}
          onProviderMapChange={vi.fn()}
          onTestConnection={vi.fn()}
          routingActiveCount={2}
          showRoutingButton
        />
      </I18nProvider>,
    );

    const routingBtn = screen.getByRole("button", { name: /模型分配/ });
    const testBtn = screen.getByRole("button", { name: /连通检测/ });
    expect(routingBtn.compareDocumentPosition(testBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(routingBtn).getByText("2")).toBeInTheDocument();

    fireEvent.click(routingBtn);
    expect(onOpenRoutingDialog).toHaveBeenCalledTimes(1);
  });

  function renderDialog(draft: ApiConfig, language: "en" | "zh_CN" = "zh_CN") {
    const onApply = vi.fn();
    const onClose = vi.fn();
    const ui = (next: ApiConfig, open: boolean) => (
      <I18nProvider language={language}>
        <ToastProvider>
          <LlmFeatureRoutingDialog
            disabled={false}
            draft={next}
            onApply={onApply}
            onClose={onClose}
            open={open}
            providerOptions={providerOptions}
          />
        </ToastProvider>
      </I18nProvider>
    );
    const { rerender } = render(ui(draft, true));
    /** Closes the window and opens it again on the config the last Apply produced. */
    const applyAndReopen = () => {
      fireEvent.click(screen.getByRole("button", { name: language === "en" ? "Apply" : "应用" }));
      const saved = { ...draft, ...onApply.mock.calls.at(-1)?.[0] } as ApiConfig;
      rerender(ui(saved, false));
      rerender(ui(saved, true));
      return saved;
    };
    return { applyAndReopen, onClose };
  }

  function tierCard(tier: string) {
    return screen
      .getByTestId("llm-feature-routing-dialog")
      .querySelector(`.llm-tier-card[data-tier="${tier}"]`) as HTMLElement;
  }

  function featuresOf(tier: string) {
    return within(tierCard(tier))
      .queryAllByRole("listitem")
      .map((item) => item.dataset.feature);
  }

  it("opens on the four tiers with the default features, and main is shown without a model picker", () => {
    renderDialog(baseDraft);

    expect(featuresOf("main")).toEqual([]);
    expect(within(tierCard("main")).getByText("还没有功能归到这一档")).toBeInTheDocument();
    expect(featuresOf("tier_save")).toEqual(["memory", "compact", "proactive"]);
    expect(featuresOf("tier_fast")).toEqual(["perception", "stage_cues", "agent_quick", "permission_check"]);
    expect(featuresOf("tier_strong")).toEqual(["agent_main"]);

    expect(within(tierCard("main")).getByText("deepseek-chat")).toBeInTheDocument();
    expect(within(tierCard("main")).queryByRole("combobox", { name: /服务商/ })).toBeNull();
    for (const [tier, name] of [
      ["tier_save", "省"],
      ["tier_fast", "快"],
      ["tier_strong", "强"],
    ]) {
      expect(within(tierCard(tier)).getByRole("combobox", { name: `「${name}」档的服务商` })).toHaveTextContent(
        "沿用主模型（Deepseek）",
      );
    }
    expect(screen.queryByTestId("llm-routing-kept-models")).toBeNull();
    expect(screen.getByRole("button", { name: "恢复默认分配" })).toBeDisabled();
  });

  it("adds a provider, gives the tiers a model and Flex, and shows the same after saving and reopening", () => {
    const { applyAndReopen, onClose } = renderDialog(baseDraft);
    const dialog = screen.getByTestId("llm-feature-routing-dialog");

    // Keys are asked for only when adding a provider.
    expect(within(dialog).queryByPlaceholderText("填写该服务商的 API Key")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "添加服务商" }));
    const drawer = screen.getByTestId("llm-add-provider-drawer");
    fireEvent.change(within(drawer).getByPlaceholderText("填写该服务商的 API Key"), {
      target: { value: "AIza-gemini-key" },
    });
    fireEvent.click(within(drawer).getByRole("button", { name: "添加" }));

    chooseCustomSelectOption(tierCard("tier_save"), "「省」档的服务商", "Gemini");
    fireEvent.change(within(tierCard("tier_save")).getByPlaceholderText(/默认：/), {
      target: { value: "gemini-2.5-flash-lite" },
    });
    fireEvent.click(within(tierCard("tier_save")).getByRole("checkbox", { name: "省 Flex" }));
    chooseCustomSelectOption(tierCard("tier_strong"), "「强」档的服务商", "ChatGPT");

    const saved = applyAndReopen();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(saved.llm_api_key).toMatchObject({ ChatGPT: "sk-openai-saved", Gemini: "AIza-gemini-key" });
    expect(saved.llm_secondary_models).toEqual([
      {
        api_key: "",
        base_url: "",
        features: ["memory", "compact", "proactive"],
        flex: true,
        flex_standard_fallback: false,
        id: "tier_save",
        model: "gemini-2.5-flash-lite",
        name: "省",
        provider: "Gemini",
      },
      expect.objectContaining({
        features: ["perception", "stage_cues", "agent_quick", "permission_check"],
        id: "tier_fast",
        name: "快",
        provider: "",
      }),
      expect.objectContaining({ features: ["agent_main"], id: "tier_strong", name: "强", provider: "ChatGPT" }),
    ]);

    expect(within(tierCard("tier_save")).getByDisplayValue("gemini-2.5-flash-lite")).toBeInTheDocument();
    expect(within(tierCard("tier_save")).getByRole("checkbox", { name: "省 Flex" })).toBeChecked();
    expect(within(tierCard("tier_strong")).getByRole("combobox", { name: "「强」档的服务商" })).toHaveTextContent(
      "ChatGPT",
    );
    expect(applyAndReopen().llm_secondary_models).toEqual(saved.llm_secondary_models);
  });

  it("moves features on the tier cards and in the detailed assignment, and restores the defaults", () => {
    const { applyAndReopen } = renderDialog(baseDraft);

    // On the card: send a feature to main, or pull one from another tier.
    fireEvent.click(within(tierCard("tier_save")).getByRole("button", { name: "把记忆提取改归「主」档" }));
    chooseCustomSelectOption(tierCard("tier_strong"), "把功能移到「强」档", "快速小任务（现在：快）");
    expect(featuresOf("main")).toEqual(["memory"]);
    expect(featuresOf("tier_strong")).toEqual(["agent_main", "agent_quick"]);

    // In detail: one choice of four per feature.
    const details = screen.getByRole("button", { name: /详细分配/ });
    expect(screen.queryByRole("radiogroup", { name: "屏幕感知摘要" })).toBeNull();
    fireEvent.click(details);
    expect(screen.getAllByRole("radiogroup")).toHaveLength(8);
    const perception = screen.getByRole("radiogroup", { name: "屏幕感知摘要" });
    expect(
      within(perception)
        .getAllByRole("radio")
        .map((radio) => (radio as HTMLInputElement).value),
    ).toEqual(["main", "tier_save", "tier_fast", "tier_strong"]);
    expect(within(perception).getByRole("radio", { name: "快" })).toBeChecked();
    fireEvent.click(within(perception).getByRole("radio", { name: "省" }));
    expect(featuresOf("tier_fast")).toEqual(["stage_cues", "permission_check"]);

    applyAndReopen();
    expect(featuresOf("main")).toEqual(["memory"]);
    expect(featuresOf("tier_save")).toEqual(["compact", "proactive", "perception"]);
    expect(featuresOf("tier_fast")).toEqual(["stage_cues", "permission_check"]);
    expect(featuresOf("tier_strong")).toEqual(["agent_main", "agent_quick"]);

    fireEvent.click(screen.getByRole("button", { name: "恢复默认分配" }));
    expect(featuresOf("tier_save")).toEqual(["memory", "compact", "proactive"]);
    expect(featuresOf("tier_fast")).toEqual(["perception", "stage_cues", "agent_quick", "permission_check"]);
  });

  const perFeatureModel = {
    api_key: "",
    base_url: "",
    flex: false,
    flex_standard_fallback: false,
    name: "",
    provider: "ChatGPT",
  };
  const perFeatureDraft: ApiConfig = {
    ...baseDraft,
    llm_secondary_models: [
      { ...perFeatureModel, features: ["perception", "stage_cues"], id: "route-1", model: "gpt-5-nano" },
      { ...perFeatureModel, api_key: "own", features: ["agent_quick"], id: "route-2", model: "gpt-5-mini" },
    ],
  };

  it("reads per-feature models from before the tiers and shows the one no tier took", () => {
    const { applyAndReopen } = renderDialog(perFeatureDraft);

    expect(within(tierCard("tier_fast")).getByDisplayValue("gpt-5-nano")).toBeInTheDocument();
    expect(featuresOf("tier_fast")).toEqual(["perception", "stage_cues", "agent_quick"]);
    const kept = () => screen.getByTestId("llm-routing-kept-models");
    expect(kept()).toHaveTextContent("ChatGPT · gpt-5-mini · 带单独的 Key");
    expect(kept()).toHaveTextContent("原来给快速小任务用");

    const saved = applyAndReopen();
    expect(saved.llm_secondary_models.at(-1)).toMatchObject({
      api_key: "own",
      features: [],
      id: "kept-1",
      model: "gpt-5-mini",
      provider: "ChatGPT",
    });

    // Putting it on the fast tier keeps the tier's former model instead.
    chooseCustomSelectOption(kept(), "把 ChatGPT · gpt-5-mini 用到某一档", "快");
    expect(within(tierCard("tier_fast")).getByDisplayValue("gpt-5-mini")).toBeInTheDocument();
    expect(within(tierCard("tier_fast")).getByText(/单独保存的 Key/)).toBeInTheDocument();
    expect(kept()).toHaveTextContent("ChatGPT · gpt-5-nano");
    fireEvent.click(within(kept()).getByRole("button", { name: "删除 ChatGPT · gpt-5-nano" }));
    expect(screen.queryByTestId("llm-routing-kept-models")).toBeNull();
    expect(applyAndReopen().llm_secondary_models).toHaveLength(3);
  });

  it("warns on a tier whose provider has no key", () => {
    renderDialog({
      ...baseDraft,
      llm_secondary_models: [
        { ...perFeatureModel, features: ["agent_main"], id: "tier_strong", model: "", provider: "Gemini" },
      ],
    });
    expect(within(tierCard("tier_strong")).getByText(/尚未填写 API Key/)).toBeInTheDocument();
    expect(within(tierCard("tier_save")).queryByText(/尚未填写 API Key/)).toBeNull();
  });

  it("says which features of a tier without a model follow the main chat's Flex", () => {
    const { applyAndReopen } = renderDialog({ ...baseDraft, llm_main_flex: true, llm_provider: "ChatGPT" });

    const following = /跟着主对话使用 Flex/;
    expect(within(tierCard("tier_save")).getByText(following)).toHaveTextContent("记忆提取、历史压缩 / 摘要、主动发言");
    expect(within(tierCard("tier_fast")).getByText(following)).toHaveTextContent("其中屏幕感知摘要跟着");
    expect(within(tierCard("tier_strong")).queryByText(following)).toBeNull();
    expect(within(tierCard("tier_save")).getByRole("checkbox", { name: "省 Flex" })).not.toBeChecked();

    const mainFlex = within(tierCard("main")).getByRole("checkbox", { name: "主对话 · Flex 节能模式" });
    expect(mainFlex).toBeChecked();
    fireEvent.click(mainFlex);
    expect(within(tierCard("tier_save")).queryByText(following)).toBeNull();
    expect(applyAndReopen().llm_main_flex).toBe(false);
  });

  it("shows the stage director switch on the tier holding voice cues, on by default, and saves it", () => {
    const { applyAndReopen } = renderDialog(baseDraft, "en");

    expect(screen.getAllByTestId("llm-routing-stage-director")).toHaveLength(1);
    expect(within(tierCard("tier_fast")).getByRole("checkbox", { name: "Stage director" })).toBeChecked();
    // The tier has no model: the director runs on the main chat model, and says so.
    expect(within(tierCard("tier_fast")).getByText(/uses the main chat model, one extra/)).toBeInTheDocument();
    chooseCustomSelectOption(tierCard("tier_fast"), "Provider of the Fast tier", "ChatGPT");
    expect(within(tierCard("tier_fast")).queryByText(/uses the main chat model, one extra/)).toBeNull();

    chooseCustomSelectOption(
      tierCard("tier_strong"),
      "Move a feature to the Strong tier",
      "Voice cues and motion (now: Fast)",
    );
    fireEvent.click(within(tierCard("tier_strong")).getByRole("checkbox", { name: "Stage director" }));
    expect(applyAndReopen().stage_director_enabled).toBe(false);
    expect(within(tierCard("tier_strong")).getByRole("checkbox", { name: "Stage director" })).not.toBeChecked();
  });
});
