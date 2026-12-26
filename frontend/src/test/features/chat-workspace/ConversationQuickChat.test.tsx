import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConversationLibrary } from "../../../features/chat-workspace/ConversationLibrary";
import { I18nProvider } from "../../../shared/i18n";
import { getPlatform } from "../../../shared/platform/platform";
import { sampleConfig } from "../../../shared/platform/sampleData";
import type { AppConfig, Character, ChatSnapshot, ConversationSummary } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";
import { stubViewport } from "./viewport";

const { characters, chat, config } = getPlatform();
const person = (name: string): Character => ({
  ...structuredClone(sampleConfig.characters[0]),
  id: name,
  name,
  sprites: [],
});
const saved = (id: string, cast: string[]): ConversationSummary => ({
  characters: cast,
  hasSettings: true,
  historyPath: `/saved/${id}`,
  id,
  kind: "normal",
  preview: "",
  storyPath: "",
  title: `Chat ${id}`,
  updatedAt: 1000,
});

function appConfig(connected: boolean): AppConfig {
  const value = structuredClone(sampleConfig);
  value.api_config.llm_api_key = connected ? { Deepseek: "sk-test" } : {};
  value.api_config.llm_model = connected ? { Deepseek: "deepseek-chat" } : {};
  return value;
}

function Elsewhere() {
  const { pathname, state } = useLocation();
  return <output>{`${pathname} ${JSON.stringify(state)}`}</output>;
}

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

interface Options {
  chats?: ConversationSummary[];
  connected?: boolean;
  /** An error stands for a list that cannot be read. */
  people?: Character[] | Error;
  staysOpen?: boolean;
}

function show(options: Options, queries = client()) {
  vi.spyOn(chat, "listConversations").mockResolvedValue(options.chats ?? []);
  const people = options.people ?? [person("Alice"), person("Bob")];
  const list = vi.spyOn(characters, "list");
  if (people instanceof Error) list.mockRejectedValue(people);
  else list.mockResolvedValue(people);
  vi.spyOn(config, "get").mockResolvedValue(appConfig(options.connected ?? true));
  render(
    <QueryClientProvider client={queries}>
      <I18nProvider language="en">
        <MemoryRouter initialEntries={["/home"]}>
          <ToastProvider>
            <Routes>
              <Route
                element={<ConversationLibrary onCreate={vi.fn()} onEdit={vi.fn()} />}
                path={options.staysOpen ? "*" : "/home"}
              />
              {options.staysOpen ? null : <Route element={<Elsewhere />} path="*" />}
            </Routes>
          </ToastProvider>
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("talking right away from the chat home", () => {
  beforeEach(() => {
    vi.spyOn(chat, "getRuntimeStatus").mockResolvedValue({
      chatProcessRunning: false,
      chatRuntimeClosing: false,
      state: "idle",
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("greets someone without chats with the box for the first sentence", async () => {
    show({});
    expect(await screen.findByRole("textbox", { name: "First message" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "How was your day?" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "New chat" })).toHaveLength(1);
  });

  it("keeps the box above the list, with the last partner picked", async () => {
    show({ chats: [saved("1", ["Bob"])] });
    const box = await screen.findByRole("textbox", { name: "First message" });
    expect(screen.getByRole("radio", { name: "Bob" })).toBeChecked();
    expect(screen.queryByRole("button", { name: "How was your day?" })).toBeNull();
    const card = screen.getByRole("heading", { name: "Chat 1" });
    expect(box.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    ["the AI", { connected: false }, "Connect an AI", "api"],
    ["a character", { people: [] }, "Find a character", "characters"],
  ])("leads to the guide's step for %s when it is missing", async (_name, options, action, activeStep) => {
    show(options);
    fireEvent.click(await screen.findByRole("button", { name: action }));
    expect(await screen.findByText(`/settings/onboarding ${JSON.stringify({ activeStep })}`)).toBeInTheDocument();
  });

  it("does not send someone who has chatted before back to the AI step", async () => {
    show({ chats: [saved("1", ["Alice"])], connected: false });
    expect(await screen.findByRole("textbox", { name: "First message" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Connect an AI" })).toBeNull();
  });

  it("makes room for the chat that is running", async () => {
    vi.spyOn(chat, "getRuntimeStatus").mockResolvedValue({
      chatProcessRunning: true,
      chatRuntimeClosing: false,
      state: "running",
    });
    show({ chats: [saved("1", ["Alice"])] });
    expect(await screen.findByRole("region", { name: "Current chat" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "First message" })).toBeNull());
  });

  it("keeps what was typed when the characters cannot be read again", async () => {
    const queries = client();
    show({}, queries);
    fireEvent.change(await screen.findByRole("textbox", { name: "First message" }), { target: { value: "Hello" } });
    vi.spyOn(characters, "list").mockRejectedValue(new Error("disk asleep"));
    await act(() => queries.refetchQueries({ queryKey: ["characters"] }));
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Hello");
  });

  it("says so when the characters cannot be read at all, and tries again", async () => {
    show({ people: new Error("disk asleep") });
    expect(await screen.findByRole("alert")).toHaveTextContent("disk asleep");
    vi.spyOn(characters, "list").mockResolvedValue([person("Alice")]);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("textbox", { name: "First message" })).toBeEnabled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // On the desktop the chat gets its own window and the home stays open behind it.
  it.each([
    ["brings back a sentence that did not arrive", new Error("socket closed"), "Hello"],
    ["has forgotten a sentence that arrived", null, ""],
  ])("%s once the chat is over", async (_name, failure, left) => {
    const idle = { chatProcessRunning: false, chatRuntimeClosing: false, state: "idle" as const };
    const running = { chatProcessRunning: true, chatRuntimeClosing: false, state: "running" as const };
    const status = vi.spyOn(chat, "getRuntimeStatus").mockResolvedValue(idle);
    vi.spyOn(chat, "launch").mockImplementation(async () => {
      status.mockResolvedValue(running);
      return { ...running, runtimeMode: "react", sessionId: "s1" } as unknown as ChatSnapshot;
    });
    const send = vi.spyOn(chat, "command").mockImplementation(async () => {
      if (failure) throw failure;
      return {} as ChatSnapshot;
    });
    const queries = client();
    show({ staysOpen: true }, queries);
    fireEvent.change(await screen.findByRole("textbox", { name: "First message" }), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Start talking" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ payload: "Hello", type: "send-message" }));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "First message" })).toBeNull());
    expect(screen.queryAllByText("Hello (socket closed)")).toHaveLength(failure ? 1 : 0);

    status.mockResolvedValue(idle);
    await act(() => queries.invalidateQueries());
    expect(await screen.findByRole("textbox", { name: "First message" })).toHaveValue(left);
  });

  it("stays off the phone's home", async () => {
    stubViewport(true);
    show({ chats: [saved("1", ["Alice"])] });
    expect((await screen.findAllByText("Chat 1")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("textbox", { name: "First message" })).toBeNull();
  });
});
