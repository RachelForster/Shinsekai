import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CharacterTalkLauncher } from "../../../features/character-talk/CharacterTalkLauncher";
import { I18nProvider } from "../../../shared/i18n";
import type { AgentChatTaskList, AgentEvent, AgentTask } from "../../../shared/platform/agentTypes";
import { PlatformRequestError } from "../../../shared/platform/errors";
import { getPlatform } from "../../../shared/platform/platform";
import type { Character } from "../../../shared/platform/types";
import { agentScreenshot, loadAgentImage } from "../agent/loadAgentImage";
import { stubViewport } from "../chat-workspace/viewport";

const scope = { conversationId: "quick-talk", branchId: "main" };
const person = (id: string, name: string) => ({ id, name, sprites: [] }) as unknown as Character;
const cast = [person("__self__", "自设"), person("c1", "Mika"), person("c2", "Rin")];

function job(overrides: Partial<AgentTask> = {}): AgentTask {
  const now = new Date().toISOString();
  return {
    taskId: "at_1",
    sessionId: "as_1",
    requestId: "r1",
    input: { text: "查明为什么没有声音" },
    status: "running",
    createdAt: now,
    updatedAt: now,
    result: null,
    error: null,
    origin: {
      kind: "roleplay",
      callerId: "roleplay:1",
      ...scope,
      chatInstanceId: "1",
      sourceTurnId: "1",
      contextEpoch: 0,
    },
    ...overrides,
  };
}

let agent: ReturnType<typeof getPlatform>["agent"];
let jobs: AgentTask[];
let events: AgentEvent[];

