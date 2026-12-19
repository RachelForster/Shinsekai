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

  it("reuses existing providers without duplicate key inputs, adds a new provider, and applies batch + per-feature routing", () => {
    const onApply = vi.fn();
    const onClose = vi.fn();

    render(
      <I18nProvider language="zh_CN">
        <ToastProvider>
          <LlmFeatureRoutingDialog
            disabled={false}
            draft={baseDraft}
            onApply={onApply}
            onClose={onClose}
            open
            providerOptions={providerOptions}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const dialog = screen.getByTestId("llm-feature-routing-dialog");
    // No duplicate API Key / Base URL fields on feature rows until user explicitly opens Add Provider.
    expect(within(dialog).queryByPlaceholderText("填写该服务商的 API Key")).toBeNull();

    // Add Gemini once via the Add Provider drawer (auto-preselects first unconfigured provider: Gemini).
    fireEvent.click(within(dialog).getByRole("button", { name: "添加服务商" }));
    const drawer = screen.getByTestId("llm-add-provider-drawer");
    expect(within(drawer).getByRole("combobox")).toHaveTextContent("Gemini");
    fireEvent.change(within(drawer).getByPlaceholderText("填写该服务商的 API Key"), {
      target: { value: "AIza-gemini-key" },
    });
    fireEvent.click(within(drawer).getByRole("button", { name: "添加" }));

    // Batch-apply Gemini to every feature in one click.
    fireEvent.click(within(dialog).getByRole("button", { name: "应用到全部功能" }));

    // Customize memory model + Flex.
    const memoryCard = dialog.querySelector('[data-feature="memory"]') as HTMLElement;
    fireEvent.change(within(memoryCard).getByPlaceholderText(/默认：/), { target: { value: "gemini-2.5-flash-lite" } });
    fireEvent.click(within(memoryCard).getByRole("checkbox", { name: "记忆提取 Flex" }));

    // Set compact to existing ChatGPT (zero API key input).
    const compactCard = dialog.querySelector('[data-feature="compact"]') as HTMLElement;
    chooseCustomSelectOption(compactCard, "历史压缩 / 摘要", "ChatGPT");

    // Set proactive back to following main chat.
    const proactiveCard = dialog.querySelector('[data-feature="proactive"]') as HTMLElement;
    chooseCustomSelectOption(proactiveCard, "主动发言（心跳 / 感知主动提问）", "跟随主对话（Deepseek）");

    fireEvent.click(screen.getByRole("button", { name: "应用" }));

    expect(onApply).toHaveBeenCalledTimes(1);
    const patch = onApply.mock.calls[0][0];
    expect(patch.llm_api_key).toMatchObject({ ChatGPT: "sk-openai-saved", Gemini: "AIza-gemini-key" });
    expect(patch.llm_secondary_models).toEqual([
      {
        api_key: "",
        base_url: "",
        features: ["memory"],
        flex: true,
        flex_standard_fallback: false,
        id: "route-1",
        model: "gemini-2.5-flash-lite",
        name: "",
        provider: "Gemini",
      },
      {
        api_key: "",
        base_url: "",
        features: ["compact"],
        flex: false,
        flex_standard_fallback: false,
        id: "route-2",
        model: "",
        name: "",
        provider: "ChatGPT",
      },
      {
        api_key: "",
        base_url: "",
        features: ["perception", "stage_cues", "agent_main", "agent_quick"],
        flex: false,
        flex_standard_fallback: false,
        id: "route-3",
        model: "",
        name: "",
        provider: "Gemini",
      },
    ]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("preserves hand-authored custom credentials and names when re-opening and applying", () => {
    const onApply = vi.fn();
    const customEntry = {
      api_key: "sk-dedicated-memory",
      base_url: "https://dedicated.example/v1",
      features: ["memory"],
      flex: false,
      flex_standard_fallback: false,
      id: "dedicated-mem",
      model: "gpt-4o-mini",
      name: "Dedicated Memory",
      provider: "ChatGPT",
    };

    render(
      <I18nProvider language="zh_CN">
        <ToastProvider>
          <LlmFeatureRoutingDialog
            disabled={false}
            draft={{ ...baseDraft, llm_secondary_models: [customEntry] }}
            onApply={onApply}
            onClose={vi.fn()}
            open
            providerOptions={providerOptions}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const dialog = screen.getByTestId("llm-feature-routing-dialog");
    const compactCard = dialog.querySelector('[data-feature="compact"]') as HTMLElement;
    chooseCustomSelectOption(compactCard, "历史压缩 / 摘要", "Ollama");

    fireEvent.click(screen.getByRole("button", { name: "应用" }));

    expect(onApply).toHaveBeenCalledTimes(1);
    const saved = onApply.mock.calls[0][0].llm_secondary_models;
    expect(saved).toContainEqual(customEntry);
  });

  it("offers the task execution and quick task slots, off the main chat's Flex, and saves them", () => {
    const onApply = vi.fn();
    render(
      <I18nProvider language="zh_CN">
        <ToastProvider>
          <LlmFeatureRoutingDialog
            disabled={false}
            draft={{ ...baseDraft, llm_main_flex: true, llm_provider: "ChatGPT" }}
            onApply={onApply}
            onClose={vi.fn()}
            open
            providerOptions={providerOptions}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const dialog = screen.getByTestId("llm-feature-routing-dialog");
    const mainCard = dialog.querySelector('[data-feature="agent_main"]') as HTMLElement;
    const quickCard = dialog.querySelector('[data-feature="agent_quick"]') as HTMLElement;
    expect(within(mainCard).getByText("执行任务")).toBeInTheDocument();
    expect(within(quickCard).getByText("快速小任务")).toBeInTheDocument();
    expect(within(mainCard).getByRole("checkbox", { name: "执行任务 Flex" })).not.toBeChecked();
    expect(within(quickCard).getByRole("checkbox", { name: "快速小任务 Flex" })).not.toBeChecked();

    chooseCustomSelectOption(quickCard, "快速小任务", "Deepseek");
    fireEvent.click(screen.getByRole("button", { name: "应用" }));

    expect(onApply.mock.calls[0][0].llm_secondary_models).toEqual([
      expect.objectContaining({ features: ["agent_quick"], flex: false, provider: "Deepseek" }),
    ]);
  });
});
