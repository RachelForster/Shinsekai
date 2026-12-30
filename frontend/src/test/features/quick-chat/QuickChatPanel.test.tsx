import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatInitializationDialog } from "../../../features/chat-startup/ChatInitializationDialog";
import { useChatInitialization } from "../../../features/chat-startup/useChatInitialization";
import { QuickChatPanel } from "../../../features/quick-chat/QuickChatPanel";
import { I18nProvider } from "../../../shared/i18n";
import { getPlatform } from "../../../shared/platform/platform";
import { sampleConfig } from "../../../shared/platform/sampleData";
import type { Character, ChatSnapshot, TemplateLaunchSession } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

type PanelProps = Partial<Parameters<typeof QuickChatPanel>[0]>;

const person = (name: string, changes: Partial<Character> = {}): Character => ({
  ...structuredClone(sampleConfig.characters[0]),
  id: name,
  name,
  sprites: [],
  ...changes,
});
const crowd = (count: number) => Array.from({ length: count }, (_unused, index) => person(`P${index + 1}`));
const snapshot = { runtimeMode: "react", sessionId: "s1" } as ChatSnapshot;

function Host(props: PanelProps) {
  const initialization = useChatInitialization();
  const [sentence, setSentence] = useState("");
  return (
    <>
      <QuickChatPanel
        aiReady
        characters={[person("Alice"), person("Bob")]}
        onConnectAi={vi.fn()}
        onFindCharacter={vi.fn()}
        onSentenceChange={setSentence}
        openChat={async () => {}}
        sentence={sentence}
        {...props}
        initialization={initialization}
      />
      <ChatInitializationDialog
        error={initialization.initializationError}
        onClose={initialization.closeInitialization}
        open={initialization.initializationOpen}
        pending={initialization.initializationPending}
        task={initialization.initializationTask}
      />
    </>
  );
}

