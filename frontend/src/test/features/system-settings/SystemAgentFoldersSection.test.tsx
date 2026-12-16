import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import type { SystemConfig } from "../../../entities/config/types";
import { SystemAgentFoldersSection } from "../../../features/system-settings/sections/SystemAgentFoldersSection";
import type { SystemSettingsPageContext } from "../../../features/system-settings/systemSettingsContext";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";

const saved = vi.fn();

function Harness({ initial }: { initial: string[] | undefined }) {
  const [draft, setDraft] = useState<SystemConfig | null>({ agent_authorized_dirs: initial } as SystemConfig);
  saved(draft?.agent_authorized_dirs);
  const ctx = { draft: draft as SystemConfig, savePending: false, setDraft } as unknown as SystemSettingsPageContext;
  return <SystemAgentFoldersSection ctx={ctx} id="system-agent-folders" />;
}

function renderSection(initial: string[] | undefined) {
  return render(
    <I18nProvider language="en">
      <Harness initial={initial} />
    </I18nProvider>,
  );
}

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
});
