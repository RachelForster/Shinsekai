import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChatConfigDialog } from "../../../features/chat-stage/components/ChatConfigDialog";
import { HistoryDialog } from "../../../features/chat-stage/components/HistoryDialog";
import { TopStageTools } from "../../../features/chat-stage/components/TopStageTools";
import { I18nProvider } from "../../../shared/i18n";
import type { PluginSlotContribution, PluginSlotId } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

const repoMocks = vi.hoisted(() => ({
  listPluginPageSections: vi.fn(),
  listPluginSlotContributions: vi.fn<() => Promise<PluginSlotContribution[]>>(),
}));

vi.mock("../../../entities/plugin/repository", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../entities/plugin/repository")>();
  return {
    ...actual,
    listPluginPageSections: (query: unknown) => repoMocks.listPluginPageSections(query),
    listPluginSlotContributions: () => repoMocks.listPluginSlotContributions(),
  };
});

function makeAction(
  id: string,
  slot: PluginSlotId,
  label: string,
  overrides: Partial<PluginSlotContribution> = {},
): PluginSlotContribution {
  return {
    actionLabel: label,
    actionType: "callback",
    actionable: true,
    description: label,
    icon: "sparkles",
    id,
    order: 10,
    pageId: "",
    pluginId: "demo.plugin",
    pluginVersion: "1.0.0",
    presentation: "button",
    slot,
    title: label,
    variant: "ghost",
    ...overrides,
  };
}

function renderWithProviders(ui: JSX.Element, language: "zh_CN" | "en" | "ja" = "en") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <I18nProvider language={language}>
          <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>{ui}</MemoryRouter>
        </I18nProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("chat-stage dialog & top toolbar plugin UI extensions", () => {
  beforeEach(() => {
    repoMocks.listPluginSlotContributions.mockReset().mockResolvedValue([]);
    repoMocks.listPluginPageSections.mockReset().mockResolvedValue([]);
  });

  it("mounts chat-history-actions in HistoryDialog header and hides them in multi-select mode", async () => {
    repoMocks.listPluginSlotContributions.mockResolvedValue([
      makeAction("hist-export", "chat-history-actions", "Export Chronicle"),
    ]);

    renderWithProviders(
      <HistoryDialog
        behaviorId="werewolf"
        entries={[{ id: "h-1", role: "user", text: "Hello" }]}
        loading={false}
        onClear={vi.fn()}
        onClose={vi.fn()}
        onExportImage={vi.fn()}
        onRefresh={vi.fn()}
        onReplayVoice={vi.fn()}
        onRevert={vi.fn()}
        onSaveVoice={vi.fn()}
        onToggleVoiceArchive={vi.fn()}
        open
        recordAudio={() => ({ start: vi.fn(), stop: vi.fn() }) as never}
        sessionId="sess-1"
        userDisplayName="Hero"
        voiceArchiveEnabled={false}
      />,
    );

    expect(await screen.findByRole("button", { name: "Export Chronicle" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Replay/Share" }));
    expect(screen.queryByRole("button", { name: "Export Chronicle" })).not.toBeInTheDocument();
  });

  it("mounts TopStageTools overflow at maxInline=3", async () => {
    repoMocks.listPluginSlotContributions.mockResolvedValue([
      makeAction("t1", "chat-top-toolbar", "Top 1", { order: 1 }),
      makeAction("t2", "chat-top-toolbar", "Top 2", { order: 2 }),
      makeAction("t3", "chat-top-toolbar", "Top 3", { order: 3 }),
      makeAction("t4", "chat-top-toolbar", "Top 4", { order: 4 }),
    ]);

    renderWithProviders(
      <TopStageTools
        hidden={false}
        onCloseDesktopWindow={vi.fn()}
        onOpenPluginPage={vi.fn()}
        onThemePickerOpenChange={vi.fn()}
        onTokenUsageOpenChange={vi.fn()}
        pluginContext={{ entityId: "sess-1", entityType: "chat-session", page: "chat-stage" }}
        standaloneDesktopWindow={false}
        status="Ready"
        themePickerOpen={false}
        tokenUsageAvailable={false}
        tokenUsageOpen={false}
        transportMode="websocket"
        transportState="connected"
      />,
    );

    expect(await screen.findByRole("button", { name: "Top 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Top 3" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Top 4" })).not.toBeInTheDocument();
  });

  it("mounts ChatConfigDialog plugin sections and chat-toolbar actions", async () => {
    repoMocks.listPluginSlotContributions.mockResolvedValue([makeAction("cfg-btn", "chat-toolbar", "Reset Theme")]);
    repoMocks.listPluginPageSections.mockResolvedValue([
      {
        canSave: false,
        description: "Extra visual toggles",
        id: "cfg-sec",
        navLabel: "Stage Extra",
        order: 1,
        page: "chat-config",
        pluginId: "demo.plugin",
        pluginVersion: "1.0.0",
        renderer: "schema",
        schema: [{ fields: [{ key: "grid", label: "Show Grid", type: "boolean" }], id: "g", title: "Stage Grid" }],
        slot: "body",
        title: "Plugin Stage Config",
        values: { grid: true },
      },
    ]);

    renderWithProviders(
      <ChatConfigDialog
        alwaysOnTop={false}
        autoHideInput={false}
        autoHideTopTools={false}
        behaviorId="werewolf"
        configThemeColor="#d4788e"
        configUseMainThemeColor
        dialogFill={{
          color: "#111111",
          color2: "#222222",
          gradient: false,
          gradientDirection: "to-bottom",
          gradientMode: "single",
          opacity: 0.8,
        }}
        dialogOpacity={0.9}
        dialogScale={1}
        dialogText={{ align: "left", bold: false, color: "#ffffff", direction: "ltr", fontFamily: "", fontSize: 16 }}
        dialogWidthPct={null}
        immersiveMode={false}
        mainThemeColor="#d4788e"
        nameText={{ align: "left", bold: true, color: "#ffffff", direction: "ltr", fontFamily: "", fontSize: 18 }}
        onAlwaysOnTopChange={vi.fn()}
        onAutoHideInputChange={vi.fn()}
        onAutoHideTopToolsChange={vi.fn()}
        onClose={vi.fn()}
        onCommand={vi.fn()}
        onConfigThemeColorChange={vi.fn()}
        onConfigUseMainThemeColorChange={vi.fn()}
        onDialogFillChange={vi.fn()}
        onDialogOpacityChange={vi.fn()}
        onDialogScaleChange={vi.fn()}
        onDialogWidthPctChange={vi.fn()}
        onImmersiveModeChange={vi.fn()}
        onOpenPluginPage={vi.fn()}
        onResetAll={vi.fn()}
        onResetThemeAppearance={vi.fn()}
        onSpriteFramingChange={vi.fn()}
        onSpriteOffsetXChange={vi.fn()}
        onSpriteOffsetYChange={vi.fn()}
        onSpriteScaleChange={vi.fn()}
        onTextSpeedChange={vi.fn()}
        onTextStyleChange={vi.fn()}
        onTurnOptionsChange={vi.fn()}
        onWindowScaleChange={vi.fn()}
        open
        sessionId="sess-1"
        spriteFramings={{}}
        spriteOffsetX={0}
        spriteOffsetY={0}
        spriteScales={{}}
        sprites={[]}
        textSpeed={40}
        turnOptions={{ batchEnabled: false, batchIdleSeconds: 5, interruptEnabled: true }}
        voiceLanguage="ja"
        windowControlsAvailable={false}
        windowScale={1}
      />,
    );

    expect(await screen.findByText("Plugin Stage Config")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset Theme" })).toBeInTheDocument();
  });
});
