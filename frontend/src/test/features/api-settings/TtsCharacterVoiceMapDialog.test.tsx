import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TtsCharacterVoiceMapDialog } from "../../../features/api-settings/TtsCharacterVoiceMapDialog";
import type { CharacterVoiceOption } from "../../../features/api-settings/ttsCharacterVoiceMap";
import { I18nProvider } from "../../../shared/i18n";

const SAMPLE_OPTIONS: CharacterVoiceOption[] = [
  { label: "Nanami", value: "Nanami" },
  { label: "Hoshino", value: "Hoshino" },
];

function renderDialog(overrides: Partial<Parameters<typeof TtsCharacterVoiceMapDialog>[0]> = {}) {
  const onClose = vi.fn();
  const onSave = vi.fn();
  const props: Parameters<typeof TtsCharacterVoiceMapDialog>[0] = {
    characterOptions: SAMPLE_OPTIONS,
    description: "Assign per-character voice IDs",
    fieldKey: "character_voices",
    onClose,
    onSave,
    open: true,
    title: "按角色音色映射",
    value: "",
    ...overrides,
  };

  render(
    <I18nProvider language="zh_CN">
      <TtsCharacterVoiceMapDialog {...props} />
    </I18nProvider>,
  );

  return { onClose, onSave };
}

describe("TtsCharacterVoiceMapDialog", () => {
  afterEach(() => {
    cleanup();
  });

  it("lets users pick characters from dropdowns, add rows, avoid duplicates, and save", () => {
    const { onClose, onSave } = renderDialog();

    fireEvent.click(screen.getByRole("combobox", { name: "角色 1" }));
    fireEvent.click(screen.getByRole("option", { name: "Nanami" }));
    fireEvent.change(screen.getByLabelText("音色 ID 1"), {
      target: { value: "FunAudioLLM/CosyVoice2-0.5B:claire" },
    });

    fireEvent.click(screen.getByRole("button", { name: "新增一行" }));
    fireEvent.click(screen.getByRole("combobox", { name: "角色 2" }));
    expect(screen.getByRole("option", { name: "Nanami" })).toBeDisabled();
    fireEvent.click(screen.getByRole("option", { name: "Hoshino" }));
    fireEvent.change(screen.getByLabelText("音色 ID 2"), { target: { value: "voice-hoshino" } });

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(onSave).toHaveBeenCalledWith("Nanami=FunAudioLLM/CosyVoice2-0.5B:claire\nHoshino=voice-hoshino");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("supports switching between custom character input and character list", () => {
    const { onSave } = renderDialog();

    fireEvent.click(screen.getByRole("combobox", { name: "角色 1" }));
    fireEvent.click(screen.getByRole("option", { name: "手动输入角色名…" }));

    const customInput = screen.getByLabelText("角色 1");
    expect(customInput).toHaveAttribute("placeholder", "输入角色名称");
    fireEvent.change(customInput, { target: { value: "Guest" } });
    fireEvent.change(screen.getByLabelText("音色 ID 1"), { target: { value: "guest-voice" } });

    fireEvent.click(screen.getByRole("button", { name: "切换为下拉选择角色" }));
    expect(screen.getByRole("combobox", { name: "角色 1" })).toHaveTextContent("Guest");

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(onSave).toHaveBeenCalledWith("Guest=guest-voice");
  });

  it("blocks incomplete or duplicate rows and reports alerts", () => {
    const { onClose, onSave } = renderDialog({ value: '{"Nanami": "v1"}' });

    fireEvent.click(screen.getByRole("button", { name: "新增一行" }));
    fireEvent.click(screen.getByRole("combobox", { name: "角色 2" }));
    fireEvent.click(screen.getByRole("option", { name: "Hoshino" }));

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(screen.getByRole("alert")).toHaveTextContent("请为每一行同时选择角色并填写音色 ID");
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("音色 ID 2"), { target: { value: "v2" } });
    fireEvent.click(screen.getByRole("combobox", { name: "角色 2" }));
    fireEvent.click(screen.getByRole("option", { name: "手动输入角色名…" }));
    fireEvent.change(screen.getByLabelText("角色 2"), { target: { value: "nanami" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(screen.getByRole("alert")).toHaveTextContent("存在重复的角色映射");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("clears mapping when deleting all rows and discards edits on cancel", () => {
    const first = renderDialog({
      fieldKey: "character_reference_ids",
      title: "按角色映射的参考音色 ID",
      value: "LegacyChar=ref-99",
    });

    expect(screen.getByRole("combobox", { name: "角色 1" })).toHaveTextContent("LegacyChar");
    expect(screen.getByLabelText("参考音色 ID 1")).toHaveValue("ref-99");

    fireEvent.click(screen.getByRole("button", { name: "删除行 1" }));
    expect(screen.getByText(/暂无角色音色映射/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(first.onSave).toHaveBeenCalledWith("");

    cleanup();
    const onClose = vi.fn();
    const onSave = vi.fn();
    const { rerender } = render(
      <I18nProvider language="zh_CN">
        <TtsCharacterVoiceMapDialog
          characterOptions={SAMPLE_OPTIONS}
          fieldKey="character_voices"
          onClose={onClose}
          onSave={onSave}
          open={true}
          title="按角色音色映射"
          value="Nanami=v-original"
        />
      </I18nProvider>,
    );

    fireEvent.change(screen.getByLabelText("音色 ID 1"), { target: { value: "v-edited" } });
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onSave).not.toHaveBeenCalled();

    rerender(
      <I18nProvider language="zh_CN">
        <TtsCharacterVoiceMapDialog
          characterOptions={SAMPLE_OPTIONS}
          fieldKey="character_voices"
          onClose={onClose}
          onSave={onSave}
          open={false}
          title="按角色音色映射"
          value="Nanami=v-original"
        />
      </I18nProvider>,
    );
    rerender(
      <I18nProvider language="zh_CN">
        <TtsCharacterVoiceMapDialog
          characterOptions={SAMPLE_OPTIONS}
          fieldKey="character_voices"
          onClose={onClose}
          onSave={onSave}
          open={true}
          title="按角色音色映射"
          value="Nanami=v-original"
        />
      </I18nProvider>,
    );

    expect(screen.getByLabelText("音色 ID 1")).toHaveValue("v-original");
  });
});
