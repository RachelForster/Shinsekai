import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ChatConfigResetSection } from "../../../features/chat-stage/components/chat-config/ChatConfigResetSection";
import { I18nProvider } from "../../../shared/i18n";

describe("ChatConfigResetSection", () => {
  it("resets in one click and undoes back to the settings before the first reset", () => {
    const firstUndo = vi.fn();
    const secondUndo = vi.fn();
    const onResetAll = vi.fn().mockReturnValueOnce(firstUndo).mockReturnValueOnce(secondUndo);
    render(
      <I18nProvider language="en">
        <ChatConfigResetSection onResetAll={onResetAll} />
      </I18nProvider>,
    );
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();

    const reset = screen.getByRole("button", { name: "Reset all" });
    fireEvent.click(reset);
    fireEvent.click(reset);
    expect(onResetAll).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(firstUndo).toHaveBeenCalledOnce();
    expect(secondUndo).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });
});
