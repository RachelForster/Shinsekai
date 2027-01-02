import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ApiConfig } from "../../../entities/config/types";
import { PerceptionAdvancedFields } from "../../../features/api-settings/PerceptionAdvancedFields";
import { DEFAULT_API_CONFIG } from "../../../shared/config/configDefaults";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { DEFAULT_PERCEPTION_MODEL } from "../../../shared/platform/perceptionModel";

function renderFields(draft: Partial<ApiConfig>, modelOptions: readonly string[] = []) {
  const props = {
    onFetchModels: vi.fn(),
    onPatch: vi.fn(),
    onResetProbe: vi.fn(),
  };
  render(
    <I18nProvider language="en">
      <PerceptionAdvancedFields
        disabled={false}
        draft={{ ...DEFAULT_API_CONFIG, ...draft }}
        fetchModelsPending={false}
        localServer={null}
        localServerSupported
        modelOptions={modelOptions}
        onCopyIngestUrl={vi.fn()}
        recentServerLog=""
        resolvedIngestUrl="http://127.0.0.1/api/perception/ingest"
        {...props}
      />
    </I18nProvider>,
  );
  return props;
}

describe("PerceptionAdvancedFields", () => {
  it("offers the models the vision server reported, and asks it again on request", () => {
    const props = renderFields({ perception_model: "my-vision", perception_use_gguf: false }, [
      "Qwen/Qwen3-VL-8B-Instruct",
      "my-vision",
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Fetch available models" }));
    expect(props.onFetchModels).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: DEFAULT_PERCEPTION_MODEL }));
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      expect.stringContaining("Qwen/Qwen3-VL-8B-Instruct"),
      expect.stringContaining("my-vision"),
    ]);
    fireEvent.click(screen.getByRole("option", { name: /Qwen3-VL-8B/ }));
    expect(props.onResetProbe).toHaveBeenCalled();
    expect(props.onPatch).toHaveBeenCalledWith({ perception_model: "Qwen/Qwen3-VL-8B-Instruct" });
  });

  it("locks the model while the Q4 GGUF model is used", () => {
    renderFields({ perception_model: "my-vision", perception_use_gguf: true }, ["my-vision"]);

    expect(screen.queryByRole("button", { name: "Fetch available models" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });
});
