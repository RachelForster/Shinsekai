import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChatTurnSettingsPopover } from "../../../features/chat-stage/components/ChatTurnSettingsPopover";
import { DialogStageControls } from "../../../features/chat-stage/components/DialogStageControls";
import { InputLayer } from "../../../features/chat-stage/components/InputLayer";
import { I18nProvider } from "../../../shared/i18n";
import { PlatformRequestError } from "../../../shared/platform/errors";
import type { PluginSectionContribution, PluginSlotContribution, PluginSlotId } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

const repoMocks = vi.hoisted(() => ({
  listPluginPageSections: vi.fn(),
  listPluginSlotContributions: vi.fn<() => Promise<PluginSlotContribution[]>>(),
  runPluginSectionAction: vi.fn(),
  runPluginSlotContribution: vi.fn(),
  savePluginSectionValues: vi.fn(),
}));

vi.mock("../../../entities/plugin/repository", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../entities/plugin/repository")>();
  return {
    ...actual,
    listPluginPageSections: (query: unknown) => repoMocks.listPluginPageSections(query),
    listPluginSlotContributions: () => repoMocks.listPluginSlotContributions(),
    runPluginSectionAction: (...args: unknown[]) => repoMocks.runPluginSectionAction(...args),
    runPluginSlotContribution: (...args: unknown[]) => repoMocks.runPluginSlotContribution(...args),
    savePluginSectionValues: (...args: unknown[]) => repoMocks.savePluginSectionValues(...args),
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

describe("chat-stage plugin UI extensions", () => {
  beforeEach(() => {
    repoMocks.listPluginSlotContributions.mockReset().mockResolvedValue([]);
    repoMocks.listPluginPageSections.mockReset().mockResolvedValue([]);
    repoMocks.runPluginSlotContribution.mockReset();
    repoMocks.savePluginSectionValues.mockReset();
    repoMocks.runPluginSectionAction.mockReset();
  });

  it("renders chat-input-actions in pill + panel, forwards context, inserts localized text silently, and opens overlays", async () => {
    const onOpenPluginPage = vi.fn();
    repoMocks.listPluginSlotContributions.mockResolvedValue([
      makeAction("roll", "chat-input-actions", "Dice Roll", { icon: "wand", order: 1 }),
      makeAction("board", "chat-input-actions", "Game Board", {
        actionType: "open-plugin-page",
        icon: "gamepad",
        order: 2,
        pageId: "board",
        pageMode: "overlay",
      }),
    ]);
    repoMocks.runPluginSlotContribution.mockResolvedValue({
      i18nInsertText: { en: "/roll 1d100", zh_CN: "/检定 1d100" },
      id: "roll",
      insertMode: "append",
      insertText: "/fallback",
      kind: "success",
      message: "",
      pluginId: "demo.plugin",
    });

    function InputHarness() {
      const [draft, setDraft] = useState("Attack");
      return (
        <InputLayer
          asrEnabled={false}
          asrLoading={false}
          asrRunning={false}
          attachments={[]}
          batchEnabled={false}
          disabled={false}
          hidden={false}
          inputLayout="pill"
          onChange={setDraft}
          onCommand={vi.fn()}
          onFlushBatch={vi.fn()}
          onInputActivity={vi.fn()}
          onOpenPluginPage={onOpenPluginPage}
          onPickAttachments={vi.fn()}
          onRemoveAttachment={vi.fn()}
          onSubmit={vi.fn()}
          pluginContext={{
            entityId: "sess-1",
            entityType: "chat-session",
            extra: { behaviorId: "trpg" },
            page: "chat-stage",
          }}
          previousMessages={[]}
          value={draft}
        />
      );
    }

    renderWithProviders(<InputHarness />, "en");
    expect(await screen.findByRole("button", { hidden: true, name: "Dice Roll" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "More input actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Dice Roll" }));

    await waitFor(() =>
      expect(repoMocks.runPluginSlotContribution).toHaveBeenCalledWith("demo.plugin", "roll", {
        entityId: "sess-1",
        entityType: "chat-session",
        extra: { behaviorId: "trpg", inputDraft: "Attack" },
        locale: "en",
        page: "chat-stage",
      }),
    );

    const textbox = (await screen.findByRole("textbox")) as HTMLInputElement;
    await waitFor(() => expect(textbox.value).toBe("Attack /roll 1d100"));
    expect(document.querySelector(".toast")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "More input actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Game Board" }));
    expect(onOpenPluginPage).toHaveBeenCalledWith({ mode: "overlay", pageId: "board", pluginId: "demo.plugin" });
  });

  it("renders default InputLayer voice-stack plugin button for 1 item and collapsible menu for 2+ items", async () => {
    repoMocks.listPluginSlotContributions.mockResolvedValue([
      makeAction("solo", "chat-input-actions", "Quick Command", { order: 1 }),
    ]);

    const { unmount } = renderWithProviders(
      <InputLayer
        asrEnabled={false}
        asrLoading={false}
        asrRunning={false}
        attachments={[]}
        batchEnabled={false}
        disabled={false}
        hidden={false}
        inputLayout="default"
        onChange={vi.fn()}
        onCommand={vi.fn()}
        onFlushBatch={vi.fn()}
        onInputActivity={vi.fn()}
        onPickAttachments={vi.fn()}
        onRemoveAttachment={vi.fn()}
        onSubmit={vi.fn()}
        previousMessages={[]}
        value=""
      />,
    );

    expect(await screen.findByRole("button", { name: "Quick Command" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Plugin quick actions" })).not.toBeInTheDocument();
    unmount();

    repoMocks.listPluginSlotContributions.mockResolvedValue([
      makeAction("first", "chat-input-actions", "Cmd One", { order: 1 }),
      makeAction("second", "chat-input-actions", "Cmd Two", { order: 2 }),
    ]);

    renderWithProviders(
      <InputLayer
        asrEnabled={false}
        asrLoading={false}
        asrRunning={false}
        attachments={[]}
        batchEnabled={false}
        disabled={false}
        hidden={false}
        inputLayout="default"
        onChange={vi.fn()}
        onCommand={vi.fn()}
        onFlushBatch={vi.fn()}
        onInputActivity={vi.fn()}
        onPickAttachments={vi.fn()}
        onRemoveAttachment={vi.fn()}
        onSubmit={vi.fn()}
        previousMessages={[]}
        value=""
      />,
    );

    const toggle = await screen.findByRole("button", { name: "Plugin quick actions" });
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Cmd One" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cmd Two" })).toBeInTheDocument();
  });

  it("themes and collapses chat-dialog-actions cleanly by count and narrow toolbar width", async () => {
    repoMocks.listPluginSlotContributions.mockResolvedValue([
      makeAction("a1", "chat-dialog-actions", "Vote"),
      makeAction("a2", "chat-dialog-actions", "Night", { order: 20 }),
      makeAction("a3", "chat-dialog-actions", "Rules", { order: 30 }),
    ]);

    const controlsProps = {
      asrEnabled: false,
      auto: false,
      behaviorId: "werewolf",
      bgmVolume: 0.5,
      closeLabel: "Close",
      configOpen: false,
      effectVolume: 0.5,
      hidden: false,
      hideCloseButton: false,
      locked: false,
      longPressTalk: false,
      onAutoChange: vi.fn(),
      onBgmVolumeChange: vi.fn(),
      onCancelBatch: vi.fn(),
      onCloseSurface: vi.fn(),
      onCommand: vi.fn(),
      onConfigOpenChange: vi.fn(),
      onEffectVolumeChange: vi.fn(),
      onFlushBatch: vi.fn(),
      onLockedChange: vi.fn(),
      onLongPressTalkChange: vi.fn(),
      onOpenHistory: vi.fn(),
      onOpenPluginPage: vi.fn(),
      onTurnOptionsChange: vi.fn(),
      sessionId: "sess-9",
      showAsrControl: false,
      turnOptions: { batchEnabled: false, batchIdleSeconds: 5, interruptEnabled: true },
      turnState: {
        enabled: false,
        pendingCount: 0,
        pendingMessages: [],
        remainingSeconds: null,
        scheduled: false,
        typing: false,
      },
    };

    const { unmount } = renderWithProviders(<DialogStageControls {...controlsProps} />);
    const voteBtn = await screen.findByRole("button", { name: "Vote" });
    expect(voteBtn).toHaveClass("dialog-stage-controls__button");
    expect(screen.getByRole("button", { name: "Night" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Rules" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Plugin extensions" }));
    const menu = screen.getByRole("menu");
    expect(menu).toHaveAttribute("data-placement", "top");
    expect(menu).toHaveAttribute("data-surface", "chat-toolbar");
    expect(screen.getByRole("menuitem", { name: "Rules" })).toBeInTheDocument();
    unmount();

    // Narrow container (< 560px) collapses all 2+ dialog actions into one extension button.
    renderWithProviders(
      <div className="dialog-toolbar-layer" style={{ maxWidth: "520px" }}>
        <DialogStageControls {...controlsProps} />
      </div>,
    );
    const narrowExt = await screen.findByRole("button", { name: "Plugin extensions" });
    expect(screen.queryByRole("button", { name: "Vote" })).not.toBeInTheDocument();
    fireEvent.click(narrowExt);
    expect(screen.getByRole("menuitem", { name: "Vote" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Night" })).toBeInTheDocument();
  });

  it("mounts compact chat-turn-settings sections and skips safely without QueryClient", async () => {
    const turnSection: PluginSectionContribution = {
      canSave: true,
      description: "Runtime helper",
      id: "turn-sec",
      navLabel: "Turn Sec",
      order: 1,
      page: "chat-turn-settings",
      pluginId: "demo.plugin",
      pluginVersion: "1.0.0",
      renderer: "schema",
      schema: [{ fields: [{ key: "autoHint", label: "Auto Hint", type: "boolean" }], id: "g", title: "Options" }],
      slot: "body",
      title: "Plugin Turn Helper",
      values: { autoHint: false },
    };
    repoMocks.listPluginPageSections.mockResolvedValue([turnSection]);
    repoMocks.savePluginSectionValues.mockResolvedValue({
      kind: "success",
      message: "Turn setting saved",
      section: { ...turnSection, values: { autoHint: true } },
    });

    const basePopoverProps = {
      behaviorId: "werewolf",
      bgmVolume: 0.5,
      effectVolume: 0.5,
      longPressTalk: false,
      onBgmVolumeChange: vi.fn(),
      onCancelBatch: vi.fn(),
      onClose: vi.fn(),
      onEffectVolumeChange: vi.fn(),
      onFlushBatch: vi.fn(),
      onLongPressTalkChange: vi.fn(),
      onTurnOptionsChange: vi.fn(),
      open: true,
      sessionId: "sess-1",
      turnOptions: { batchEnabled: false, batchIdleSeconds: 5, interruptEnabled: true },
      turnState: {
        enabled: false,
        pendingCount: 0,
        pendingMessages: [],
        remainingSeconds: null,
        scheduled: false,
        typing: false,
      },
    };

    const { unmount } = render(
      <I18nProvider language="en">
        <ChatTurnSettingsPopover {...basePopoverProps} />
      </I18nProvider>,
    );
    expect(repoMocks.listPluginPageSections).not.toHaveBeenCalled();
    unmount();

    renderWithProviders(<ChatTurnSettingsPopover {...basePopoverProps} />);
    expect(await screen.findByText("Plugin Turn Helper")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Auto Hint" }));
    fireEvent.click(screen.getByRole("button", { name: "Save section" }));

    await waitFor(() =>
      expect(repoMocks.savePluginSectionValues).toHaveBeenCalledWith(
        "demo.plugin",
        "turn-sec",
        { autoHint: true },
        expect.objectContaining({ entityId: "sess-1", entityType: "chat-session", page: "chat-turn-settings" }),
      ),
    );
  });

  it("merges async append against latest draft and drops stale replace or cross-session inserts", async () => {
    const createDeferred = <T,>() => {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((res) => {
        resolve = res;
      });
      return { promise, resolve };
    };
    const d1 = createDeferred<Record<string, unknown>>();
    const d2 = createDeferred<Record<string, unknown>>();
    const d3 = createDeferred<Record<string, unknown>>();

    repoMocks.listPluginSlotContributions.mockResolvedValue([makeAction("roll", "chat-input-actions", "Dice Roll")]);
    repoMocks.runPluginSlotContribution
      .mockReturnValueOnce(d1.promise as never)
      .mockReturnValueOnce(d2.promise as never)
      .mockReturnValueOnce(d3.promise as never);

    function AsyncHarness() {
      const [draft, setDraft] = useState("Attack");
      const [sessionId, setSessionId] = useState("sess-1");
      return (
        <>
          <button onClick={() => setSessionId("sess-2")} type="button">
            Switch session
          </button>
          <InputLayer
            asrEnabled={false}
            asrLoading={false}
            asrRunning={false}
            attachments={[]}
            batchEnabled={false}
            disabled={false}
            hidden={false}
            inputLayout="default"
            onChange={setDraft}
            onCommand={vi.fn()}
            onFlushBatch={vi.fn()}
            onInputActivity={vi.fn()}
            onPickAttachments={vi.fn()}
            onRemoveAttachment={vi.fn()}
            onSubmit={vi.fn()}
            pluginContext={{ entityId: sessionId, entityType: "chat-session", extra: { behaviorId: "trpg" } }}
            previousMessages={[]}
            value={draft}
          />
        </>
      );
    }

    renderWithProviders(<AsyncHarness />, "en");
    const btn = await screen.findByRole("button", { name: "Dice Roll" });
    const box = screen.getByRole("textbox") as HTMLTextAreaElement;

    fireEvent.click(btn);
    fireEvent.change(box, { target: { value: "Attack now" } });
    d1.resolve({
      id: "roll",
      insertMode: "append",
      insertText: "/roll 1d100",
      kind: "success",
      message: "",
      pluginId: "demo.plugin",
    });
    await waitFor(() => expect(box.value).toBe("Attack now /roll 1d100"));

    fireEvent.click(btn);
    fireEvent.change(box, { target: { value: "Manual draft" } });
    d2.resolve({
      id: "roll",
      insertMode: "replace",
      insertText: "/override",
      kind: "success",
      message: "",
      pluginId: "demo.plugin",
    });
    await waitFor(() => expect(repoMocks.runPluginSlotContribution).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 0));
    expect(box.value).toBe("Manual draft");

    fireEvent.click(btn);
    fireEvent.click(screen.getByRole("button", { name: "Switch session" }));
    fireEvent.change(box, { target: { value: "Session 2 draft" } });
    d3.resolve({
      id: "roll",
      insertMode: "append",
      insertText: "/late",
      kind: "success",
      message: "",
      pluginId: "demo.plugin",
    });
    await waitFor(() => expect(repoMocks.runPluginSlotContribution).toHaveBeenCalledTimes(3));
    await new Promise((r) => setTimeout(r, 0));
    expect(box.value).toBe("Session 2 draft");
  });

  it("shows localized toast message for PlatformRequestError with plugin errorCode", async () => {
    repoMocks.listPluginSlotContributions.mockResolvedValue([makeAction("roll", "chat-input-actions", "Dice Roll")]);
    repoMocks.runPluginSlotContribution.mockRejectedValue(
      new PlatformRequestError("Invalid plugin input insertText", 400, "plugin_slot_invalid_insert_text"),
    );

    renderWithProviders(
      <InputLayer
        asrEnabled={false}
        asrLoading={false}
        asrRunning={false}
        attachments={[]}
        batchEnabled={false}
        disabled={false}
        hidden={false}
        inputLayout="default"
        onChange={vi.fn()}
        onCommand={vi.fn()}
        onFlushBatch={vi.fn()}
        onInputActivity={vi.fn()}
        onPickAttachments={vi.fn()}
        onRemoveAttachment={vi.fn()}
        onSubmit={vi.fn()}
        previousMessages={[]}
        value=""
      />,
      "zh_CN",
    );

    fireEvent.click(await screen.findByRole("button", { name: "Dice Roll" }));
    expect(await screen.findByText("插件返回的输入框插词参数无效。")).toBeInTheDocument();
  });
});
