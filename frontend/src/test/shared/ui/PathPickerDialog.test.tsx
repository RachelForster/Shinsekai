import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { frontendMessages } from "../../../shared/i18n/messages";
import { PlatformRequestError } from "../../../shared/platform/errors";
import { FileBrowserProvider, FilePicker, PathPickerDialog } from "../../../shared/ui";

const browseFiles = vi.fn();

const { isTauriMock } = vi.hoisted(() => ({
  isTauriMock: vi.fn(() => false),
}));

vi.mock("../../../shared/desktop/desktopApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../shared/desktop/desktopApi")>();
  return {
    ...actual,
    isTauriDesktop: isTauriMock,
  };
});

function renderWithFileBrowser(children: ReactNode) {
  return render(children, {
    wrapper: ({ children: content }) => (
      <I18nProvider language="zh_CN">
        <FileBrowserProvider browse={browseFiles}>{content}</FileBrowserProvider>
      </I18nProvider>
    ),
  });
}

describe("PathPickerDialog host-path and staging errors", () => {
  beforeEach(() => {
    isTauriMock.mockReturnValue(false);
    window.localStorage.clear();
    window.history.replaceState({}, "", "/");
    browseFiles.mockResolvedValue({
      cwd: "/models",
      entries: [{ kind: "file", modifiedAt: 1, name: "miku.model3.json", path: "/models/miku.model3.json", size: 128 }],
      parent: "/",
      roots: [{ label: "Shinsekai", path: "/models" }],
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    window.localStorage.clear();
    window.history.replaceState({}, "", "/");
    vi.clearAllMocks();
  });

  it("opens FileManager instead of system file input when preferHostPath is true on web", async () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "web");
    const onPathChange = vi.fn();

    renderWithFileBrowser(
      <FilePicker
        acceptedExtensions={[".model3.json"]}
        onPathChange={onPathChange}
        pickLabel="Model entry"
        pickerPreferHostPath
        value=""
      />,
    );

    fireEvent.click(screen.getByLabelText("Model entry"));

    expect(await screen.findByRole("dialog", { name: "Model entry" })).toBeInTheDocument();
    expect(document.querySelector('input[type="file"]')).toBeNull();
    await waitFor(() => expect(browseFiles).toHaveBeenCalled());
  });

  it("still uses system file input when preferHostPath is true on mobile local runtime", () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "mobile");

    renderWithFileBrowser(
      <FilePicker acceptedExtensions={[".model3.json"]} pickLabel="Model entry" pickerPreferHostPath value="" />,
    );

    fireEvent.click(screen.getByLabelText("Model entry"));

    const input = document.querySelector('input[type="file"]') as HTMLInputElement | null;
    expect(input).not.toBeNull();
    expect(browseFiles).not.toHaveBeenCalled();
  });

  it("formats PlatformRequestError errorCode with i18n messages when staging fails", async () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "web");
    const stageFailure = new PlatformRequestError("raw internal fallback", 500, "files_stage_upload_failed");

    renderWithFileBrowser(
      <PathPickerDialog
        onClose={vi.fn()}
        onSelect={vi.fn()}
        onStageFiles={vi.fn().mockRejectedValue(stageFailure)}
        open
        title="Import character"
      />,
    );

    const input = screen.getByLabelText("Import character") as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(["data"], "mio.char", { type: "application/octet-stream" })] },
    });

    const expectedText = frontendMessages.zh_CN["error.files_stage_upload_failed"];
    expect(await screen.findByText(expectedText)).toBeInTheDocument();
    expect(screen.queryByText("raw internal fallback")).not.toBeInTheDocument();
  });
});