function show(props: PanelProps = {}, client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider language="en">
        <MemoryRouter>
          <ToastProvider>
            <Host {...props} />
          </ToastProvider>
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

const box = () => screen.getByRole("textbox", { name: "First message" });
const names = () => screen.getAllByRole("radio").map((radio) => (radio as HTMLInputElement).value);

describe("quick chat", () => {
  const { characters, chat, templates } = getPlatform();
  const calls: string[] = [];
  const launch = vi.spyOn(chat, "launch");
  const command = vi.spyOn(chat, "command");
  const status = vi.spyOn(chat, "getRuntimeStatus");
  const saveLaunch = vi.spyOn(templates, "saveLaunch");

  beforeEach(() => {
    calls.length = 0;
    vi.spyOn(characters, "list").mockResolvedValue([person("Alice"), person("Bob")]);
    status.mockReset().mockResolvedValue({ chatProcessRunning: false, chatRuntimeClosing: false, state: "idle" });
    saveLaunch.mockReset().mockImplementation(async (session) => session);
    launch.mockReset().mockImplementation(async () => {
      calls.push("launch");
      return snapshot;
    });
    command.mockReset().mockImplementation(async () => {
      calls.push("send");
      return {} as Awaited<ReturnType<typeof chat.command>>;
    });
  });
  afterEach(() => localStorage.clear());

  it("starts a chat with the picked character and says the sentence before the window opens", async () => {
    show({
      onStarted: () => calls.push("started"),
      openChat: async () => {
        calls.push("open");
      },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Bob" }));
    fireEvent.change(box(), { target: { value: "  Hello Bob  " } });
    fireEvent.keyDown(box(), { key: "Enter" });

    await waitFor(() => expect(calls).toEqual(["launch", "send", "started", "open"]));
    expect(launch.mock.calls[0][0]).toMatchObject({ characters: ["Bob"], resetHistory: true });
    expect(saveLaunch.mock.calls[0][0]).toMatchObject({ historyPath: "", selectedCharacters: ["Bob"] });
    expect(command).toHaveBeenCalledWith({ payload: "Hello Bob", type: "send-message" });
    await waitFor(() => expect(box()).toHaveValue(""));
  });

  it("leaves what was being set up for another chat alone", async () => {
    const key = ["templates", "session"];
    const saveSession = vi.spyOn(templates, "saveSession");
    const setup = { historyPath: "/saved/old", scenario: "Hours of work", selectedCharacters: ["Alice", "Bob"] };
    vi.spyOn(templates, "getSession").mockResolvedValue(setup as TemplateLaunchSession);
    launch.mockResolvedValue({ ...snapshot, historyPath: "/saved/new" });
    const openChat = vi.fn(async () => {});
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    show({ openChat }, client);
    fireEvent.click(screen.getByRole("button", { name: "Start talking" }));
    await waitFor(() => expect(openChat).toHaveBeenCalled());
    expect(saveSession).not.toHaveBeenCalled();
    expect(client.getQueryData(key)).toEqual({ ...setup, historyPath: "/saved/new" });
  });

  it("starts without a sentence when nothing was typed", async () => {
    const openChat = vi.fn(async () => {});
    show({ openChat });
    fireEvent.click(screen.getByRole("button", { name: "Start talking" }));
    await waitFor(() => expect(openChat).toHaveBeenCalledWith(snapshot));
    expect(command).not.toHaveBeenCalled();
  });

  it("types on with Shift+Enter and while an input method is composing", () => {
    show();
    fireEvent.change(box(), { target: { value: "ni" } });
    fireEvent.keyDown(box(), { key: "Enter", shiftKey: true });
    fireEvent.keyDown(box(), { isComposing: true, key: "Enter" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(launch).not.toHaveBeenCalled();
  });

  it("keeps the sentence and tells the reason when the chat does not start", async () => {
    launch.mockRejectedValue(new Error("no voice service"));
    const onStarted = vi.fn();
    show({ onStarted });
    fireEvent.change(box(), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Start talking" }));
    expect(await within(await screen.findByRole("dialog")).findByText(/no voice service/)).toBeInTheDocument();
    expect(box()).toHaveValue("Hello");
    expect(command).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("opens the chat and keeps the sentence when only the sentence did not arrive", async () => {
    command.mockRejectedValue(new Error("socket closed"));
    const openChat = vi.fn(async () => {});
    show({ openChat });
    fireEvent.change(box(), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Start talking" }));
    expect(await screen.findByText("The chat has started, but this message did not arrive")).toBeInTheDocument();
    expect(screen.getByText("Hello (socket closed)")).toBeInTheDocument();
    expect(openChat).toHaveBeenCalledOnce();
    expect(box()).toHaveValue("Hello");
  });

  it("does not start a second chat beside a running one", async () => {
    status.mockResolvedValue({ chatProcessRunning: true, chatRuntimeClosing: false, state: "running" });
    show();
    expect(await screen.findByText("Another chat is still open. End it to start a new one.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start talking" })).toBeDisabled();
    fireEvent.keyDown(box(), { key: "Enter" });
    await act(async () => {});
    expect(launch).not.toHaveBeenCalled();
  });

  it("offers a sentence to begin with", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "How was your day?" }));
    expect(box()).toHaveValue("How was your day?");
    expect(box()).toHaveFocus();
  });

  it.each([
    ["an AI", { aiReady: false }, "No AI connected yet", "Connect an AI", "onConnectAi"],
    ["a character", { characters: [] }, "No characters yet", "Find a character", "onFindCharacter"],
    [
      "someone other than the user's own persona",
      { characters: [person("Me", { id: "__self__" })] },
      "No characters yet",
      "Find a character",
      "onFindCharacter",
    ],
  ] as const)("asks for %s first", (_name, props, title, action, callback) => {
    const go = vi.fn();
    show({ ...props, [callback]: go } as PanelProps);
    expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: action }));
    expect(go).toHaveBeenCalledOnce();
  });

  it("puts the people talked to last in front", () => {
    show({ recent: ["Bob"] });
    expect(names()).toEqual(["Bob", "Alice"]);
    expect(screen.getByRole("radio", { name: "Bob" })).toBeChecked();
  });

  it("shows one row when slim, and everyone on request", () => {
    show({ characters: crowd(12), compact: true });
    expect(names()).toEqual(["P1", "P2", "P3", "P4", "P5", "P6", "P7"]);
    fireEvent.click(screen.getByRole("button", { name: "All 12" }));
    expect(names()).toHaveLength(12);

    const last = screen.getByRole("radio", { name: "P12" });
    fireEvent.pointerDown(last);
    fireEvent.click(last);
    expect(names()).toEqual(["P1", "P2", "P3", "P4", "P5", "P6", "P12"]);
    expect(screen.getByRole("radio", { name: "P12" })).toBeChecked();
    expect(box()).toHaveFocus();
  });

  it("stays open while the keyboard moves through everyone", () => {
    show({ characters: crowd(12), compact: true });
    fireEvent.click(screen.getByRole("button", { name: "All 12" }));
    fireEvent.keyDown(screen.getByRole("radio", { name: "P1" }), { key: "ArrowRight" });
    fireEvent.click(screen.getByRole("radio", { name: "P2" }));
    expect(names()).toHaveLength(12);
    expect(box()).not.toHaveFocus();
  });

  it("has no fold when everyone fits", () => {
    show({ characters: crowd(7), compact: true });
    expect(names()).toHaveLength(7);
    expect(screen.queryByRole("button", { name: "All 7" })).toBeNull();
  });
});
