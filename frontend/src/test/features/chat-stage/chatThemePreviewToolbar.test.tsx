import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ChatThemePreview, type ChatThemePreviewMode } from "../../../features/chat-stage/theme/ChatThemePreview";
import { I18nProvider } from "../../../shared/i18n";
import type { ChatThemeManifest } from "../../../shared/theme/chatTheme";

const manifest = {
  id: "preview-test",
  name: { en: "Preview test" },
  schema: 1,
  tokens: { toolbar: { placement: "dialog-top", reveal: "always" } },
} as unknown as ChatThemeManifest;

function renderPreview(mode: ChatThemePreviewMode) {
  return render(
    <I18nProvider language="en">
      <ChatThemePreview assetThemeId="preview-test" manifest={manifest} mode={mode} onModeChange={() => undefined} />
    </I18nProvider>,
  ).container;
}

describe("ChatThemePreview toolbar", () => {
  it("renders the live dialog toolbar, with every desktop control, on a docked stage", () => {
    const container = renderPreview("dialog");
    expect(container.querySelector<HTMLElement>(".chat-stage")?.dataset.desktopDock).toBe("true");
    const toolbar = container.querySelector<HTMLElement>(
      '.dialog-toolbar-layer[data-placement="dialog-top"] .dialog-stage-controls',
    );
    expect(toolbar?.dataset.collapsed).toBe("false");
    expect(toolbar?.querySelectorAll(".dialog-stage-controls__button").length).toBeGreaterThan(3);
  });

  it("folds the toolbar into one menu button while the choices are up", () => {
    const container = renderPreview("options");
    expect(container.querySelector(".options-layer")).not.toBeNull();
    const toolbar = container.querySelector<HTMLElement>(".dialog-stage-controls");
    expect(toolbar?.dataset.collapsed).toBe("true");
    const buttons = toolbar?.querySelectorAll(".dialog-stage-controls__button");
    expect(buttons?.length).toBe(1);
    expect(buttons?.[0].classList.contains("dialog-stage-controls__button--menu")).toBe(true);
  });
});
