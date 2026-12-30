import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useAgentRuntime } from "../../../entities/agent/useAgentRuntime";
import { useApprovalLevel } from "../../../entities/agent/useApprovalLevel";
import { ApprovalLevelChip, FullAccessWarning } from "../../../features/chat-stage/components/ApprovalLevelChip";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { PlatformRequestError } from "../../../shared/platform/errors";
import { createAgentPreviewPlatform } from "../../../shared/platform/agentPreviewPlatform";

const mocks = vi.hoisted(() => ({ getPlatform: vi.fn() }));
vi.mock("../../../shared/platform/platform", () => ({ getPlatform: mocks.getPlatform }));

const setApprovalLevel = vi.fn();

function Stage() {
  const approval = useApprovalLevel(useAgentRuntime({ enabled: true, interval: 60_000 }));
  return (
    <>
      <textarea aria-label="chat" />
      {approval.warning ? <FullAccessWarning approval={approval} /> : null}
      <ApprovalLevelChip approval={approval} />
    </>
  );
}

async function openChip() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider language="en">
        <Stage />
      </I18nProvider>
    </QueryClientProvider>,
  );
  const chip = await screen.findByRole("button", { name: "Permission level: Manual" });
  fireEvent.click(chip);
  expect(chip).toHaveAttribute("aria-expanded", "true");
  return chip;
}

beforeEach(() => {
  setApprovalLevel.mockReset().mockImplementation(async (level: string) => ({ state: "ready", approvalLevel: level }));
  mocks.getPlatform.mockReturnValue({
    agent: { runtime: vi.fn(async () => ({ state: "ready", approvalLevel: "manual" })), setApprovalLevel },
  });
});

describe("permission level on the stage", () => {
  it("folds on a second click, on Escape and on a click elsewhere, without choosing", async () => {
    const chip = await openChip();
    fireEvent.click(chip);
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    fireEvent.click(chip);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    fireEvent.click(chip);
    fireEvent.pointerDown(screen.getByRole("textbox", { name: "chat" }));
    expect(chip).toHaveAttribute("aria-expanded", "false");
    expect(setApprovalLevel).not.toHaveBeenCalled();
  });

  it("applies a level and folds; the arrow keys alone choose nothing", async () => {
    await openChip();
    screen.getByRole("radio", { name: /^Manual/ }).focus();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "ArrowDown" });
    expect(screen.getByRole("radio", { name: /^Auto/ })).toHaveFocus();
    expect(setApprovalLevel).not.toHaveBeenCalled();
    fireEvent.click(document.activeElement as HTMLElement);
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Permission level: Auto" })).toHaveFocus();
    expect(setApprovalLevel).toHaveBeenCalledWith("auto", undefined);
  });

  it("turns full access on only from its warning, which takes no focus and stays on a failure", async () => {
    setApprovalLevel.mockRejectedValueOnce(new PlatformRequestError("down", 503, "BACKEND_UNAVAILABLE"));
    await openChip();
    const typing = screen.getByRole("textbox", { name: "chat" });
    typing.focus();
    fireEvent.click(screen.getByRole("radio", { name: /^Full access/ }));
    const warning = screen.getByRole("region");
    expect(warning).not.toContainElement(document.activeElement as HTMLElement);
    expect(typing).toHaveFocus();
    expect(setApprovalLevel).not.toHaveBeenCalled();

    const accept = screen.getByRole("button", { name: "I understand the risk, enable it" });
    fireEvent.click(accept);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Permission level: Manual" })).toBeInTheDocument();
    fireEvent.click(accept);
    expect(await screen.findByRole("button", { name: "Permission level: Full access" })).toBeInTheDocument();
    expect(setApprovalLevel).toHaveBeenLastCalledWith("full", true);
    await waitFor(() => expect(screen.queryByRole("region")).not.toBeInTheDocument());
  });

  it("keeps full access off in the preview platform without the acceptance", async () => {
    const preview = createAgentPreviewPlatform();
    await expect(preview.setApprovalLevel("full")).rejects.toThrow();
    expect((await preview.setApprovalLevel("full", true)).approvalLevel).toBe("full");
  });
});
