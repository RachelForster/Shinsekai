import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ChatInitializationDialog } from "../../../features/chat-startup/ChatInitializationDialog";
import { I18nProvider } from "../../../shared/i18n";

function renderDialog(props: Partial<Parameters<typeof ChatInitializationDialog>[0]> = {}) {
  const onClose = props.onClose ?? vi.fn();
  const result = render(
    <I18nProvider language="en">
      <ChatInitializationDialog
        onClose={onClose}
        open
        pending
        task={{
          createdAt: 1,
          id: "chat-init-1",
          kind: "chat-initialization",
          logs: ["TTS process started"],
          message: "Warming up the voice model",
          phase: "tts",
          progress: 0.5,
          result: null,
          status: "running",
          title: "Initialize chat",
          updatedAt: 2,
        }}
        {...props}
      />
    </I18nProvider>,
  );
  return { ...result, onClose };
}

describe("ChatInitializationDialog", () => {
  it("shows the catgirl animation and live task progress while initialization runs", () => {
    const { onClose } = renderDialog();
    const dialog = screen.getByRole("dialog", { name: "Preparing chat" });

    expect(document.querySelector('img[src="/chat-init-catgirl.gif"]')).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Starting voice service");
    expect(dialog).toHaveTextContent("Warming up the voice model");
    expect(dialog).toHaveTextContent("50%");
    expect(screen.queryByRole("button", { name: "Close" })).not.toBeInTheDocument();

    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps initialization errors visible and allows the dialog to close", () => {
    const { onClose } = renderDialog({
      error: "TTS server did not start",
      pending: false,
      task: null,
    });

    expect(screen.getByRole("alert")).toHaveTextContent("TTS server did not start");
    expect(screen.getByText("Chat preparation failed", { selector: "strong" })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("localizes memory initialization progress instead of repeating backend text", () => {
    render(
      <I18nProvider language="zh_CN">
        <ChatInitializationDialog
          onClose={vi.fn()}
          open
          pending
          task={{
            createdAt: 1,
            id: "chat-init-memory",
            kind: "chat-initialization",
            logs: [],
            message: "Initializing long-term memory.",
            phase: "memory.initialize",
            progress: null,
            result: null,
            status: "running",
            title: "Initialize chat",
            updatedAt: 2,
          }}
        />
      </I18nProvider>,
    );

    const dialog = screen.getByRole("dialog", { name: "正在准备聊天" });
    expect(screen.getAllByText("正在加载长期记忆")).toHaveLength(1);
    expect(dialog).toHaveTextContent("进行中");
    expect(dialog).not.toHaveTextContent("Initializing long-term memory.");
  });

  it("localizes structured messageKey and failed errorCode across languages", () => {
    const { rerender } = render(
      <I18nProvider language="zh_CN">
        <ChatInitializationDialog
          onClose={vi.fn()}
          open
          pending
          task={{
            createdAt: 1,
            id: "chat-init-t2i",
            kind: "chat-initialization",
            logs: [],
            message: "Cloud T2I skipped.",
            messageKey: "error.t2i_cloud_api_key_required",
            phase: "t2i.init",
            progress: 0.4,
            result: null,
            status: "running",
            title: "Initialize chat",
            updatedAt: 2,
          }}
        />
      </I18nProvider>,
    );
    expect(screen.getByText("云端图像生成需要填写有效的 API Key，或先配置对应的 LLM API Key。")).toBeInTheDocument();

    rerender(
      <I18nProvider language="ja">
        <ChatInitializationDialog
          onClose={vi.fn()}
          open
          pending={false}
          task={{
            createdAt: 1,
            error: "OpenAI failed",
            errorCode: "t2i_auth_failed",
            errorParams: { provider: "OpenAI", status: 401 },
            id: "chat-init-t2i-failed",
            kind: "chat-initialization",
            logs: [],
            message: "OpenAI failed",
            phase: "failed",
            progress: 0.4,
            result: null,
            status: "failed",
            title: "Initialize chat",
            updatedAt: 2,
          }}
        />
      </I18nProvider>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "OpenAI 画像生成の認証に失敗しました（HTTP 401）。API キーを確認してください。",
    );
  });
});
