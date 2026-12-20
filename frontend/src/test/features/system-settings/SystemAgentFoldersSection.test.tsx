import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SystemConfig } from "../../../entities/config/types";
import { SystemAgentFoldersSection } from "../../../features/system-settings/sections/SystemAgentFoldersSection";
import type { SystemSettingsPageContext } from "../../../features/system-settings/systemSettingsContext";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";

const mocks = vi.hoisted(() => ({ getPlatform: vi.fn() }));
vi.mock("../../../shared/platform/platform", () => ({ getPlatform: mocks.getPlatform }));

const saved = vi.fn();
const setApprovalLevel = vi.fn(async (level: string) => ({ state: "idle", approvalLevel: level }));

function Harness({ initial }: { initial: string[] | undefined }) {
  const [draft, setDraft] = useState<SystemConfig | null>({ agent_authorized_dirs: initial } as SystemConfig);
  saved(draft?.agent_authorized_dirs);
  const ctx = { draft: draft as SystemConfig, savePending: false, setDraft } as unknown as SystemSettingsPageContext;
  return <SystemAgentFoldersSection ctx={ctx} id="system-agent-folders" />;
}

function renderSection(initial: string[] | undefined) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider language="en">
        <Harness initial={initial} />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  setApprovalLevel.mockClear();
  mocks.getPlatform.mockReturnValue({
    agent: { runtime: vi.fn(async () => ({ state: "idle", approvalLevel: "manual" })), setApprovalLevel },
  });
});

describe("assistant authorized folders", () => {
  it("starts empty and adds trimmed, distinct folders", () => {
    renderSection(undefined);
    expect(screen.getByText("No folders added yet.")).toBeInTheDocument();
    const input = screen.getByRole("textbox", { name: "Folder path" });
    const add = screen.getByRole("button", { name: "Add" });
    expect(add).toBeDisabled();
    fireEvent.change(input, { target: { value: "  D:/Work  " } });
    fireEvent.click(add);
    fireEvent.change(input, { target: { value: "D:/Work" } });
    fireEvent.click(add);
    expect(saved).toHaveBeenLastCalledWith(["D:/Work"]);
    expect(input).toHaveValue("");
  });

  it("removes a folder from the list", () => {
    renderSection(["D:/Work", "E:/Notes"]);
    fireEvent.click(screen.getByRole("button", { name: "Remove D:/Work" }));
    expect(saved).toHaveBeenLastCalledWith(["E:/Notes"]);
    expect(screen.queryByRole("button", { name: "Remove D:/Work" })).not.toBeInTheDocument();
  });

  it("applies a permission level at once, full access only after its warning", async () => {
    renderSection([]);
    fireEvent.click(await screen.findByRole("radio", { name: /^Auto/ }));
    await waitFor(() => expect(screen.getByRole("radio", { name: /^Auto/ })).toBeChecked());
    expect(setApprovalLevel).toHaveBeenLastCalledWith("auto", undefined);

    fireEvent.click(screen.getByRole("radio", { name: /^Full access/ }));
    fireEvent.click(screen.getByRole("button", { name: "Do not enable" }));
    expect(setApprovalLevel).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("radio", { name: /^Auto/ })).toBeChecked();

    fireEvent.click(screen.getByRole("radio", { name: /^Full access/ }));
    fireEvent.click(screen.getByRole("button", { name: "I understand the risk, enable it" }));
    await waitFor(() => expect(screen.getByRole("radio", { name: /^Full access/ })).toBeChecked());
    expect(setApprovalLevel).toHaveBeenLastCalledWith("full", true);
    expect(screen.queryByRole("button", { name: "Do not enable" })).not.toBeInTheDocument();
  });
});
