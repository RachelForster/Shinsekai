import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { InputPrompt } from "../../../../entities/agent/ui/InputPrompt";
import { TaskError } from "../../../../entities/agent/ui/TaskError";
import { I18nProvider } from "../../../../shared/i18n/I18nProvider";
import type { AgentInputRequest } from "../../../../shared/platform/agentTypes";

const respondInput = vi.hoisted(() => vi.fn());
vi.mock("../../../../entities/agent/repository", () => ({ agentApi: () => ({ respondInput }) }));

const base: AgentInputRequest = {
  inputRequestId: "input-1",
  kind: "confirmation",
  question: "Allow the agent to read outside its authorized folders?\nC:/private/a.txt",
  options: [],
  expiresAt: null,
};

function renderPrompt(request: AgentInputRequest, language: "zh_CN" | "en" = "zh_CN", expired?: boolean) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider language={language}>
        <InputPrompt expired={expired} onAnswered={() => undefined} request={request} taskId="task-1" />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("agent input prompt", () => {
  it("renders host confirmations from the dictionary with their parameters", async () => {
    respondInput.mockResolvedValue({});
    renderPrompt({
      ...base,
      messageKey: "agent.confirm.readOutside",
      messageParams: { path: "C:/private/a.txt", tool: "read" },
    });
    expect(screen.getByText(/允许助手读取授权文件夹以外的内容吗/)).toHaveTextContent("C:/private/a.txt");
    fireEvent.click(screen.getByRole("button", { name: "拒绝" }));
    await waitFor(() =>
      expect(respondInput).toHaveBeenCalledWith("task-1", { inputRequestId: "input-1", value: false }),
    );
  });

  it.each([
    ["agent.confirm.hostWrite", /changes app data/],
    ["agent.confirm.hostSend", /goes online or sends data/],
    ["agent.confirm.hostCost", /may cost money/],
    ["agent.confirm.hostUnknown", /not declared/],
  ])("asks before an app operation with %s and shows what it targets", async (messageKey, effect) => {
    respondInput.mockResolvedValue({});
    renderPrompt(
      {
        ...base,
        question: "Allow the assistant to run characters.save (write)?",
        messageKey,
        messageParams: { tool: "shinsekai.bridge.write", operation: "characters.save", detail: "character.name=Mika" },
      },
      "en",
    );
    const question = screen.getByText(effect);
    expect(question).toHaveTextContent("characters.save");
    expect(question).toHaveTextContent("character.name=Mika");
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(respondInput).toHaveBeenCalledWith("task-1", { inputRequestId: "input-1", value: true }),
    );
  });

  it("falls back to the plain question for unknown or missing keys", () => {
    renderPrompt({ ...base, messageKey: "agent.confirm.notAKey" }, "en");
    expect(screen.getByText(/Allow the agent to read outside/)).toBeInTheDocument();
  });

  it("disables every answer once the host reports the question expired", () => {
    renderPrompt(base, "en", true);
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Decline" })).toBeDisabled();
    expect(screen.getByText("This question has expired.")).toBeInTheDocument();
  });

  it("explains escalated and blocked hand-offs", () => {
    const { rerender } = render(
      <I18nProvider language="en">
        <TaskError error={{ code: "ESCALATED", message: "Escalated to deep-task" }} />
      </I18nProvider>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("handed over to a deep task");
    rerender(
      <I18nProvider language="en">
        <TaskError error={{ code: "HANDOFF_BLOCKED", message: "Workers did not exit" }} />
      </I18nProvider>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("paused, not handed over");
  });

  it.each([
    ["zh_CN", "没有「gone」这个执行器"],
    ["en", "no executor named “gone”"],
    ["ja", "実行プログラム「gone」"],
  ] as const)("says in %s that this version lacks the task's executor", (language, text) => {
    render(
      <I18nProvider language={language}>
        <TaskError
          error={{
            code: "CAPABILITY_UNSUPPORTED",
            message: "No task adapter for executor 'gone'",
            details: { reason: "executor_unknown", executor: "gone" },
          }}
        />
      </I18nProvider>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(text);
  });
});
