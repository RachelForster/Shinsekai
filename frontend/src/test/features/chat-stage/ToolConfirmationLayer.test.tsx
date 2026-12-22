import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ToolConfirmationLayer } from "../../../features/chat-stage/components/StageHudLayers";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";

function renderConfirmation(toolName: string, detail: string) {
  render(
    <I18nProvider language="en">
      <ToolConfirmationLayer
        confirmation={{ confirmationId: "prompt-1", detail, risk: "high", toolName }}
        onResolve={vi.fn()}
      />
    </I18nProvider>,
  );
}

describe("ToolConfirmationLayer", () => {
  it("asks about a hand-off in plain words, with a short summary of the job", () => {
    const detail = "Only create and verify D:\\Gemini\\gomoku.html, a pure single…";
    renderConfirmation("request_agent", detail);

    const line = screen.getByText(detail);
    expect(line).toHaveClass("options-layer__detail", "options-layer__detail--summary");
    expect(line).toHaveAttribute("title", detail);
    expect(screen.getByRole("button", { name: /Hand this to the assistant/ })).toContainElement(line);
    expect(screen.queryByText(/request_agent/)).not.toBeInTheDocument();
  });

  it("names every other tool", () => {
    renderConfirmation("file_write", "path=D:/notes/plan.txt");

    expect(screen.getByRole("button", { name: /Confirm file_write/ })).toBeInTheDocument();
  });
});
