import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { TaskCardLayer } from "../../../../features/chat-stage/task-cards/TaskCardLayer";
import { I18nProvider } from "../../../../shared/i18n";
import type { AgentOrigin, AgentTask, AgentTaskStatus } from "../../../../shared/platform/agentTypes";
import { PlatformRequestError } from "../../../../shared/platform/errors";

const mocks = vi.hoisted(() => ({ getPlatform: vi.fn() }));
vi.mock("../../../../shared/platform/platform", () => ({ getPlatform: mocks.getPlatform }));

const scope = { conversationId: "conv-1", branchId: "main" };
const origin: AgentOrigin = { kind: "roleplay", callerId: "roleplay:ci_1", conversationId: "conv-1", branchId: "main" };
const now = new Date().toISOString();

function task(taskId: string, status: AgentTaskStatus): AgentTask {
  const result =
    status === "succeeded" ? { summary: "Renamed 3 files.", artifacts: [], effects: [], warnings: [] } : null;
  return {
    taskId,
    sessionId: "as_1",
    requestId: `request-${taskId}`,
    input: { text: `Job ${taskId}` },
    status,
    createdAt: now,
    updatedAt: now,
    result,
    error: null,
    origin,
  };
}

let api: { listChatTasks: Mock; readEvents: Mock; replayChatTask: Mock };

function renderLayer() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      <I18nProvider language="en">
        <TaskCardLayer />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

const REPLAY = "Have the character say it again";

beforeEach(() => {
  api = {
    listChatTasks: vi.fn(),
    readEvents: vi.fn(async (taskId: string) => ({ taskId, events: [], nextSeq: 0 })),
    replayChatTask: vi.fn(async () => ({ accepted: true })),
  };
  mocks.getPlatform.mockReturnValue({ agent: api });
});

describe("say it again on a finished task card", () => {
  it("asks the running chat once per click and waits for each request", async () => {
    let answer: (value: { accepted: boolean }) => void = () => undefined;
    api.replayChatTask.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    api.listChatTasks.mockResolvedValue({ scope, tasks: [task("done", "succeeded")], replay: true });
    renderLayer();
    const button = await screen.findByRole("button", { name: REPLAY });

    fireEvent.click(button);
    fireEvent.click(button); // a double click while the first request is under way
    await waitFor(() => expect(button).toBeDisabled());
    expect(api.replayChatTask).toHaveBeenCalledTimes(1);
    expect(api.replayChatTask).toHaveBeenCalledWith("done");

    answer({ accepted: true });
    expect(await screen.findByRole("status")).toHaveTextContent("once the chat is free");
    expect(button).toBeEnabled();
  });

  it("is offered only on finished tasks of a chat that can take it", async () => {
    api.listChatTasks.mockResolvedValue({ scope, tasks: [task("busy", "running"), task("done", "failed")] });
    renderLayer();
    await screen.findByText("Job done");
    expect(screen.queryByRole("button", { name: REPLAY })).not.toBeInTheDocument(); // the list says no

    api.listChatTasks.mockResolvedValue({
      scope,
      tasks: [task("busy", "running"), task("done", "failed")],
      replay: true,
    });
    renderLayer();
    const cards = await screen.findAllByRole("article");
    const offered = await waitFor(() => {
      const found = screen.getAllByRole("button", { name: REPLAY });
      expect(found).toHaveLength(1);
      return found;
    });
    expect(
      cards.some(
        (card) => within(card).queryByText("Job busy") && within(card).queryByRole("button", { name: REPLAY }),
      ),
    ).toBe(false);
    expect(offered[0].closest("article")).toHaveTextContent("Job done");
  });

  it("disappears when the host has no runtime for it", async () => {
    api.replayChatTask.mockRejectedValue(
      new PlatformRequestError("Agent runtime is unavailable", 503, "BACKEND_UNAVAILABLE"),
    );
    api.listChatTasks.mockResolvedValue({ scope, tasks: [task("done", "succeeded")], replay: true });
    renderLayer();
    fireEvent.click(await screen.findByRole("button", { name: REPLAY }));
    await waitFor(() => expect(screen.queryByRole("button", { name: REPLAY })).not.toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says why the chat could not take it", async () => {
    api.replayChatTask.mockRejectedValue(new PlatformRequestError("no result", 409, "agent_report_replay_unavailable"));
    api.listChatTasks.mockResolvedValue({ scope, tasks: [task("done", "succeeded")], replay: true });
    renderLayer();
    fireEvent.click(await screen.findByRole("button", { name: REPLAY }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This task has no result the character can say again.");
    expect(screen.getByRole("button", { name: REPLAY })).toBeEnabled();
  });
});
