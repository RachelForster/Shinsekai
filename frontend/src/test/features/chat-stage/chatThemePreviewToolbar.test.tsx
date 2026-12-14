import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ChatThemePreview, type ChatThemePreviewMode } from "../../../features/chat-stage/theme/ChatThemePreview";
import { I18nProvider } from "../../../shared/i18n";
import type { ChatThemeManifest } from "../../../shared/theme/chatTheme";

// The preview offers the user's own characters; with none, it keeps the built-in one.
vi.mock("../../../entities/character/repository", () => ({
  charactersQueryKey: ["characters"],
  listCharacters: () => Promise.resolve([]),
}));

const manifest = {
  id: "preview-test",
  name: { en: "Preview test" },
  schema: 1,
  tokens: { toolbar: { placement: "dialog-top", reveal: "always" } },
} as unknown as ChatThemeManifest;

function renderPreview(mode: ChatThemePreviewMode, theme: ChatThemeManifest = manifest) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider language="en">
        <ChatThemePreview assetThemeId="preview-test" manifest={theme} mode={mode} onModeChange={() => undefined} />
      </I18nProvider>
    </QueryClientProvider>,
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

  it("lays the stage out as the tier in force asks, like the live stage", () => {
    // Every desktop tier moves the toolbar above the dialog and makes the input a pill; the base does neither.
    const desktopTier = { input: { layout: "pill" }, toolbar: { placement: "dialog-top", reveal: "hover" } };
    const container = renderPreview("dialog", {
      ...manifest,
      tokens: {
        toolbar: { placement: "input" },
        tiers: { compact: desktopTier, roomy: desktopTier, standard: desktopTier, tiny: desktopTier },
      },
    } as unknown as ChatThemeManifest);

    expect(container.querySelector(".input-layer")?.getAttribute("data-layout")).toBe("pill");
    const layer = container.querySelector<HTMLElement>(".dialog-toolbar-layer");
    expect(layer?.dataset.placement).toBe("dialog-top");
    expect(layer?.dataset.reveal).toBe("hover");
  });
});
