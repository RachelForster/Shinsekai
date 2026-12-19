import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ToolConfirmationLayer } from "../../../features/chat-stage/components/StageHudLayers";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";

describe("ToolConfirmationLayer", () => {
  it("shows the tool's arguments as a short summary, with the summary on hover", () => {
    const detail = "path=D:/notes/plan.txt · content=Buy milk, then…";
    render(
      <I18nProvider language="en">
        <ToolConfirmationLayer
          confirmation={{ confirmationId: "prompt-1", detail, risk: "high", toolName: "file_write" }}
          onResolve={vi.fn()}
        />
      </I18nProvider>,
    );

    const line = screen.getByText(detail);
    expect(line).toHaveClass("options-layer__detail", "options-layer__detail--summary");
    expect(line).toHaveAttribute("title", detail);
    expect(screen.getByRole("button", { name: /Confirm file_write/ })).toContainElement(line);
  });
});