function Path() {
  return <output data-testid="path">{useLocation().pathname}</output>;
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider language="zh_CN">
        <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
          <CharacterTalkLauncher />
          <Path />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

async function openWindow(name = "Mika") {
  fireEvent.click(await screen.findByRole("button", { name: `和${name}快速对话` }));
  return within(await screen.findByRole("dialog", { name: "快速对话" }));
}

function say(view: ReturnType<typeof within>, text: string) {
  const box = view.getByRole("textbox", { name: "说点什么" });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
}

describe("quick chat from the sidebar", () => {
  // The window is loaded on demand; the first load is slower than a query waits.
  beforeAll(() => import("../../../features/character-talk/CharacterTalkWindow"));

  beforeEach(() => {
    localStorage.clear();
    stubViewport(false);
    jobs = [];
    events = [];
    const platform = getPlatform();
    agent = platform.agent;
    vi.spyOn(platform.characters, "list").mockResolvedValue(cast);
    vi.spyOn(agent, "listTalkTasks").mockImplementation(
      async (): Promise<AgentChatTaskList> => ({ scope, tasks: jobs }),
    );
    vi.spyOn(agent, "readEvents").mockImplementation(async (taskId, afterSeq) => ({
      taskId,
      events: events.filter((event) => event.eventSeq > afterSeq),
      nextSeq: Math.max(afterSeq, events.length),
    }));
    vi.spyOn(agent, "talkToCharacter").mockImplementation(async ({ text }) => ({ reply: `回：${text}` }));
    vi.spyOn(agent, "tellTalkResult").mockResolvedValue({ reply: "" });
    vi.spyOn(agent, "cancelTask").mockResolvedValue({ accepted: true, task: job({ status: "cancelled" }) });
    vi.spyOn(agent, "leaveTalk").mockImplementation(async () => {
      jobs = [];
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("opens beside the sidebar, talks, and gives the focus back on Escape", async () => {
    show();
    const view = await openWindow();
    const box = view.getByRole("textbox", { name: "说点什么" });
    await waitFor(() => expect(box).toHaveFocus());

    say(view, "你好");
    expect(await view.findByText("回：你好")).toBeVisible();
    say(view, "在吗");
    expect(await view.findByText("回：在吗")).toBeVisible();
    expect(agent.talkToCharacter).toHaveBeenNthCalledWith(1, {
      fresh: true,
      name: "Mika",
      text: "你好",
      typed: "你好",
    });
    expect(agent.talkToCharacter).toHaveBeenNthCalledWith(2, {
      fresh: false,
      name: "Mika",
      text: "在吗",
      typed: "在吗",
    });

    fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    const avatar = screen.getByRole("button", { name: "和Mika快速对话" });
    expect(avatar).toHaveFocus();
    fireEvent.click(avatar);
    expect(screen.getByText("回：你好")).toBeVisible();
  });

  it("does not send while a word is still being composed, nor an empty line", async () => {
    show();
    const view = await openWindow();
    const box = view.getByRole("textbox", { name: "说点什么" });
    fireEvent.change(box, { target: { value: "ni" } });
    fireEvent.keyDown(box, { isComposing: true, key: "Enter" });
    fireEvent.change(box, { target: { value: "   " } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(agent.talkToCharacter).not.toHaveBeenCalled();
  });

  it("shows a handed-over job where it was handed over and lets the character tell the result once", async () => {
    vi.mocked(agent.talkToCharacter).mockImplementation(async () => {
      jobs = [job()];
      return { reply: "我请助手去看了。" };
    });
    vi.mocked(agent.tellTalkResult).mockResolvedValue({ reply: "是语音服务没开。" });
    show();
    const view = await openWindow();
    fireEvent.click(view.getByRole("button", { name: "没有声音，帮我查原因" }));
    expect(await view.findByText("我请助手去看了。")).toBeVisible();
    const card = await view.findByRole("article", { name: "查明为什么没有声音" });
    expect(card).toHaveTextContent("运行中");
    expect(agent.tellTalkResult).not.toHaveBeenCalled();

    jobs = [
      job({ status: "succeeded", result: { summary: "语音服务没有启动", artifacts: [], effects: [], warnings: [] } }),
    ];
    expect(await view.findByText("是语音服务没开。", {}, { timeout: 4000 })).toBeVisible();
    expect(view.getByText("语音服务没有启动")).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(agent.tellTalkResult).toHaveBeenCalledTimes(1);
    expect(agent.tellTalkResult).toHaveBeenCalledWith("at_1");
  });

  it("answers the assistant's question on the card", async () => {
    jobs = [];
    vi.mocked(agent.talkToCharacter).mockImplementation(async () => {
      jobs = [job({ status: "waiting_input" })];
      events = [
        {
          taskId: "at_1",
          eventSeq: 1,
          schemaVersion: 1,
          timestamp: new Date().toISOString(),
          type: "input.requested",
          payload: {
            inputRequestId: "q1",
            kind: "confirmation",
            question: "要打开语音服务吗？",
            options: [],
            expiresAt: null,
          },
        },
      ];
      return { reply: "交出去了。" };
    });
    const respond = vi.spyOn(agent, "respondInput").mockResolvedValue(job());
    show();
    const view = await openWindow();
    say(view, "没声音");
    const card = within(await view.findByRole("article", { name: "查明为什么没有声音" }));
    expect(await card.findByText("要打开语音服务吗？")).toBeVisible();
    fireEvent.click(card.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(respond).toHaveBeenCalledWith("at_1", { inputRequestId: "q1", value: true }));
  });

  it("marks the picture when an answer comes while the window is closed", async () => {
    let answer: (value: { reply: string }) => void = () => undefined;
    vi.mocked(agent.talkToCharacter).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    show();
    const view = await openWindow();
    say(view, "你好");
    fireEvent.click(view.getByRole("button", { name: "关闭" }));
    answer({ reply: "来了。" });
    fireEvent.click(await screen.findByRole("button", { name: "和Mika快速对话 · 有新消息" }));
    expect(screen.getByText("来了。")).toBeVisible();
    expect(screen.getByRole("button", { name: "和Mika快速对话" })).toBeInTheDocument();
  });

  it("goes on watching a job while the window is closed", async () => {
    vi.mocked(agent.talkToCharacter).mockImplementation(async () => {
      jobs = [job()];
      return { reply: "我去看看。" };
    });
    vi.mocked(agent.tellTalkResult).mockResolvedValue({ reply: "查到了。" });
    show();
    const view = await openWindow();
    say(view, "没声音");
    await view.findByRole("article", { name: "查明为什么没有声音" });
    fireEvent.click(view.getByRole("button", { name: "关闭" }));
    jobs = [job({ status: "succeeded", result: { summary: "好了", artifacts: [], effects: [], warnings: [] } })];
    const avatar = await screen.findByRole("button", { name: "和Mika快速对话 · 有新消息" }, { timeout: 4000 });
    expect(agent.tellTalkResult).toHaveBeenCalledTimes(1);
    fireEvent.click(avatar);
    expect(screen.getByText("查到了。")).toBeVisible();
  });

  it("changes the one character, starts over with them and remembers the choice", async () => {
    vi.mocked(agent.talkToCharacter).mockImplementation(async () => {
      jobs = [job()];
      return { reply: "交出去了。" };
    });
    const { unmount } = show();
    const view = await openWindow();
    say(view, "没声音");
    await view.findByRole("article", { name: "查明为什么没有声音" });

    fireEvent.click(view.getByRole("button", { name: "Mika" }));
    expect(view.queryByRole("radio", { name: "自设" })).toBeNull();
    const rin = view.getByRole("radio", { name: "Rin" });
    fireEvent.pointerDown(rin);
    fireEvent.click(rin);
    expect(view.queryByText("交出去了。")).toBeNull();
    expect(view.queryByRole("radiogroup")).toBeNull();
    // The job belonged to the conversation that was left.
    expect(agent.leaveTalk).toHaveBeenCalledTimes(1);

    vi.mocked(agent.talkToCharacter).mockResolvedValue({ reply: "换我了。" });
    say(view, "你好");
    expect(await view.findByText("换我了。")).toBeVisible();
    expect(agent.talkToCharacter).toHaveBeenLastCalledWith({ fresh: true, name: "Rin", text: "你好", typed: "你好" });
    expect(view.queryByRole("article")).toBeNull();

    unmount();
    show();
    expect(await screen.findByRole("button", { name: "和Rin快速对话" })).toBeInTheDocument();
  });

  it("starts a new conversation on request", async () => {
    show();
    const view = await openWindow();
    say(view, "你好");
    await view.findByText("回：你好");
    fireEvent.click(view.getByRole("button", { name: "新对话" }));
    expect(view.queryByText("回：你好")).toBeNull();
    say(view, "又来了");
    await view.findByText("回：又来了");
    expect(agent.talkToCharacter).toHaveBeenLastCalledWith({
      fresh: true,
      name: "Mika",
      text: "又来了",
      typed: "又来了",
    });
  });

  it("says why no answer came and sends the same line again", async () => {
    vi.mocked(agent.talkToCharacter).mockRejectedValueOnce(
      new PlatformRequestError("timed out", 502, "character_talk_failed", { reason: "timed out" }),
    );
    show();
    const view = await openWindow();
    say(view, "你好");
    expect(await view.findByRole("alert")).toHaveTextContent("没有收到回答：timed out");
    fireEvent.click(view.getByRole("button", { name: "重试" }));
    expect(await view.findByText("回：你好")).toBeVisible();
    expect(view.queryByRole("alert")).toBeNull();
    expect(view.getAllByText("你好")).toHaveLength(1);
  });

  it("tells the character what it missed when the next line is another one", async () => {
    vi.mocked(agent.talkToCharacter).mockRejectedValueOnce(
      new PlatformRequestError("timed out", 502, "character_talk_failed", { reason: "timed out" }),
    );
    show();
    const view = await openWindow();
    say(view, "没声音了");
    await view.findByRole("alert");
    say(view, "在吗");
    await waitFor(() => expect(agent.talkToCharacter).toHaveBeenCalledTimes(2));
    expect(agent.talkToCharacter).toHaveBeenLastCalledWith({
      fresh: false,
      name: "Mika",
      text: "没声音了\n在吗",
      typed: "没声音了\n在吗",
    });
    expect(view.getAllByText("没声音了")).toHaveLength(1);
  });

  it("shows how a job goes, stops it and opens its files in the window itself", async () => {
    const at = { taskId: "at_1", schemaVersion: 1, timestamp: new Date().toISOString() } as const;
    vi.mocked(agent.talkToCharacter).mockImplementation(async () => {
      jobs = [job()];
      events = [
        {
          ...at,
          eventSeq: 1,
          type: "tool.started",
          payload: { callId: "c1", toolName: "read_app_logs", arguments: {} },
        },
      ] as unknown as AgentEvent[];
      return { reply: "我去看看。" };
    });
    const artifact = {
      artifactId: "f1",
      kind: "text",
      mimeType: "text/plain",
      revision: "1",
      size: 5,
      title: "记录.txt",
    };
    const read = vi
      .spyOn(agent, "readArtifact")
      .mockImplementation(async () => ({ artifact, text: "完整的记录" }) as never);
    show();
    const view = await openWindow();
    expect(view.queryByRole("button", { name: /助手/ })).toBeNull(); // the character is the assistant
    say(view, "没声音");
    const card = within(await view.findByRole("article", { name: "查明为什么没有声音" }));

    const steps = card.getByRole("button", { name: "看它怎么做" });
    expect(steps).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(steps);
    expect(steps).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(card.getByRole("button", { name: "停止" }));
    await waitFor(() => expect(agent.cancelTask).toHaveBeenCalledWith("at_1"));

    jobs = [
      job({ status: "succeeded", result: { summary: "好了", artifacts: [artifact], effects: [], warnings: [] } }),
    ] as unknown as AgentTask[];
    fireEvent.click(await card.findByRole("button", { name: /记录\.txt/ }, { timeout: 4000 }));
    expect(await screen.findByText("完整的记录")).toBeVisible();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("puts a picture into words once and sends it with the line", async () => {
    const inWords = vi.fn().mockResolvedValue({ description: "红色的报错" });
    agent.describeImage = inWords;
    vi.mocked(agent.talkToCharacter).mockRejectedValueOnce(
      new PlatformRequestError("timed out", 502, "character_talk_failed", { reason: "timed out" }),
    );
    show();
    const view = await openWindow();
    const box = view.getByRole("textbox", { name: "说点什么" });
    fireEvent.paste(box, { clipboardData: { files: [agentScreenshot()] } });
    loadAgentImage(await view.findByRole("img", { name: "添加图片" }));
    say(view, "这是什么");
    await view.findByRole("alert");
    fireEvent.click(view.getByRole("button", { name: "重试" }));
    await waitFor(() => expect(agent.talkToCharacter).toHaveBeenCalledTimes(2));
    const [first, second] = vi.mocked(agent.talkToCharacter).mock.calls.map(([input]) => input.text);
    // What the picture says is not what the user said, also when the line is sent again.
    expect(vi.mocked(agent.talkToCharacter).mock.calls.map(([input]) => input.typed)).toEqual(["这是什么", "这是什么"]);
    expect(first).toContain("这是什么");
    expect(first).toContain("红色的报错");
    expect(second).toBe(first);
    expect(inWords).toHaveBeenCalledTimes(1);
  });

  it("looks through the characters with the keyboard without leaving the conversation", async () => {
    show();
    const view = await openWindow();
    say(view, "你好");
    await view.findByText("回：你好");
    fireEvent.click(view.getByRole("button", { name: "Mika" }));
    const rin = view.getByRole("radio", { name: "Rin" });
    fireEvent.keyDown(view.getByRole("radio", { name: "Mika" }), { key: "ArrowRight" });
    fireEvent.click(rin);
    expect(rin).toBeChecked();
    expect(agent.leaveTalk).not.toHaveBeenCalled();

    const mika = view.getByRole("radio", { name: "Mika" });
    fireEvent.pointerDown(mika);
    fireEvent.click(mika);
    expect(view.queryByRole("radiogroup")).toBeNull();
    expect(view.getByText("回：你好")).toBeVisible();

    fireEvent.click(view.getByRole("button", { name: "Mika" }));
    fireEvent.keyDown(view.getByRole("radio", { name: "Mika" }), { key: "ArrowRight" });
    fireEvent.click(view.getByRole("radio", { name: "Rin" }));
    fireEvent.keyDown(view.getByRole("radio", { name: "Rin" }), { key: "Enter" });
    expect(await screen.findByRole("button", { name: "和Rin快速对话" })).toBeInTheDocument();
    expect(agent.leaveTalk).toHaveBeenCalledTimes(1);
  });

  it("keeps the conversation while the window is too narrow", async () => {
    vi.unstubAllGlobals();
    const viewport = stubViewport(false);
    show();
    const view = await openWindow();
    say(view, "你好");
    await view.findByText("回：你好");
    viewport.turnTo("phone");
    expect(screen.queryByRole("dialog")).toBeNull();
    viewport.turnTo("wide");
    expect(await screen.findByText("回：你好")).toBeVisible();
    expect(agent.leaveTalk).not.toHaveBeenCalled();
  });

  it("does not take a failed read for having no characters", async () => {
    vi.mocked(getPlatform().characters.list).mockRejectedValueOnce(new Error("offline"));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "快速对话" }));
    const view = within(await screen.findByRole("dialog", { name: "快速对话" }));
    expect(await view.findByText("读不到角色")).toBeVisible();
    fireEvent.click(view.getByRole("button", { name: "重试" }));
    expect(await view.findByRole("textbox", { name: "说点什么" })).toBeVisible();
  });

  it("leads to the characters when there is nobody to talk to", async () => {
    vi.mocked(getPlatform().characters.list).mockResolvedValue([cast[0]]);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "快速对话" }));
    const view = within(await screen.findByRole("dialog", { name: "快速对话" }));
    expect(view.queryByRole("textbox")).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "去选角色" }));
    expect(screen.getByTestId("path")).toHaveTextContent(/^\/settings\/(onboarding|characters)$/);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("leads to the AI service when none is connected", async () => {
    vi.mocked(agent.talkToCharacter).mockRejectedValue(
      new PlatformRequestError("not set up", 409, "llm_config_incomplete"),
    );
    show();
    const view = await openWindow();
    say(view, "你好");
    fireEvent.click(await view.findByRole("button", { name: "去连上 AI" }));
    expect(screen.getByTestId("path")).toHaveTextContent(/^\/settings\/(onboarding|api)$/);
  });

  it("stays off the phone", async () => {
    stubViewport(true);
    show();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("button")).toBeNull();
    expect(getPlatform().characters.list).not.toHaveBeenCalled();
  });
});
