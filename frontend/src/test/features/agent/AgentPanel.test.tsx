import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadAgentImage } from "./loadAgentImage";
import { AgentPanel } from "../../../features/agent/AgentPanel";
import { AgentDrawer } from "../../../features/agent/AgentDrawer";
import { createAgentPreviewPlatform } from "../../../shared/platform/agentPreviewPlatform";
import type { AgentEvent, AgentPlatform, AgentTask } from "../../../shared/platform/agentTypes";
import { I18nProvider } from "../../../shared/i18n";

const mocks = vi.hoisted(() => ({ getPlatform: vi.fn() }));
vi.mock("../../../shared/platform/platform", () => ({ getPlatform: mocks.getPlatform }));
let api: AgentPlatform;

function renderPanel(drawer = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const wrap = (open = true) => (
    <QueryClientProvider client={client}>
      <I18nProvider language="en">
        <MemoryRouter>{drawer ? <AgentDrawer onClose={vi.fn()} open={open} /> : <AgentPanel />}</MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>
  );
  const result = render(wrap());
  return { ...result, client, hide: () => result.rerender(wrap(false)), show: () => result.rerender(wrap(true)) };
}

describe("Agent conversation", () => {
  beforeEach(() => {
    api = createAgentPreviewPlatform();
    api.submitTask = vi.fn(api.submitTask);
    api.cancelTask = vi.fn(api.cancelTask);
    mocks.getPlatform.mockReturnValue({ agent: api });
  });

  it.each([true, false])("checks whether the paused queue needs the built-in model (%s)", async (needsBuiltin) => {
    const snapshot = await api.runtime();
    api.runtime = vi.fn().mockResolvedValue({
      ...snapshot,
      queuePaused: true,
      queueNeedsBuiltin: needsBuiltin,
      modelRef: null,
      configurationChanged: true,
    });
    renderPanel();
    const resume = await screen.findByRole("button", { name: "Resume queued tasks" });
    expect(screen.getByRole("button", { name: "New session" })).toBeDisabled();
    if (needsBuiltin) expect(resume).toBeDisabled();
    else expect(resume).toBeEnabled();
  });

  it("explains missing built-in settings without blocking external tasks", async () => {
    const snapshot = await api.runtime();
    api.runtime = vi.fn().mockResolvedValue({
      ...snapshot,
      modelRef: null,
      executors: [{ id: "builtin", configured: false }],
    });
    renderPanel();
    await screen.findByText(/External executors use their own accounts/);
    expect(screen.getByRole("button", { name: "New session" })).toBeDisabled();
  });

  const screenshot = () =>
    new File(
      [
        Uint8Array.from(
          atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII="),
          (c) => c.charCodeAt(0),
        ),
      ],
      "shot.png",
      { type: "image/png" },
    );
  async function pasteScreenshot(load = true) {
    await api.createSession();
    renderPanel();
    const box = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.paste(box, { clipboardData: { files: [screenshot()] } });
    const img = await screen.findByRole("img", { name: "Attach image" });
    const send = screen.getByRole("button", { name: "Send" });
    if (load) {
      loadAgentImage(img);
      await waitFor(() => expect(send).toBeEnabled());
    }
    return { box, send, img };
  }

  it("keeps paste local, supports removal and isolates image drafts", async () => {
    api.describeImage = vi.fn();
    await pasteScreenshot();
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    await waitFor(() => expect(screen.queryByRole("img", { name: "Attach image" })).toBeNull());
    fireEvent.click(screen.getByRole("tab", { name: "Session 1" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove image" }));
    expect(screen.queryByRole("img", { name: "Attach image" })).toBeNull();
    expect(api.describeImage).not.toHaveBeenCalled();
    expect(api.submitTask).not.toHaveBeenCalled();
  });
  it("keeps the screenshot after vision failure without exposing provider details", async () => {
    api.describeImage = vi.fn().mockRejectedValue(new Error("SECRET_TOKEN"));
    const { send, box } = await pasteScreenshot();
    fireEvent.change(box, { target: { value: "What failed?" } });
    fireEvent.click(send);
    await screen.findByText(/Could not read the image/);
    expect(screen.queryByText(/SECRET_TOKEN/)).toBeNull();
    expect(box).toHaveValue("What failed?");
    expect(screen.getByRole("img", { name: "Attach image" })).toBeInTheDocument();
    expect(api.submitTask).not.toHaveBeenCalled();
  });
  it("retries image-only tasks using the same description and request ID", async () => {
    api.describeImage = vi.fn().mockResolvedValue({ description: "Error E42" });
    vi.mocked(api.submitTask).mockRejectedValueOnce(new Error("secret"));
    const { send, box } = await pasteScreenshot();
    fireEvent.click(send);
    await screen.findByText(/Could not send/);
    fireEvent.change(box, { target: { value: "temporary edit" } });
    fireEvent.change(box, { target: { value: "" } });
    fireEvent.click(send);
    await waitFor(() => expect(api.submitTask).toHaveBeenCalledTimes(2));
    const calls = vi.mocked(api.submitTask).mock.calls;
    expect(calls[0]).toEqual(calls[1]);
    expect(calls[0][1].text).toContain("Error E42");
    expect(calls[0][1].text).not.toContain("base64");
    expect(api.describeImage).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("img", { name: "Attach image" })).toBeNull());
  });
  it("sends a new request when the question actually changes after failure", async () => {
    api.describeImage = vi.fn().mockResolvedValue({ description: "Error E42" });
    vi.mocked(api.submitTask).mockRejectedValueOnce(new Error("secret"));
    const { send, box } = await pasteScreenshot();
    fireEvent.click(send);
    await screen.findByText(/Could not send/);
    fireEvent.change(box, { target: { value: "How do I fix this?" } });
    fireEvent.click(send);
    await waitFor(() => expect(api.submitTask).toHaveBeenCalledTimes(2));
    const [first, second] = vi.mocked(api.submitTask).mock.calls;
    expect(second[1].requestId).not.toBe(first[1].requestId);
    expect(second[1].text).toContain("How do I fix this?");
  });
  it("collapses image context, formats escaped lines and keeps previews local", async () => {
    api.describeImage = vi
      .fn()
      .mockResolvedValue({ description: "### Error\n\n**E42**\n\n![tracking](https://example.org/pixel)" });
    const { send, box, img } = await pasteScreenshot(false);
    fireEvent.change(box, { target: { value: "Why?" } });
    expect(send).toBeDisabled();
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.submit(box.closest("form")!);
    expect(api.describeImage).not.toHaveBeenCalled();
    loadAgentImage(img);
    expect(send).toBeEnabled();
    fireEvent.click(send);
    const summary = await screen.findByText("Image description");
    expect(api.describeImage).toHaveBeenCalledTimes(1);
    expect(summary.closest("details")).not.toHaveAttribute("open");
    expect(screen.getByText("Why?")).toBeVisible();
    expect(screen.getByRole("img", { name: "Sent image" })).toHaveAttribute("src", "data:image/webp;base64,thumb");
    fireEvent.click(summary);
    expect(screen.getByText("E42").tagName).toBe("STRONG");
    expect(screen.queryByAltText("tracking")).toBeNull();
    expect(vi.mocked(api.submitTask).mock.calls[0][1].text).not.toContain("base64");
  });
  it("rejects unsupported and oversized drops before reading them", async () => {
    await api.createSession();
    renderPanel();
    const box = await screen.findByRole("textbox", { name: "Message" });
    for (const file of [new File(["x"], "x.svg", { type: "image/svg+xml" }), { type: "image/jpeg", size: 16777217 }]) {
      fireEvent.drop(box, { dataTransfer: { files: [file] } });
      expect(await screen.findByText(/16 MiB/)).toBeInTheDocument();
    }
    expect(api.submitTask).not.toHaveBeenCalled();
  });
  it("creates one tab per session, selects new tabs, and preserves each draft", async () => {
    renderPanel();
    const create = await screen.findByRole("button", { name: "New session" });
    await waitFor(() => expect(create).toBeEnabled());
    expect(screen.queryByRole("textbox", { name: "Message" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument();
    fireEvent.click(create);
    const first = await screen.findByRole("tab", { name: "Session 1" });
    await waitFor(() => expect(first).toHaveAttribute("aria-selected", "true"));
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "first draft" } });
    fireEvent.click(create);
    const second = await screen.findByRole("tab", { name: "Session 2" });
    await waitFor(() => expect(second).toHaveAttribute("aria-selected", "true"));
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("");
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "second draft" } });
    fireEvent.click(first);
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("first draft");
    fireEvent.click(second);
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("second draft");
    fireEvent.click(screen.getByRole("button", { name: "Close Session 2" }));
    await waitFor(() => {
      expect(screen.queryByRole("tab", { name: "Session 2" })).not.toBeInTheDocument();
      expect(first).toHaveAttribute("aria-selected", "true");
      expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("first draft");
    });
    fireEvent.click(screen.getByRole("button", { name: "Close Session 1" }));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Message" })).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument();
  });

  it("renders streaming Markdown and keeps HTML and unsafe links inert", async () => {
    const session = await api.createSession();
    const timestamp = new Date().toISOString();
    const task: AgentTask = {
      taskId: "markdown-task",
      sessionId: session.sessionId,
      requestId: "previous",
      input: { text: "Keep **these markers** in my prompt" },
      status: "running",
      createdAt: timestamp,
      updatedAt: timestamp,
      result: null,
      error: null,
    };
    const events: AgentEvent[] = [
      {
        taskId: task.taskId,
        schemaVersion: 1,
        timestamp,
        eventSeq: 1,
        type: "message.delta",
        payload: {
          messageId: "reply",
          delta:
            "# Research\n\n**Complete** and `config`.\n\n- One\n- Two\n\n[Source](https://example.com/reference)\n\n```ts\nconst ready = true;\n",
        },
      },
    ];
    api.listTasks = vi.fn(async () => ({ tasks: [task], nextCursor: null }));
    api.readEvents = vi.fn(async (_, afterSeq) => ({
      taskId: task.taskId,
      events: events.filter((event) => event.eventSeq > afterSeq),
      nextSeq: events.length,
    }));
    const view = renderPanel();
    expect(await screen.findByRole("heading", { name: "Research", level: 1 })).toBeInTheDocument();
    expect(screen.getByText("Complete").tagName).toBe("STRONG");
    expect(screen.getByText("config").tagName).toBe("CODE");
    expect(screen.getByText("One").tagName).toBe("LI");
    expect(screen.getByText("const ready = true;").closest("pre")).toBeInTheDocument();
    expect(screen.getByText(task.input.text)).toBeInTheDocument();
    const source = screen.getByRole("link", { name: "Source" });
    expect(source).toHaveAttribute("href", "https://example.com/reference");
    expect(source).toHaveAttribute("target", "_blank");
    expect(source).toHaveAttribute("rel", "noopener noreferrer");

    events.push({
      ...events[0],
      eventSeq: 2,
      payload: {
        messageId: "reply",
        delta:
          "```\n\n> Verified\n\n| Item | State |\n| --- | --- |\n| Browser | Ready |\n\n<script>alert('unsafe')</script>\n\n[Unsafe](javascript:alert)\n",
      },
    });
    await view.client.invalidateQueries({ queryKey: ["agent", "transcript", session.sessionId] });
    const table = await screen.findByRole("table");
    expect(within(table).getByRole("columnheader", { name: "Item" })).toBeInTheDocument();
    expect(within(table).getByRole("cell", { name: "Browser" })).toBeInTheDocument();
    expect(screen.getByText("Verified").closest("blockquote")).toBeInTheDocument();
    expect(view.container.querySelector("script")).toBeNull();
    expect(screen.getByText("Unsafe")).not.toHaveAttribute("href", expect.stringContaining("javascript:"));
    expect(screen.getByText("const ready = true;").closest("pre")).toBeInTheDocument();
  });

  it("retries a lost acceptance response with the same request ID", async () => {
    await api.createSession();
    const submit = api.submitTask;
    let first = true;
    api.submitTask = vi.fn(async (...args: Parameters<AgentPlatform["submitTask"]>) => {
      const receipt = await submit(...args);
      if (first) {
        first = false;
        throw new Error("Lost response");
      }
      return receipt;
    });
    renderPanel();
    await screen.findByRole("tab", { name: "Session 1" });
    const input = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.change(input, { target: { value: "one logical message" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Lost response");
    await screen.findByText("Completed");
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(input).toHaveValue(""));
    const calls = vi.mocked(api.submitTask).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][1].requestId).toBe(calls[1][1].requestId);
    expect((await api.listTasks(calls[0][0])).tasks).toHaveLength(1);
  });

  it("shows an accepted stop as the eventual cancelled task status", async () => {
    await api.createSession();
    renderPanel();
    await screen.findByRole("tab", { name: "Session 1" });
    fireEvent.change(await screen.findByRole("textbox", { name: "Message" }), { target: { value: "a task to stop" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    expect(await screen.findByText("Stopped")).toBeInTheDocument();
    expect(api.cancelTask).toHaveBeenCalledTimes(1);
  });

  it.each(["question", "confirmation"] as const)(
    "answers a recovered %s without treating it as a chat message",
    async (kind) => {
      const session = await api.createSession();
      let status: AgentTask["status"] = "waiting_input";
      const task: AgentTask = {
        taskId: "task-input",
        sessionId: session.sessionId,
        requestId: "previous",
        input: { text: "previous question" },
        status,
        createdAt: "2026-10-06T00:00:00Z",
        updatedAt: "2026-10-06T00:00:00Z",
        result: null,
        error: null,
      };
      api.listTasks = vi.fn(async () => ({ tasks: [{ ...task, status }], nextCursor: null }));
      api.readEvents = vi.fn(async (_, afterSeq) => ({
        taskId: task.taskId,
        events: afterSeq
          ? []
          : [
              {
                taskId: task.taskId,
                eventSeq: 1,
                schemaVersion: 1,
                timestamp: task.createdAt,
                type: "input.requested",
                payload: {
                  inputRequestId: "input-1",
                  kind,
                  question: "Choose a path",
                  options: kind === "question" ? [{ value: "safe", label: "Safe option" }] : [],
                  expiresAt: "2099-01-01T00:00:00Z",
                },
              },
            ],
        nextSeq: 1,
      }));
      api.respondInput = vi.fn(async () => {
        status = "running";
        return { ...task, status };
      });
      renderPanel();
      const prompt = await screen.findByRole("region", { name: "Your answer is needed" });
      fireEvent.click(within(prompt).getByRole("button", { name: kind === "question" ? "Safe option" : "Confirm" }));
      await waitFor(() =>
        expect(api.respondInput).toHaveBeenCalledWith(task.taskId, {
          inputRequestId: "input-1",
          value: kind === "question" ? "safe" : true,
        }),
      );
      expect(api.submitTask).not.toHaveBeenCalled();
    },
  );

  it("closing and reopening the drawer keeps drafts and never cancels work", async () => {
    await api.createSession();
    const view = renderPanel(true);
    await screen.findByRole("tab", { name: "Session 1" });
    fireEvent.change(await screen.findByRole("textbox", { name: "Message" }), {
      target: { value: "keep this draft" },
    });
    view.hide();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    view.show();
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("keep this draft");
    expect(api.cancelTask).not.toHaveBeenCalled();
  });

  it("recovers native progress alongside streaming reply text", async () => {
    const session = await api.createSession();
    const timestamp = new Date().toISOString();
    const task: AgentTask = {
      taskId: "progress-task",
      sessionId: session.sessionId,
      requestId: "previous",
      input: { text: "inspect the character" },
      status: "running",
      createdAt: timestamp,
      updatedAt: timestamp,
      result: null,
      error: null,
    };
    api.listTasks = vi.fn(async () => ({ tasks: [task], nextCursor: null }));
    api.readEvents = vi.fn(async (_, afterSeq) => ({
      taskId: task.taskId,
      nextSeq: 2,
      events: afterSeq
        ? []
        : [
            {
              taskId: task.taskId,
              schemaVersion: 1,
              timestamp,
              eventSeq: 1,
              type: "message.delta",
              payload: { messageId: "reply", delta: "Checking your files." },
            },
            {
              taskId: task.taskId,
              schemaVersion: 1,
              timestamp,
              eventSeq: 2,
              type: "activity.updated",
              payload: {
                activityId: "attempt:call",
                kind: "tool",
                name: "powershell",
                status: "running",
                target: "Get-Content character.json",
              },
            },
          ],
    }));
    const result = renderPanel(true);
    expect(await screen.findByText("Checking your files.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Running a command"));
    expect(screen.getByRole("status")).toHaveTextContent("Get-Content character.json");
    result.hide();
    result.show();
    expect(screen.getByRole("status")).toHaveTextContent("Get-Content character.json");
  });

  it.each([
    {
      error: {
        code: "LIMIT_EXCEEDED",
        message: "Agent wall time limit was reached",
        details: { limit: "wallTimeMs", limitMs: 300000, elapsedMs: 300010 },
      },
      expected: "This task reached its 300s time limit and was interrupted. Send a new message to continue.",
    },
    {
      error: { code: "LIMIT_EXCEEDED", message: "Agent wall time limit was reached" },
      expected: "This task reached its time limit and was interrupted. Send a new message to continue.",
    },
    {
      error: { code: "LIMIT_EXCEEDED", message: "Agent tool call limit was reached" },
      expected: "Agent tool call limit was reached",
    },
  ])("explains a recovered task error: $expected", async ({ error, expected }) => {
    const session = await api.createSession();
    const task: AgentTask = {
      taskId: "interrupted-task",
      sessionId: session.sessionId,
      requestId: "previous",
      input: { text: "a long task" },
      status: "interrupted",
      createdAt: "2026-10-06T00:00:00Z",
      updatedAt: "2026-10-06T00:00:00Z",
      result: null,
      error,
    };
    api.listTasks = vi.fn(async () => ({ tasks: [task], nextCursor: null }));
    api.readEvents = vi.fn(async () => ({ taskId: task.taskId, events: [], nextSeq: 0 }));
    renderPanel();
    expect(await screen.findByRole("alert")).toHaveTextContent(expected);
    expect(screen.getByRole("alert")).toHaveTextContent("LIMIT_EXCEEDED");
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "continue" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
  });
});
