import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ChatThemePreview } from "../../../features/chat-stage/theme/ChatThemePreview";
import { I18nProvider } from "../../../shared/i18n";
import type { ChatThemeManifest } from "../../../shared/theme/chatTheme";

const manifest = {
  id: "preview-test",
  name: { en: "Preview test" },
  schema: 1,
  tokens: { toolbar: { placement: "dialog-top", reveal: "always" } },
} as unknown as ChatThemeManifest;

describe("ChatThemePreview toolbar", () => {
  it("renders the live dialog toolbar, with every desktop control, on a docked stage", () => {
    const { container } = render(
      <I18nProvider language="en">
        <ChatThemePreview
          assetThemeId="preview-test"
          manifest={manifest}
          mode="options"
          onModeChange={() => undefined}
        />
      </I18nProvider>,
    );
    const stage = container.querySelector<HTMLElement>(".chat-stage");
    expect(stage?.dataset.desktopDock).toBe("true");
    const toolbar = container.querySelector(
      '.dialog-toolbar-layer[data-placement="dialog-top"] .dialog-stage-controls',
    );
    expect(toolbar).not.toBeNull();
    expect(toolbar?.querySelectorAll(".dialog-stage-controls__button").length).toBeGreaterThan(3);
    expect(container.querySelector(".options-layer")).not.toBeNull();
  });
});
