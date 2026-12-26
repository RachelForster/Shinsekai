import type React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatWorkspacePage } from "../../../features/chat-workspace/ChatWorkspacePage";
import { I18nProvider } from "../../../shared/i18n";
import { resolveConversationTitle } from "../../../entities/chat/conversationTitle";
import { ToastProvider } from "../../../shared/ui";

const pluginMocks = vi.hoisted(() => ({
  listPluginSessionBehaviors: vi.fn(),
}));

vi.mock("../../../entities/plugin/repository", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../entities/plugin/repository")>();
  return {
    ...actual,
    listPluginSessionBehaviors: () => pluginMocks.listPluginSessionBehaviors(),
  };
});

vi.mock("../../../features/template-editor/TemplateEditorPage", () => ({
  TemplateEditorPage: ({
    conversationTitle,
    conversationId,
    initialBehaviorId,
  }: {
    conversationTitle?: string;
    conversationId?: string;
    initialBehaviorId?: string;
  }) => (
    <div data-behavior-id={initialBehaviorId ?? ""} data-testid="normal-editor">
      {conversationTitle || conversationId}
      <input aria-label="Normal draft" />
    </div>
  ),
}));
vi.mock("../../../features/template-editor/PluginSessionSetupHost", () => ({
  PluginSessionSetupHost: ({
    behavior,
    conversationId,
    conversationTitle,
  }: {
    behavior: { behaviorId: string };
    conversationId?: string;
    conversationTitle?: string;
  }) => (
    <div data-behavior-id={behavior.behaviorId} data-testid="plugin-setup-host">
      {conversationTitle || conversationId}
    </div>
  ),
}));
vi.mock("../../../features/chat-workspace/ConversationLibrary", () => ({
  ConversationLibrary: ({
    headerAccessory,
    onCreate,
    onEdit,
  }: {
    headerAccessory?: React.ReactNode;
    onCreate: () => void;
    onEdit: (id: string, kind: string, behaviorId?: string) => void;
  }) => (
    <>
      <div data-testid="library-header-accessory">{headerAccessory}</div>
      <button onClick={onCreate}>New chat</button>
      <button onClick={() => onEdit("old-story", "story")}>Edit story</button>
      <button onClick={() => onEdit("conv-ww", "normal", "werewolf")}>Edit werewolf</button>
    </>
  ),
}));
vi.mock("../../../features/story-generator/StoryGeneratorPage", () => ({
  StoryGeneratorPage: ({ conversationTitle }: { conversationTitle?: string }) => (
    <div data-testid="story-editor">{conversationTitle}</div>
  ),
}));
vi.mock("../../../features/story-generator/StoryConversationSettings", () => ({
  StoryConversationSettings: ({ conversationId }: { conversationId: string }) => (
    <div data-testid="story-settings">{conversationId}</div>
  ),
}));
vi.mock("../../../features/instant-message", () => ({
  InstantMessageView: ({
    autoOpenCreate,
    initialCreateTitle,
    onCloseTab,
    onConsumeAutoCreate,
    workspaceSwitcher,
  }: {
    autoOpenCreate?: boolean;
    initialCreateTitle?: string;
    onCloseTab?: () => void;
    onConsumeAutoCreate?: () => void;
    workspaceSwitcher?: React.ReactNode;
  }) => (
    <div
      data-auto-create={autoOpenCreate ? "true" : "false"}
      data-create-title={initialCreateTitle ?? ""}
      data-testid="instant-message-view"
    >
      <div data-testid="im-workspace-switcher">{workspaceSwitcher}</div>
      {onConsumeAutoCreate ? <button onClick={onConsumeAutoCreate}>Consume auto create</button> : null}
      {onCloseTab ? <button onClick={onCloseTab}>IM Close tab</button> : null}
    </div>
  ),
}));
function renderPage(path = "/settings/templates") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <I18nProvider language="en">
        <ToastProvider>
          <ChatWorkspacePage />
        </ToastProvider>
      </I18nProvider>
    </MemoryRouter>,
  );
}

