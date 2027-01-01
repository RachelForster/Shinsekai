import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ApiConfig } from "../../../entities/config/types";
import { TtsSetupSection } from "../../../features/api-settings/TtsSetupSection";
import { I18nProvider } from "../../../shared/i18n";
import { sampleConfig } from "../../../shared/platform/sampleData";

function makeDraft(overrides: Partial<ApiConfig> = {}): ApiConfig {
  return {
    ...structuredClone(sampleConfig.api_config),
    llm_api_key: { Deepseek: "sk-ds", 硅基流动: "sk-sf-llm" },
    llm_model: { Deepseek: "deepseek-chat" },
    tts_provider: "siliconflow-tts",
    ...overrides,
  };
}

describe("TtsSetupSection", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows DeepSeek billing and fixed voices while keeping advanced settings collapsed", () => {
    const draft = makeDraft({ tts_provider: "deepseek-tts" });
    const catalog = sampleConfig.adapter_catalog!;
    const schema = catalog.tts.find((option) => option.value === draft.tts_provider)!.schema!;
    const onChange = vi.fn();
    render(
      <I18nProvider language="zh_CN">
        <TtsSetupSection
          catalog={catalog}
          desktopOnlyHidden={false}
          disabled={false}
          draft={draft}
          errors={{}}
          extraSchema={schema}
          extraValues={{}}
          onAdapterExtraChange={onChange}
          onChange={vi.fn()}
        />
      </I18nProvider>,
    );
    expect(screen.getByText(/DeepSeek，按字符计费/)).toBeInTheDocument();
    expect(schema.model).toBeUndefined();
    expect(screen.getByText("过滤 Markdown 标记").closest("details")?.open).toBe(false);
    fireEvent.click(screen.getByRole("combobox", { name: "默认音色" }));
    fireEvent.click(screen.getByRole("option", { name: /暗潮/ }));
    expect(onChange).toHaveBeenCalledWith("voice", "tide");
    fireEvent.click(screen.getByRole("button", { name: /编辑/ }));
    fireEvent.click(screen.getByRole("combobox", { name: /音色 ID 1/ }));
    fireEvent.click(screen.getByRole("option", { name: /暗潮/ }));
    fireEvent.change(screen.getByPlaceholderText("输入角色名称"), { target: { value: "Alice" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(onChange).toHaveBeenCalledWith("character_voices", "Alice=tide");
  });

  it("renders three mode choices on desktop and triggers local bundle dialog only in local mode", () => {
    const onChange = vi.fn();
    const onOpenBundleDialog = vi.fn();
    const draft = makeDraft({ tts_provider: "genie-tts", gpt_sovits_url: "http://127.0.0.1:9880" });

    render(
      <I18nProvider language="zh_CN">
        <TtsSetupSection
          catalog={sampleConfig.adapter_catalog}
          desktopOnlyHidden={false}
          disabled={false}
          draft={draft}
          errors={{}}
          extraSchema={{}}
          extraValues={{}}
          onAdapterExtraChange={vi.fn()}
          onChange={onChange}
          onOpenBundleDialog={onOpenBundleDialog}
        />
      </I18nProvider>,
    );

    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(screen.getByRole("radio", { name: /云端 API/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /本地 \/ 自建服务/ })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: "选择整合包" }));
    expect(onOpenBundleDialog).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("radio", { name: /关闭语音/ }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ tts_provider: "none" }));
  });

  it("hides local deployment card on mobile and displays LLM key reuse + collapsed advanced cloud controls", () => {
    const draft = makeDraft({
      tts_provider: "siliconflow-tts",
      tts_extra_configs: { "siliconflow-tts": { api_key: "", reuse_llm_key: true } },
    });
    const schema = sampleConfig.adapter_catalog?.tts.find((item) => item.value === "siliconflow-tts")?.schema ?? {};

    render(
      <I18nProvider language="zh_CN">
        <TtsSetupSection
          catalog={sampleConfig.adapter_catalog}
          desktopOnlyHidden={true}
          disabled={false}
          draft={draft}
          errors={{}}
          extraSchema={schema}
          extraValues={draft.tts_extra_configs["siliconflow-tts"] ?? {}}
          onAdapterExtraChange={vi.fn()}
          onChange={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(screen.queryByRole("radio", { name: /本地 \/ 自建服务/ })).not.toBeInTheDocument();
    expect(screen.getByText("支持免部署云端语音接口，无需本地显卡或电脑本地语音服务。")).toBeInTheDocument();
    expect(screen.queryByText(/以及电脑本地部署服务/)).not.toBeInTheDocument();
    expect(screen.getByText(/自动复用已配置的「硅基流动」API Key/)).toBeInTheDocument();
    expect(screen.getByText(/云端 TTS 无需安装本地语音包/)).toBeInTheDocument();
    expect(screen.queryByText(/DeepSeek，按字符计费/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("combobox", { name: "TTS 服务商" }));
    const optionTexts = screen.getAllByRole("option").map((node) => node.textContent ?? "");
    expect(optionTexts.some((text) => text.includes("SiliconFlow") || text.includes("硅基流动"))).toBe(true);
    expect(optionTexts).not.toContain("GPT-SoVITS");
    expect(optionTexts.some((text) => /Genie|Index|Fish Audio.*(GGUF|Local|本机)|Qwen3/i.test(text))).toBe(false);
    fireEvent.click(screen.getByRole("combobox", { name: "TTS 服务商" }));

    // Primary voice/model visible right away; base_url stays inside collapsed advanced section.
    expect(screen.getByLabelText("默认音色")).toBeInTheDocument();
    const advancedDetails = screen.getByText("高级语音与分句设置").closest("details")!;
    expect(advancedDetails.open).toBe(false);
    fireEvent.click(screen.getByText("高级语音与分句设置"));
    expect(advancedDetails.open).toBe(true);
    expect(screen.getByLabelText("API Base URL")).toBeInTheDocument();
  });

  it("renders Fish Audio Cloud labels without parentheses and puts explanations inside tooltips", () => {
    const onAdapterExtraChange = vi.fn();
    const draft = makeDraft({
      tts_provider: "fish-audio-cloud",
      tts_extra_configs: { "fish-audio-cloud": { api_key: "sk-fish", model: "s2-pro" } },
    });
    const schema = sampleConfig.adapter_catalog?.tts.find((item) => item.value === "fish-audio-cloud")?.schema ?? {};

    const { container } = render(
      <I18nProvider language="zh_CN">
        <TtsSetupSection
          catalog={sampleConfig.adapter_catalog}
          characters={sampleConfig.characters}
          desktopOnlyHidden={false}
          disabled={false}
          draft={draft}
          errors={{}}
          extraSchema={schema}
          extraValues={draft.tts_extra_configs["fish-audio-cloud"] ?? {}}
          onAdapterExtraChange={onAdapterExtraChange}
          onChange={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(screen.getByLabelText("Fish Audio 模型")).toBeInTheDocument();
    expect(screen.getByLabelText("默认参考音色 ID")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "按角色映射的参考音色 ID" })).toBeInTheDocument();

    const tooltips = Array.from(container.querySelectorAll('[role="tooltip"]')).map((node) => node.textContent ?? "");
    expect(tooltips.some((text) => text.includes("s2-pro"))).toBe(true);
    expect(tooltips.some((text) => text.includes("参考音频"))).toBe(true);
    expect(tooltips.some((text) => text.includes("表格弹窗"))).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    fireEvent.click(screen.getByRole("combobox", { name: "角色 1" }));
    fireEvent.click(screen.getByRole("option", { name: "Nanami" }));
    fireEvent.change(screen.getByLabelText("参考音色 ID 1"), { target: { value: "fish-nanami-id" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(onAdapterExtraChange).toHaveBeenCalledWith("character_reference_ids", "Nanami=fish-nanami-id");

    const advancedDetails = screen.getByText("高级语音与分句设置").closest("details")!;
    fireEvent.click(screen.getByText("高级语音与分句设置"));
    expect(advancedDetails.open).toBe(true);
    expect(screen.getByLabelText("请求超时")).toBeInTheDocument();
    const advancedTooltips = Array.from(advancedDetails.querySelectorAll('[role="tooltip"]')).map(
      (node) => node.textContent ?? "",
    );
    expect(advancedTooltips.some((text) => text.includes("normal"))).toBe(true);
    expect(advancedTooltips.some((text) => text.includes("超时"))).toBe(true);
  });

  it("renders local URL and work path hints as tooltips and isolates settings per local adapter", () => {
    function Harness() {
      const [draft, setDraft] = useState<ApiConfig>(() =>
        makeDraft({
          gpt_sovits_api_path: "D:/GPT-SoVITS",
          gpt_sovits_url: "http://127.0.0.1:19880",
          tts_provider: "gpt-sovits",
          tts_server_urls: { "gpt-sovits": "http://127.0.0.1:19880" },
          tts_work_paths: { "gpt-sovits": "D:/GPT-SoVITS" },
        }),
      );
      return (
        <I18nProvider language="zh_CN">
          <TtsSetupSection
            catalog={sampleConfig.adapter_catalog}
            desktopOnlyHidden={false}
            disabled={false}
            draft={draft}
            errors={{}}
            extraSchema={{}}
            extraValues={{}}
            onAdapterExtraChange={vi.fn()}
            onChange={setDraft}
          />
        </I18nProvider>
      );
    }

    render(<Harness />);

    const urlInput = screen.getByLabelText("GPT-SoVITS 服务 URL");
    const pathInput = screen.getByLabelText("GPT-SoVITS 服务启动路径");
    expect(urlInput).toHaveAttribute("aria-describedby", "tts-server-url-help");
    expect(pathInput).toHaveAttribute("aria-describedby", "tts-work-path-help");
    expect(document.getElementById("tts-server-url-help")).toHaveAttribute("role", "tooltip");
    expect(document.getElementById("tts-work-path-help")).toHaveAttribute("role", "tooltip");

    fireEvent.click(screen.getByRole("combobox", { name: "TTS 服务商" }));
    fireEvent.click(screen.getByRole("option", { name: /Genie TTS/ }));
    expect(screen.getByLabelText("Genie TTS 服务 URL")).toHaveValue("http://127.0.0.1:9880");
    expect(screen.getByLabelText("Genie TTS 服务启动路径")).toHaveValue("");

    fireEvent.change(screen.getByLabelText("Genie TTS 服务 URL"), {
      target: { value: "http://127.0.0.1:29880" },
    });
    fireEvent.change(screen.getByLabelText("Genie TTS 服务启动路径"), {
      target: { value: "D:/GenieTTS" },
    });

    // Switch to Cloud and back to Local: last selected local adapter and its settings are restored.
    fireEvent.click(screen.getByRole("radio", { name: /云端 API/ }));
    expect(screen.queryByLabelText("Genie TTS 服务 URL")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: /本地 \/ 自建服务/ }));
    expect(screen.getByLabelText("Genie TTS 服务 URL")).toHaveValue("http://127.0.0.1:29880");
    expect(screen.getByLabelText("Genie TTS 服务启动路径")).toHaveValue("D:/GenieTTS");

    // Switch back to GPT-SoVITS: original URL and directory are preserved intact.
    fireEvent.click(screen.getByRole("combobox", { name: "TTS 服务商" }));
    fireEvent.click(screen.getByRole("option", { name: /^GPT[- ]?SoVITS/i }));
    expect(screen.getByLabelText("GPT-SoVITS 服务 URL")).toHaveValue("http://127.0.0.1:19880");
    expect(screen.getByLabelText("GPT-SoVITS 服务启动路径")).toHaveValue("D:/GPT-SoVITS");
  });

  it("omits local directory picker for kaggle-gpt-sovits while keeping URL input visible", () => {
    const draft = makeDraft({
      tts_provider: "kaggle-gpt-sovits",
      gpt_sovits_url: "https://kaggle.example",
    });

    render(
      <I18nProvider language="zh_CN">
        <TtsSetupSection
          catalog={sampleConfig.adapter_catalog}
          desktopOnlyHidden={false}
          disabled={false}
          draft={draft}
          errors={{}}
          extraSchema={{}}
          extraValues={{}}
          onAdapterExtraChange={vi.fn()}
          onChange={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(screen.getByLabelText("Kaggle Notebook 服务 URL")).toBeInTheDocument();
    expect(screen.queryByLabelText("Kaggle GPT-SoVITS 本地路径")).not.toBeInTheDocument();
  });

  it("omits missing API key warning banner for keyless loopback openai-tts endpoints", () => {
    const draft = makeDraft({
      tts_extra_configs: {
        "openai-tts": {
          api_key: "",
          base_url: "http://127.0.0.1:8880/v1",
          reuse_llm_key: false,
        },
      },
      tts_provider: "openai-tts",
    });
    const schema = sampleConfig.adapter_catalog?.tts.find((item) => item.value === "openai-tts")?.schema ?? {};

    render(
      <I18nProvider language="zh_CN">
        <TtsSetupSection
          catalog={sampleConfig.adapter_catalog}
          desktopOnlyHidden={false}
          disabled={false}
          draft={draft}
          errors={{}}
          extraSchema={schema}
          extraValues={draft.tts_extra_configs["openai-tts"] ?? {}}
          onAdapterExtraChange={vi.fn()}
          onChange={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(screen.queryByText(/未配置 API Key|请先填写|requires an API key/i)).not.toBeInTheDocument();
  });

  it("opens table modal editor for character_voices and displays summary chips", () => {
    const extraCharacters = [
      ...sampleConfig.characters,
      { ...structuredClone(sampleConfig.characters[0]), name: "Hoshino" },
    ];
    const schema = sampleConfig.adapter_catalog?.tts.find((item) => item.value === "siliconflow-tts")?.schema ?? {};

    function VoiceMapHarness() {
      const [extraValues, setExtraValues] = useState<Record<string, unknown>>({
        character_voices: "Nanami=FunAudioLLM/CosyVoice2-0.5B:claire",
      });
      const draft = makeDraft({
        tts_extra_configs: { "siliconflow-tts": extraValues },
        tts_provider: "siliconflow-tts",
      });
      return (
        <I18nProvider language="zh_CN">
          <TtsSetupSection
            catalog={sampleConfig.adapter_catalog}
            characters={extraCharacters}
            desktopOnlyHidden={false}
            disabled={false}
            draft={draft}
            errors={{}}
            extraSchema={schema}
            extraValues={extraValues}
            onAdapterExtraChange={(key, value) => setExtraValues((prev) => ({ ...prev, [key]: value }))}
            onChange={vi.fn()}
          />
        </I18nProvider>
      );
    }

    render(<VoiceMapHarness />);

    expect(screen.getByText("已配置 1 个角色")).toBeInTheDocument();
    expect(screen.getByText("Nanami")).toBeInTheDocument();
    expect(screen.getByText("FunAudioLLM/CosyVoice2-0.5B:claire")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    fireEvent.click(screen.getByRole("button", { name: "新增一行" }));
    fireEvent.click(screen.getByRole("combobox", { name: "角色 2" }));
    fireEvent.click(screen.getByRole("option", { name: "Hoshino" }));
    fireEvent.change(screen.getByLabelText("音色 ID 2"), { target: { value: "speech:hoshino" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(screen.getByText("已配置 2 个角色")).toBeInTheDocument();
    expect(screen.getByText("Hoshino")).toBeInTheDocument();
    expect(screen.getByText("speech:hoshino")).toBeInTheDocument();
  });

  it("renders table modal editor for fish-audio-local character_reference_ids too", () => {
    const onAdapterExtraChange = vi.fn();
    const schema = sampleConfig.adapter_catalog?.tts.find((item) => item.value === "fish-audio-local")?.schema ?? {};
    const draft = makeDraft({
      gpt_sovits_url: "http://127.0.0.1:8080",
      tts_provider: "fish-audio-local",
    });

    render(
      <I18nProvider language="zh_CN">
        <TtsSetupSection
          catalog={sampleConfig.adapter_catalog}
          characters={sampleConfig.characters}
          desktopOnlyHidden={false}
          disabled={false}
          draft={draft}
          errors={{}}
          extraSchema={schema}
          extraValues={{}}
          onAdapterExtraChange={onAdapterExtraChange}
          onChange={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(screen.getByRole("group", { name: "按角色映射的参考音色 ID" })).toBeInTheDocument();
    expect(screen.getByText("未配置（默认使用上方默认音色）")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    fireEvent.click(screen.getByRole("combobox", { name: "角色 1" }));
    fireEvent.click(screen.getByRole("option", { name: "Nanami" }));
    fireEvent.change(screen.getByLabelText("参考音色 ID 1"), { target: { value: "local-ref-1" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(onAdapterExtraChange).toHaveBeenCalledWith("character_reference_ids", "Nanami=local-ref-1");
  });

  it("exposes cosyvoice and kaggle-gpt-sovits under mobile cloud mode with Kaggle URL and no local path", () => {
    const kaggleExtraSchema = {
      remote_ref_audio_path: {
        default: "/kaggle/working/ref.wav",
        label: "Kaggle Reference Audio Path",
        labelKey: "ops.api.tts.kaggle.extra.remoteRefAudioPath",
        type: "str" as const,
      },
    };
    const baseCatalog = sampleConfig.adapter_catalog!;
    const mobileCatalog = {
      ...baseCatalog,
      tts: [
        ...baseCatalog.tts.filter((option) => option.value !== "kaggle-gpt-sovits"),
        { label: "Kaggle GPT-SoVITS", schema: kaggleExtraSchema, value: "kaggle-gpt-sovits" },
      ],
    };
    const draft = makeDraft({
      gpt_sovits_api_path: "",
      gpt_sovits_url: "https://kaggle.example",
      tts_provider: "kaggle-gpt-sovits",
    });

    render(
      <I18nProvider language="zh_CN">
        <TtsSetupSection
          catalog={mobileCatalog}
          desktopOnlyHidden={true}
          disabled={false}
          draft={draft}
          errors={{}}
          extraSchema={kaggleExtraSchema}
          extraValues={{}}
          onAdapterExtraChange={vi.fn()}
          onChange={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(screen.getByRole("radio", { name: /云端 API/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByRole("radio", { name: /本地 \/ 自建服务/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("combobox", { name: "TTS 服务商" }));
    const optionTexts = screen.getAllByRole("option").map((node) => node.textContent ?? "");
    expect(optionTexts).toContain("CosyVoice (兼容旧版)");
    expect(optionTexts).toContain("Kaggle GPT-SoVITS (远程服务)");
    expect(optionTexts).not.toContain("GPT-SoVITS");
    expect(optionTexts).not.toContain("Genie TTS");
    fireEvent.click(screen.getByRole("combobox", { name: "TTS 服务商" }));

    expect(screen.getByText("Kaggle 模式通过远端 Notebook 暴露的地址提供语音，无需填写本机目录。")).toBeInTheDocument();
    expect(screen.getByLabelText("Kaggle Notebook 服务 URL")).toHaveValue("https://kaggle.example");
    expect(screen.getByLabelText("远端服务器参考音频路径（可选）")).toBeInTheDocument();
    expect(screen.queryByLabelText("Kaggle GPT-SoVITS 本地路径")).not.toBeInTheDocument();
  });
});
