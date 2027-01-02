import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AdapterExtraForm } from "../../../features/api-settings/AdapterExtraForm";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";

function renderForm(overrides: Partial<Parameters<typeof AdapterExtraForm>[0]> = {}) {
  const props: Parameters<typeof AdapterExtraForm>[0] = {
    onChange: vi.fn(),
    schema: {
      reasoning_effort: { choices: ["low", "medium", "high"], default: "medium", label: "Reasoning effort" },
      temperature: { default: 0.6, label: "Temperature", max: 2, min: 0, step: 0.1, type: "float" },
      thinking_enabled: { default: true, label: "Thinking", type: "bool" },
    },
    values: { reasoning_effort: "medium", temperature: 0.6, thinking_enabled: true },
    ...overrides,
  };

  const result = render(
    <I18nProvider language="en">
      <AdapterExtraForm {...props} />
    </I18nProvider>,
  );

  return { props, ...result };
}

describe("AdapterExtraForm", () => {
  it("routes schema field changes through the changed adapter key", () => {
    const { props } = renderForm();

    fireEvent.change(screen.getByLabelText("Temperature"), { target: { value: "0.9" } });
    expect(props.onChange).toHaveBeenCalledWith("temperature", 0.9);

    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(screen.getByRole("option", { name: "high" }));
    expect(props.onChange).toHaveBeenCalledWith("reasoning_effort", "high");
  });

  it("disables thinking controls when the selected model cannot use them", () => {
    renderForm({ modelUnsupportedThinking: true });

    expect(screen.getByRole("checkbox")).toBeDisabled();
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(screen.getByRole("combobox")).toBeDisabled();
  });

  it("translates known labelKey entries across locales and falls back to label otherwise", () => {
    const schema = {
      base_url: {
        default: "https://api.fish.audio",
        label: "Fallback URL",
        labelKey: "ops.api.tts.fishAudio.extra.baseUrl",
      },
      enable_inline_tags: {
        default: true,
        label: "Fallback Inline",
        labelKey: "ops.api.tts.fishAudio.extra.enableInlineTags",
        type: "bool",
      },
      enable_voice_instruction: {
        default: false,
        label: "Fallback Instruct",
        labelKey: "ops.api.tts.qwen3Gguf.extra.enableVoiceInstruction",
        type: "bool",
      },
      custom: { default: "", label: "Plugin Custom Option", labelKey: "unknown.plugin.field" },
    };

    const { rerender } = render(
      <I18nProvider language="zh_CN">
        <AdapterExtraForm onChange={vi.fn()} schema={schema} values={{}} />
      </I18nProvider>,
    );
    expect(screen.getByLabelText("Fish Audio API / 本地服务地址")).toBeInTheDocument();
    expect(screen.getByLabelText("启用行内语音标签")).toBeInTheDocument();
    expect(screen.getByLabelText("启用自然语言语音指导（需服务端支持）")).toBeInTheDocument();
    expect(screen.getByLabelText("Plugin Custom Option")).toBeInTheDocument();

    rerender(
      <I18nProvider language="ja">
        <AdapterExtraForm onChange={vi.fn()} schema={schema} values={{}} />
      </I18nProvider>,
    );
    expect(screen.getByLabelText("Fish Audio API / ローカルサーバー URL")).toBeInTheDocument();
    expect(screen.getByLabelText("インライン音声タグを有効化")).toBeInTheDocument();
    expect(screen.getByLabelText("自然言語による発話指示を有効化（サーバー対応が必要）")).toBeInTheDocument();
    expect(screen.getByLabelText("Plugin Custom Option")).toBeInTheDocument();
  });

  it("shows only the cue style for Doubao, with translated choices and no two-step or motion switches", () => {
    const schema = {
      voice: { default: "", label: "Voice", type: "str" },
      emotion_cue_style: {
        choiceLabelKeys: {
          inline_tags: "api.tts.cloud.extra.emotionCueStyle.inline_tags",
          off: "api.tts.cloud.extra.emotionCueStyle.off",
          voice_instruction: "api.tts.cloud.extra.emotionCueStyle.voice_instruction",
        },
        choices: ["inline_tags", "voice_instruction", "off"],
        default: "inline_tags",
        label: "Style",
        labelKey: "api.tts.cloud.extra.emotionCueStyle",
        type: "str",
      },
    };
    const onChange = vi.fn();
    render(
      <I18nProvider language="zh_CN">
        <AdapterExtraForm onChange={onChange} schema={schema} values={{}} />
      </I18nProvider>,
    );

    const rows = Array.from(document.querySelectorAll(".field-row"));
    expect(rows.map((row) => row.querySelector("label")?.textContent)).toEqual(["Voice", "情感描写方式"]);
    expect(screen.queryByText("情感演出分两步生成")).not.toBeInTheDocument();
    expect(screen.queryByText("补充立绘动作（震动、点头、跳起等）")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("combobox"));
    expect(
      screen.getByRole("option", { name: "豆包情感标记（如 [sighs]、[happy]，插在句中，一次合成）" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "不使用" }));
    expect(onChange).toHaveBeenCalledWith("emotion_cue_style", "off");
  });

  it("offers only the cue styles the model can use and shows 3.0 settings under Advanced", () => {
    const schema = {
      model: { default: "seed-tts-2.0", label: "Model", type: "str" },
      emotion_cue_style: {
        choiceWhen: {
          inline_tags: { field: "model", notPrefixes: ["seed-icl"] },
          tone_segments: { field: "model", prefixes: ["seed-icl"] },
          voice_instruction: { field: "model", notPrefixes: ["seed-icl", "seed-tts-3"] },
        },
        choices: ["inline_tags", "tone_segments", "voice_instruction", "off"],
        default: "inline_tags",
        label: "Style",
        type: "str",
      },
      tts3_similarity_boost: {
        default: true,
        label: "Closer to the original voice",
        section: "advanced",
        type: "bool",
        visibleWhen: { field: "model", prefixes: ["seed-tts-3"] },
      },
    };
    const optionsFor = (model: string, style: string) => {
      const { unmount } = render(
        <I18nProvider language="en">
          <AdapterExtraForm onChange={vi.fn()} schema={schema} values={{ emotion_cue_style: style, model }} />
        </I18nProvider>,
      );
      const combobox = screen.getByRole("combobox");
      const shown = combobox.textContent;
      fireEvent.click(combobox);
      const names = screen.getAllByRole("option").map((option) => option.textContent);
      const advanced = document.querySelector(".api-extra-advanced") !== null;
      unmount();
      return { advanced, names, shown };
    };

    // A cloned 2.0 voice: a saved voice instruction shows as the tone spans used in its place.
    expect(optionsFor("seed-icl-2.0", "voice_instruction")).toEqual({
      advanced: false,
      names: ["tone_segments", "off"],
      shown: "tone_segments",
    });
    expect(optionsFor("seed-tts-3.0", "inline_tags")).toEqual({
      advanced: true,
      names: ["inline_tags", "off"],
      shown: "inline_tags",
    });
    expect(optionsFor("seed-tts-2.0", "voice_instruction").names).toEqual(["inline_tags", "voice_instruction", "off"]);
  });

  it("follows values of fields another form draws, and leaves out hidden fields without dropping their value", () => {
    const schema = {
      model: { default: "seed-tts-2.0", label: "Model", type: "str" },
      only_on_3: {
        default: "",
        label: "Only on 3.0",
        type: "str",
        visibleWhen: { field: "model", prefixes: ["doubao-seed-tts-3"] },
      },
    };
    const onChange = vi.fn();
    const { rerender } = renderForm({
      hiddenKeys: ["model"],
      onChange,
      schema,
      values: { model: "doubao-seed-tts-3.0" },
    });

    expect(screen.queryByLabelText("Model")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Only on 3.0"), { target: { value: "x" } });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("only_on_3", "x");

    // The advanced form gets only its own fields; the model comes with the values.
    rerender(
      <I18nProvider language="en">
        <AdapterExtraForm
          onChange={onChange}
          schema={{ only_on_3: schema.only_on_3 }}
          values={{ model: "seed-icl-2.0" }}
        />
      </I18nProvider>,
    );
    expect(screen.queryByLabelText("Only on 3.0")).not.toBeInTheDocument();
    rerender(
      <I18nProvider language="en">
        <AdapterExtraForm
          onChange={onChange}
          schema={{ only_on_3: schema.only_on_3 }}
          values={{ model: "doubao-seed-tts-3.0" }}
        />
      </I18nProvider>,
    );
    expect(screen.getByLabelText("Only on 3.0")).toBeInTheDocument();
  });
});
