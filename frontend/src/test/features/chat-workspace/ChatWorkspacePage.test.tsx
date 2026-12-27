import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatWorkspacePage } from "../../../features/chat-workspace/ChatWorkspacePage";
import { I18nProvider } from "../../../shared/i18n";
import { resolveConversationTitle } from "../../../entities/chat/conversationTitle";
import { ToastProvider } from "../../../shared/ui";
import { stubViewport } from "./viewport";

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
vi.mock("../../../features/chat-workspace/MobileChatSetup", () => ({
  MobileChatSetup: ({ conversationId, title }: { conversationId?: string; title: string }) => (
    <div data-testid="phone-setup">
      {conversationId || title}
      <input aria-label="Phone draft" />
    </div>
  ),
}));
vi.mock("../../../features/chat-workspace/ConversationLibrary", () => ({
  ConversationLibrary: ({
    onCreate,
    onEdit,
  }: {
    onCreate: () => void;
    onEdit: (id: string, kind: string, behaviorId?: string) => void;
  }) => (
    <>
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
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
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
});

describe("a chat setup while the window crosses the phone's width", () => {
  beforeEach(() => {
    pluginMocks.listPluginSessionBehaviors.mockResolvedValue([]);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps a new chat begun on the phone when the phone is turned, with a way back", async () => {
    const viewport = stubViewport(true);
    renderPage("/settings/templates?tab=new&mode=novel&step=2");
    const draft = await screen.findByLabelText("Phone draft");
    fireEvent.change(draft, { target: { value: "Mist Harbor" } });
    expect(document.querySelector(".conversation-setup__header")).toBeNull();

    viewport.turnTo("wide");
    expect(screen.getByLabelText("Phone draft")).toBe(draft);
    expect(draft).toHaveValue("Mist Harbor");
    const header = document.querySelector(".conversation-setup__header") as HTMLElement;
    expect(within(header).getByRole("heading", { name: "New chat" })).toBeVisible();

    viewport.turnTo("phone");
    expect(screen.getByLabelText("Phone draft")).toBe(draft);
    expect(draft).toHaveValue("Mist Harbor");

    viewport.turnTo("wide");
    fireEvent.click(screen.getByRole("button", { name: "Chats" }));
    expect(screen.queryByTestId("phone-setup")).toBeNull();
    expect(screen.getByRole("button", { name: "New chat" })).toBeVisible();
  });

  it("keeps the edits to an existing chat both ways", async () => {
    const viewport = stubViewport(true);
    renderPage("/settings/templates?tab=new&mode=normal&conversation=conv-1");
    const edits = await screen.findByLabelText("Phone draft");
    fireEvent.change(edits, { target: { value: "Two leads" } });

    viewport.turnTo("wide");
    expect(screen.getByLabelText("Phone draft")).toBe(edits);
    expect(edits).toHaveValue("Two leads");
    expect(screen.getByTestId("phone-setup")).toHaveTextContent("conv-1");
  });

  it("keeps a chat begun in a wide window when the window is narrowed", async () => {
    const viewport = stubViewport(false);
    renderPage("/settings/templates?tab=new");
    const draft = await screen.findByLabelText("Normal draft");
    fireEvent.change(draft, { target: { value: "Evening walk" } });

    viewport.turnTo("phone");
    expect(screen.getByLabelText("Normal draft")).toBe(draft);
    expect(draft).toHaveValue("Evening walk");
    expect(screen.queryByTestId("phone-setup")).toBeNull();
  });

  it("chooses the screens again for the next setup", async () => {
    const viewport = stubViewport(false);
    renderPage("/settings/templates?tab=new");
    await screen.findByLabelText("Normal draft");
    viewport.turnTo("phone");
    fireEvent.click(screen.getByRole("button", { name: "Chats" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit story" }));
    expect(await screen.findByTestId("phone-setup")).toHaveTextContent("old-story");
  });
});