describe("chat workspace", () => {
  beforeEach(() => {
    pluginMocks.listPluginSessionBehaviors.mockResolvedValue([]);
  });

  it("uses local time for empty titles and preserves user-supplied names", () => {
    const createdAt = new Date(2026, 0, 2, 3, 4, 5);
    expect(resolveConversationTitle(undefined, createdAt)).toBe("2026-01-02 03:04:05");
    expect(resolveConversationTitle("  ", createdAt)).toBe("2026-01-02 03:04:05");
    expect(resolveConversationTitle("  Evening walk  ", createdAt)).toBe("Evening walk");
  });
  it.each(["Normal chat", "Story chat"])("asks for title and type before configuring %s", async (kind) => {
    renderPage();
    expect(screen.getByRole("tablist", { name: "Chat management views" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Chats" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Instant Message" })).toHaveAttribute("aria-selected", "false");
    expect(screen.queryByTestId("normal-editor")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("button", { name: "Next" })).toBeEnabled();
    fireEvent.change(dialog.getByLabelText("Chat title (optional)"), { target: { value: "  Evening walk  " } });
    fireEvent.click(dialog.getByRole("radio", { name: new RegExp(kind) }));
    fireEvent.click(dialog.getByRole("button", { name: "Next" }));
    expect(await screen.findByTestId(kind === "Normal chat" ? "normal-editor" : "story-editor")).toHaveTextContent(
      "Evening walk",
    );
    const header = document.querySelector(".conversation-setup__header") as HTMLElement;
    expect(within(header).getByLabelText("Chat title (optional)")).toHaveValue("Evening walk");
    if (kind === "Normal chat") {
      expect(document.querySelector(".chat-workspace")).toHaveClass("chat-workspace--normal-editor");
    } else {
      expect(document.querySelector(".chat-workspace")).not.toHaveClass("chat-workspace--normal-editor");
    }
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  });
  it.each(["Normal chat", "Story chat"])("creates a timestamp title for an unnamed %s", async (kind) => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Chat title (optional)"), { target: { value: "  " } });
    fireEvent.click(dialog.getByRole("radio", { name: new RegExp(kind) }));
    fireEvent.click(dialog.getByRole("button", { name: "Next" }));
    const editor = await screen.findByTestId(kind === "Normal chat" ? "normal-editor" : "story-editor");
    expect(editor).toHaveTextContent(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(screen.getByLabelText("Chat title (optional)")).toHaveValue(editor.textContent);
  });
  it("cancels creation without mounting an editor", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("normal-editor")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("keeps story deep links and opens dedicated settings for existing stories", async () => {
    renderPage("/settings/templates?mode=story");
    expect(await screen.findByTestId("story-editor")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Chats" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit story" }));
    expect(await screen.findByTestId("story-settings")).toHaveTextContent("old-story");
    expect(screen.queryByTestId("normal-editor")).not.toBeInTheDocument();
    expect(screen.getByText("Story chat")).toBeVisible();
    expect(screen.queryByLabelText("Chat title")).not.toBeInTheDocument();
  });

  it("offers registered plugin behaviors in New chat and forwards selected behavior to template editor", async () => {
    pluginMocks.listPluginSessionBehaviors.mockResolvedValue([
      {
        behaviorId: "werewolf",
        defaultConfig: { preset: "6p" },
        description: "Circular Class Trial werewolf game",
        i18n: {
          en: {
            description: "Circular Class Trial werewolf game",
            name: "Werewolf · Class Trial",
          },
        },
        name: "狼人杀",
        pluginId: "com.shinsekai.werewolf",
      },
    ]);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    const dialog = within(screen.getByRole("dialog"));
    const werewolfRadio = await dialog.findByRole("radio", { name: /Werewolf/ });
    fireEvent.click(werewolfRadio);
    expect(dialog.getByText("Circular Class Trial werewolf game")).toBeVisible();
    fireEvent.change(dialog.getByLabelText("Chat title (optional)"), { target: { value: "Trial 1" } });
    fireEvent.click(dialog.getByRole("button", { name: "Next" }));

    const editor = await screen.findByTestId("normal-editor");
    expect(editor).toHaveAttribute("data-behavior-id", "werewolf");
    expect(editor).toHaveTextContent("Trial 1");
    expect(screen.getByText("Werewolf · Class Trial")).toBeVisible();
  });

  it("routes custom_page SessionBehaviors to PluginSessionSetupHost on both create and settings edit", async () => {
    pluginMocks.listPluginSessionBehaviors.mockResolvedValue([
      {
        behaviorId: "werewolf",
        defaultConfig: {},
        description: "Werewolf wizard",
        name: "Werewolf Lobby",
        pluginId: "demo.werewolf",
        setup: {
          frontendUrl: "/api/plugins/demo.werewolf/frontend/lobby/",
          mode: "custom_page",
          pageId: "lobby",
          pageRegistered: true,
        },
      },
    ]);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Edit werewolf" }));
    const customHost = await screen.findByTestId("plugin-setup-host");
    expect(customHost).toHaveAttribute("data-behavior-id", "werewolf");
    expect(customHost).toHaveTextContent("conv-ww");
    expect(screen.getByText("Werewolf Lobby")).toBeVisible();
  });

  it("switches between Chats and Instant Message tabs and returns cleanly", async () => {
    renderPage();
    expect(within(screen.getByTestId("library-header-accessory")).getByRole("tablist")).toBeVisible();
    const imTab = screen.getByRole("tab", { name: "Instant Message" });
    fireEvent.click(imTab);
    expect(await screen.findByTestId("instant-message-view")).toBeVisible();
    expect(within(screen.getByTestId("im-workspace-switcher")).getByRole("tablist")).toBeVisible();
    expect(document.querySelector(".chat-workspace")).toHaveClass("chat-workspace--instant-message");
    expect(screen.getByRole("tab", { name: "Instant Message" })).toHaveAttribute("aria-selected", "true");

    fireEvent.click(screen.getByRole("tab", { name: "Chats" }));
    expect(screen.getByRole("tab", { name: "Chats" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByTestId("instant-message-view")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Instant Message" }));
    expect(await screen.findByTestId("instant-message-view")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "IM Close tab" }));
    expect(screen.getByRole("tab", { name: "Chats" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByTestId("instant-message-view")).not.toBeInTheDocument();
  });

  it("keeps IM isolated from New chat modal and supports deep-link quick-create in IM tab", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.queryByRole("radio", { name: /Instant message/ })).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));

    renderPage("/settings/templates?tab=im&createIm=1&createTitle=Midnight%20Group");
    const imView = await screen.findByTestId("instant-message-view");
    expect(imView).toHaveAttribute("data-auto-create", "true");
    expect(imView).toHaveAttribute("data-create-title", "Midnight Group");
  });
});
