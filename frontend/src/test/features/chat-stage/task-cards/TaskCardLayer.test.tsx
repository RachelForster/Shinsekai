import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { emptyTranscript, mergeAgentEvents } from "../../../../entities/agent/events";
import { TaskCard } from "../../../../features/chat-stage/task-cards/TaskCard";
import { TaskCardLayer } from "../../../../features/chat-stage/task-cards/TaskCardLayer";
import { useAgentWorkWindow } from "../../../../features/chat-stage/hooks/useAgentWorkWindow";
import {
  chatTaskCards,
  IDLE_POLL_MS,
  useChatTaskCards,
} from "../../../../features/chat-stage/task-cards/useChatTaskCards";
import { I18nProvider } from "../../../../shared/i18n";
import { createAgentPreviewPlatform } from "../../../../shared/platform/agentPreviewPlatform";
import type { AgentEvent, AgentOrigin, AgentTask } from "../../../../shared/platform/agentTypes";
import { PlatformRequestError } from "../../../../shared/platform/errors";

const mocks = vi.hoisted(() => ({ getPlatform: vi.fn() }));
vi.mock("../../../../shared/platform/platform", () => ({ getPlatform: mocks.getPlatform }));

const scope = { conversationId: "conv-1", branchId: "main" };
const origin: AgentOrigin = {
  kind: "roleplay",
  callerId: "roleplay:ci_1",
  conversationId: "conv-1",
  branchId: "main",
  chatInstanceId: "ci_1",
  sourceTurnId: "turn-1",
  contextEpoch: 0,
};
const now = new Date().toISOString();

function task(taskId: string, overrides: Partial<AgentTask> = {}): AgentTask {
  return {
    taskId,
    sessionId: "as_1",
    requestId: `request-${taskId}`,
    input: { text: `Job ${taskId}` },
    status: "running",
    createdAt: now,
    updatedAt: now,
    result: null,
    error: null,
    origin,
    ...overrides,
  };
}

let api: {
  listChatTasks: Mock;
  readEvents: Mock;
  respondInput: Mock;
  runtime: Mock;
};
let history: Record<string, AgentEvent[]>;

function events(taskId: string, ...items: Array<[string, Record<string, unknown>]>) {
  history[taskId] = items.map(([type, payload], index) => ({
    taskId,
    eventSeq: index + 1,
    schemaVersion: 1,
    timestamp: now,
    type,
    payload,
  }));
}

function renderLayer(phoneLayout = false) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      <I18nProvider language="en">
        <TaskCardLayer phoneLayout={phoneLayout} />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

function StageWithWindow() {
  return <TaskCardLayer work={useAgentWorkWindow()} />;
}

const confirmation = {
  inputRequestId: "confirm-1",
  kind: "confirmation",
  question: "Allow characters.save?",
  options: [],
  expiresAt: null,
  messageKey: "agent.confirm.hostWrite",
  messageParams: { tool: "shinsekai.bridge.write", operation: "characters.save", detail: "character.name=Mika" },
};

beforeEach(() => {
  window.localStorage.clear();
  history = {};
  api = {
    listChatTasks: vi.fn(),
    readEvents: vi.fn(async (taskId: string, afterSeq: number) => {
      const all = history[taskId] ?? [];
      return { taskId, events: all.filter((event) => event.eventSeq > afterSeq), nextSeq: all.length };
    }),
    respondInput: vi.fn(async () => task("t1")),
    runtime: vi.fn(async () => ({ state: "ready", approvalLevel: "manual" })),
  };
  mocks.getPlatform.mockReturnValue({ agent: api });
});

afterEach(() => vi.useRealTimers());

