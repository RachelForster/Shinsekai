import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ApiConfig } from "../../../entities/config/types";
import { PerceptionPrivacyFields } from "../../../features/api-settings/PerceptionPrivacyFields";
import { DEFAULT_API_CONFIG } from "../../../shared/config/configDefaults";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";

function renderFields(draft: Partial<ApiConfig> = {}) {
  const onPatch = vi.fn();
  render(
    <I18nProvider language="en">
      <PerceptionPrivacyFields disabled={false} draft={{ ...DEFAULT_API_CONFIG, ...draft }} onPatch={onPatch} />
    </I18nProvider>,
  );
  return onPatch;
}

describe("PerceptionPrivacyFields", () => {
  it("keeps cursor and selection reading off until the user turns it on", () => {
    expect(DEFAULT_API_CONFIG.perception_cursor_reading_enabled).toBe(false);
    const onPatch = renderFields();

    const reading = screen.getByRole("checkbox", { name: "Read text near the cursor and selected text" });
    expect(reading).not.toBeChecked();
    expect(reading).toHaveAccessibleDescription(/Windows only, off by default/);

    fireEvent.click(reading);
    expect(onPatch).toHaveBeenCalledWith({ perception_cursor_reading_enabled: true });
  });

  it("saves excluded programs one per line and keeps the text as typed", () => {
    const onPatch = renderFields({ perception_excluded_windows: ["KeePass.exe"] });
    const rules = screen.getByRole("textbox", { name: "Never capture these programs or windows" });
    expect(rules).toHaveValue("KeePass.exe");
    expect(rules).toHaveAccessibleDescription(/blacked out before anything reads or uploads/);

    fireEvent.change(rules, { target: { value: "KeePass.exe\n\n  Online Banking  \n" } });
    expect(rules).toHaveValue("KeePass.exe\n\n  Online Banking  \n");
    expect(onPatch).toHaveBeenLastCalledWith({ perception_excluded_windows: ["KeePass.exe", "Online Banking"] });
  });
});
