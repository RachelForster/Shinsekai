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
  it("offers the actual CLI choices and clears a previous model's effort on change", async () => {
    const models = [
      { id: "custom-a", name: "CLI One", efforts: { newLevel: "Runtime only" }, variants: {} },
      { id: "custom-b", name: "CLI Two", efforts: {}, variants: {} },
    ];
    const data = {
      settings: { primary: "auto", defaults: {} },
      busy: [],
      revision: "r1",
      catalogs: {
        codex: { models, checked: Date.now() / 1000, login: "yes", version: "test", plan: "Pro" },
        dsh: { models, checked: Date.now() / 1000, login: "unknown", version: "test", plan: "" },
      },
    };
    const executorSettings = vi.fn(async (request?: { settings?: unknown }) =>
      request?.settings ? { ...data, settings: request.settings } : data,
    );
    mocks.getPlatform.mockReturnValue({
      agent: {
        executorSettings,
        runtime: async () => ({
          status: "ready",
          approvalLevel: "manual",
          executors: [
            { id: "codex", name: "Codex", enabled: true, adapter: true, installation: "installed" },
            { id: "dsh", name: "DeepSeek Harness", enabled: true, adapter: true, installation: "installed" },
          ],
        }),
      },
    });
    const { container } = renderSection([]);
    await screen.findByText("Task routing");
    expect(await screen.findByText("DeepSeek Harness", { selector: "strong" })).toBeVisible();
    expect(screen.queryByText(/Account access unverified/)).not.toBeInTheDocument();
    const [model] = Array.from(container.querySelectorAll<HTMLSelectElement>(".agent-routing select"));
    fireEvent.click(screen.getByRole("radio", { name: "Codex" }));
    fireEvent.change(model, { target: { value: "custom-a" } });
    const effort = screen.getByRole("slider", { name: "Codex Reasoning effort" });
    expect(effort).toBeEnabled();
    expect(effort).toHaveAttribute("aria-valuetext", "Default");
    fireEvent.change(effort, { target: { value: "1" } });
    expect(effort).toHaveAttribute("aria-valuetext", "Runtime only");
    fireEvent.change(model, { target: { value: "custom-b" } });
    expect(screen.queryByRole("slider", { name: "Codex Reasoning effort" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save routing settings" }));
    await screen.findByText("Routing settings saved");
    expect(executorSettings).toHaveBeenLastCalledWith({
      settings: { primary: "codex", defaults: { codex: { model: "custom-b", effort: "" } } },
      revision: "r1",
    });
  });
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