describe("stage task cards", () => {
  it("renders nothing while the chat has no task", async () => {
    api.listChatTasks.mockResolvedValue({ scope, tasks: [] });
    const { container } = renderLayer();
    await waitFor(() => expect(api.listChatTasks).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing when the host has no agent runtime, as on Android or in preview", async () => {
    api.listChatTasks
      .mockResolvedValueOnce({ scope, tasks: [task("t1")] })
      .mockRejectedValue(new PlatformRequestError("Agent runtime is unavailable", 503, "BACKEND_UNAVAILABLE"));
    const { container, unmount } = renderLayer();
    expect(await screen.findByRole("article")).toBeInTheDocument();
    await waitFor(() => expect(container).toBeEmptyDOMElement(), { timeout: 3000 });
    unmount();

    const preview = createAgentPreviewPlatform();
    preview.listChatTasks = vi.fn(preview.listChatTasks);
    mocks.getPlatform.mockReturnValue({ agent: preview });
    const standalone = renderLayer();
    await waitFor(() => expect(preview.listChatTasks).toHaveBeenCalled());
    await act(async () => undefined);
    expect(standalone.container).toBeEmptyDOMElement();
  });

  it("shows only the current chat's tasks", async () => {
    api.listChatTasks.mockResolvedValue({
      scope,
      tasks: [
        task("mine"),
        task("other-chat", { origin: { ...origin, conversationId: "conv-2" } }),
        task("other-branch", { origin: { ...origin, branchId: "side" } }),
        task("drawer", { origin: { kind: "user", callerId: "shinsekai-assistant" } }),
      ],
    });
    renderLayer();
    expect(await screen.findByText("Job mine")).toBeInTheDocument();
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.queryByText("Job other-chat")).not.toBeInTheDocument();
    expect(screen.queryByText("Job other-branch")).not.toBeInTheDocument();
    expect(screen.queryByText("Job drawer")).not.toBeInTheDocument();
  });

  it("asks for a confirmation with two buttons and answers with the original request id", async () => {
    events("t1", ["input.requested", confirmation]);
    api.listChatTasks.mockResolvedValue({ scope, tasks: [task("t1", { status: "waiting_input" })] });
    renderLayer();
    const box = await screen.findByRole("region", { name: /changes app data/ });
    expect(box).toHaveTextContent("character.name=Mika");
    expect(within(screen.getByRole("article")).queryByRole("button", { name: "Confirm" })).not.toBeInTheDocument();
    // A key pressed for the chat must not approve anything.
    expect(box).not.toContainElement(document.activeElement as HTMLElement);
    expect(within(box).getByRole("button", { name: "Decline" })).toBeEnabled();
    fireEvent.click(within(box).getByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(api.respondInput).toHaveBeenCalledWith("t1", { inputRequestId: "confirm-1", value: true }),
    );
    await waitFor(() => expect(api.listChatTasks).toHaveBeenCalledTimes(2));
  });

  it("shows a text question with a reply box and sends the answer with the question id", async () => {
    events("t1", [
      "input.requested",
      { inputRequestId: "ask-1", kind: "question", question: "Which folder?", options: [], expiresAt: null },
    ]);
    api.listChatTasks.mockResolvedValue({ scope, tasks: [task("t1", { status: "waiting_input" })] });
    renderLayer();
    expect(await screen.findByRole("region", { name: "Which folder?" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Which folder?" }), { target: { value: "Downloads" } });
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    await waitFor(() =>
      expect(api.respondInput).toHaveBeenCalledWith("t1", { inputRequestId: "ask-1", value: "Downloads" }),
    );
  });

  it("disables the answer once the host expired the question", async () => {
    events("t1", ["input.requested", confirmation], ["input.expired", { inputRequestId: "confirm-1" }]);
    api.listChatTasks.mockResolvedValue({ scope, tasks: [task("t1")] });
    renderLayer();
    expect(await screen.findByText("Expired")).toBeInTheDocument();
    expect(screen.getByText("This question has expired.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Decline" })).toBeDisabled();
  });

  it("folds a long result and expands it in full", async () => {
    const summary = `Findings:\n${"A long line of findings. ".repeat(30)}\nThe end.`;
    api.listChatTasks.mockResolvedValue({
      scope,
      tasks: [
        task("t1", {
          status: "succeeded",
          result: {
            summary,
            artifacts: [],
            effects: [
              {
                callId: "w1",
                toolName: "write",
                state: "applied",
                description: "File change made by the agent",
                resourceRef: "C:/notes/report.md",
              },
            ],
            warnings: [],
          },
        }),
      ],
    });
    renderLayer();
    const toggle = await screen.findByRole("button", { name: "Show full result" });
    const result = screen.getByRole("region", { name: "Result" });
    expect(result).toHaveAttribute("data-expanded", "false");
    expect(result).toHaveTextContent("The end.");
    fireEvent.click(toggle);
    expect(result).toHaveAttribute("data-expanded", "true");
    expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");
    expect(within(screen.getByRole("region", { name: "Output files" })).getByText("C:/notes/report.md")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Hide this card" }));
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
  });

  it("draws one card per root task and lists each attempt", async () => {
    api.listChatTasks.mockResolvedValue({
      scope,
      tasks: [
        task("child", {
          parentTaskId: "parent",
          rootTaskId: "parent",
          createdAt: new Date(Date.now() + 1000).toISOString(),
        }),
        task("parent", {
          status: "interrupted",
          escalatedTo: "child",
          error: { code: "ESCALATED", message: "Escalated" },
        }),
      ],
    });
    events("child", [
      "activity.updated",
      { activityId: "a1", kind: "tool", name: "read", status: "running", target: "C:/notes/a.txt" },
    ]);
    renderLayer();
    const card = await screen.findByRole("article");
    expect(screen.getAllByRole("article")).toHaveLength(1);
    const attempts = within(card).getByRole("list", { name: "Attempts" });
    expect(attempts).toHaveTextContent("Attempt 1: Interrupted");
    expect(attempts).toHaveTextContent("Attempt 2: Running");
    expect(await within(card).findByText("Reading a file")).toBeInTheDocument();
    expect(within(card).getByText("C:/notes/a.txt")).toBeInTheDocument();
    expect(api.readEvents).not.toHaveBeenCalledWith("parent", expect.anything(), expect.anything());
  });

  it("says what goes on between two steps, how long it takes and how many are done, until the job ends", async () => {
    const createdAt = new Date(Date.now() - 65_000).toISOString();
    api.listChatTasks.mockResolvedValue({ scope, tasks: [task("t1", { createdAt })] });
    const read = { activityId: "a1", kind: "tool", name: "read", target: "a.txt" };
    events(
      "t1",
      ["activity.updated", { ...read, status: "running" }],
      ["activity.updated", { ...read, status: "succeeded" }],
    );
    renderLayer();
    const card = await screen.findByRole("article");
    expect(within(card).getByText("Working out the next step")).toBeInTheDocument();
    expect(within(card).getByText("Steps done: 1")).toBeInTheDocument();
    expect(within(card).getByRole("timer")).toHaveTextContent(/^1:0\d$/);

    api.listChatTasks.mockResolvedValue({ scope, tasks: [task("t1", { createdAt, status: "succeeded" })] });
    await waitFor(() => expect(within(card).queryByRole("timer")).toBeNull(), { timeout: 3000 });
  });

  it("keeps the stack open while a question waits, and folds it otherwise", async () => {
    api.listChatTasks.mockResolvedValue({ scope, tasks: [task("t1")] });
    renderLayer();
    const toggle = await screen.findByRole("button", { name: "Collapse task cards" });
    fireEvent.click(toggle);
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show task cards" })).toHaveTextContent("Tasks 1");
  });

  it("keeps a question in sight when the cards are folded away", async () => {
    events("t1", ["input.requested", confirmation]);
    api.listChatTasks.mockResolvedValue({ scope, tasks: [task("t1", { status: "waiting_input" })] });
    renderLayer();
    expect(await screen.findByRole("button", { name: "Confirm" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Collapse task cards" }));
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeEnabled();
  });

  it("puts a question aside without answering it and brings it back from the card", async () => {
    events("t1", ["input.requested", confirmation]);
    api.listChatTasks.mockResolvedValue({ scope, tasks: [task("t1", { status: "waiting_input" })] });
    renderLayer();
    fireEvent.click(await screen.findByRole("button", { name: "Put aside for now" }));
    expect(screen.queryByRole("button", { name: "Confirm" })).not.toBeInTheDocument();
    expect(api.respondInput).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("article")).getByRole("button", { name: "Answer" }));
    expect(screen.getByRole("button", { name: "Confirm" })).toBeEnabled();
  });

  it.each(["ask-2", confirmation.inputRequestId])(
    "keeps questions separate across tasks with ID %s",
    async (inputRequestId) => {
      const options = [
        { label: "By day", value: "day" },
        { label: "By month", value: "month" },
      ];
      events("t1", ["input.requested", confirmation]);
      events("t2", ["input.requested", { inputRequestId, kind: "question", question: "How?", options }]);
      api.listChatTasks.mockResolvedValue({
        scope,
        tasks: [task("t1", { status: "waiting_input" }), task("t2", { status: "waiting_input" })],
      });
      renderLayer();
      expect(await screen.findByText("1 more after this")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Put aside for now" }));
      fireEvent.click(within(screen.getByRole("region", { name: "How?" })).getByRole("button", { name: "By month" }));
      await waitFor(() => expect(api.respondInput).toHaveBeenCalledWith("t2", { inputRequestId, value: "month" }));
    },
  );

  it("opens the work window for a new task and gives the cards back when it is closed", async () => {
    const steps = [
      { title: "Find the log", status: "completed" },
      { title: "Read it", status: "in_progress" },
    ];
    events(
      "t1",
      ["tool.started", { call: { callId: "p1", name: "shinsekai.plan", arguments: { steps } } }],
      ["thinking.delta", { messageId: "m1", delta: "The log comes first." }],
      ["input.requested", confirmation],
    );
    api.listChatTasks.mockResolvedValue({ scope, tasks: [task("t1", { status: "waiting_input" })] });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider language="en">
          <StageWithWindow />
        </I18nProvider>
      </QueryClientProvider>,
    );
    const close = await screen.findByRole("button", { name: "Close the assistant's work window" });
    expect(screen.getByText("The log comes first.")).toBeInTheDocument();
    expect(screen.getByText("Read it")).toBeInTheDocument();
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeEnabled();
    fireEvent.click(close);
    expect(screen.getByRole("article")).toBeInTheDocument();
    expect(screen.queryByText("The log comes first.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeEnabled();
  });

  it("keeps the work window closed across stage reloads while still showing approvals", async () => {
    const view = () =>
      render(
        <QueryClientProvider client={new QueryClient()}>
          <I18nProvider language="en">
            <StageWithWindow />
          </I18nProvider>
        </QueryClientProvider>,
      );
    const close = { name: "Close the assistant's work window" };
    api.listChatTasks.mockResolvedValue({ scope, tasks: [task("t1")] });
    const first = view();
    fireEvent.keyDown(await screen.findByRole("button", close), { key: "Escape" });
    expect(screen.queryByRole("button", close)).not.toBeInTheDocument();
    first.unmount();

    events("t1", ["input.requested", confirmation]);
    api.listChatTasks.mockResolvedValue({ scope, tasks: [task("t1", { status: "waiting_input" })] });
    view();
    expect(await screen.findByRole("button", { name: "Confirm" })).toBeEnabled();
    expect(screen.queryByRole("button", close)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Watch it work" }));
    expect(await screen.findByRole("button", close)).toBeEnabled();
    expect(api.respondInput).not.toHaveBeenCalled();
  });

  it("shows only the question on the small phone stage", async () => {
    events("t1", ["input.requested", confirmation]);
    api.listChatTasks.mockResolvedValue({ scope, tasks: [task("t1", { status: "waiting_input" })] });
    renderLayer(true);
    expect(await screen.findByRole("button", { name: "Confirm" })).toBeEnabled();
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
  });

  it("keeps a closed card closed when the stage is opened again", async () => {
    const failed = { code: "BACKEND_UNAVAILABLE", message: "failed", retryable: false, details: {} };
    api.listChatTasks.mockResolvedValue({ scope, tasks: [task("broken", { status: "failed", error: failed })] });
    const first = renderLayer();
    fireEvent.click(await screen.findByRole("button", { name: "Hide this card" }));
    expect(screen.queryByText("Job broken")).not.toBeInTheDocument();
    first.unmount();

    api.listChatTasks.mockResolvedValue({
      scope,
      tasks: [task("broken", { status: "failed", error: failed }), task("other", { status: "failed", error: failed })],
    });
    renderLayer();
    expect(await screen.findByText("Job other")).toBeInTheDocument();
    expect(screen.queryByText("Job broken")).not.toBeInTheDocument();
  });

  it("polls quickly only while a card's task is active", async () => {
    vi.useFakeTimers();
    const flush = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    api.listChatTasks.mockResolvedValue({
      scope,
      tasks: [
        task("done", { status: "succeeded", result: { summary: "ok", artifacts: [], effects: [], warnings: [] } }),
      ],
    });
    const idle = renderLayer();
    await flush(0);
    expect(api.listChatTasks).toHaveBeenCalledTimes(1);
    await flush(IDLE_POLL_MS - 500);
    expect(api.listChatTasks).toHaveBeenCalledTimes(1);
    await flush(500);
    expect(api.listChatTasks).toHaveBeenCalledTimes(2);
    idle.unmount();

    api.listChatTasks.mockClear();
    api.listChatTasks.mockResolvedValue({ scope, tasks: [task("busy")] });
    renderLayer();
    await flush(0);
    await flush(1000);
    expect(api.listChatTasks).toHaveBeenCalledTimes(2);
  });

  it("keeps every finished job of a conversation that is read back, and only the latest ones on the stage", () => {
    const old = new Date(Date.now() - 24 * 3600_000).toISOString();
    const tasks = ["a", "b", "c", "d"].map((id) => task(id, { status: "succeeded", updatedAt: old }));
    expect(chatTaskCards({ scope, tasks })).toHaveLength(0);
    expect(chatTaskCards({ scope, tasks }, Date.now(), true)).toHaveLength(4);
  });

  it("offers the steps of a finished job only when there were any, and its result once", () => {
    const show = (steps: AgentEvent[]) => {
      const head = task("done", {
        status: "succeeded",
        result: { summary: "All fine.", artifacts: [], effects: [], warnings: [] },
      });
      const transcript = mergeAgentEvents(emptyTranscript("done"), { taskId: "done", events: steps, nextSeq: 9 });
      return render(
        <QueryClientProvider client={new QueryClient()}>
          <I18nProvider language="en">
            <TaskCard
              alone
              card={{ attempts: [head], head, rootTaskId: "done", transcript }}
              onAnswered={vi.fn()}
              onDismiss={vi.fn()}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );
    };
    const step = (kind: string, name: string) =>
      ["activity.updated", { activityId: name, kind, name, status: "succeeded", target: "" }] as [
        string,
        Record<string, unknown>,
      ];
    const answer = ["message.completed", { messageId: "m", text: "All fine." }] as [string, Record<string, unknown>];
    events("done", step("model", "responding"), answer);
    const { unmount } = show(history.done);
    expect(screen.queryByRole("button", { name: "Watch it work" })).toBeNull();
    unmount();

    events("done", step("model", "responding"), step("tool", "logs.read"), answer);
    show(history.done);
    fireEvent.click(screen.getByRole("button", { name: "Watch it work" }));
    expect(within(screen.getByRole("list", { name: "Thinking and actions" })).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getAllByText("All fine.")).toHaveLength(1);
  });

  it("goes on asking about a running job after one failed answer, also with nobody watching", async () => {
    vi.useFakeTimers();
    api.listChatTasks.mockResolvedValue({ scope, tasks: [task("busy")] });
    const { rerender } = renderHook(({ watching }) => useChatTaskCards({ watching }), {
      initialProps: { watching: true },
    });
    await act(() => vi.advanceTimersByTimeAsync(0));
    rerender({ watching: false });
    api.listChatTasks.mockRejectedValueOnce(new Error("offline"));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    api.listChatTasks.mockClear();
    await act(() => vi.advanceTimersByTimeAsync(IDLE_POLL_MS));
    expect(api.listChatTasks).toHaveBeenCalled();
  });
});
