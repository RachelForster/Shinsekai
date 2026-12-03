import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { frontendMessages } from "../../../shared/i18n/messages";
import { PlatformRequestError } from "../../../shared/platform/errors";
import { FilePicker, PathPickerDialog } from "../../../shared/ui";

const { isTauriMock, openMock } = vi.hoisted(() => ({
  isTauriMock: vi.fn(() => false),
  openMock: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: openMock,
}));

vi.mock("../../../shared/desktop/desktopApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../shared/desktop/desktopApi")>();
  return {
    ...actual,
    isTauriDesktop: isTauriMock,
  };
});

function renderWithI18n(children: ReactNode) {
  return render(children, {
    wrapper: ({ children: content }) => <I18nProvider language="zh_CN">{content}</I18nProvider>,
  });
}

describe("PathPickerDialog native system pickers and staging errors", () => {
  beforeEach(() => {
    isTauriMock.mockReturnValue(false);
    openMock.mockReset();
    window.localStorage.clear();
    window.history.replaceState({}, "", "/");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    window.localStorage.clear();
    window.history.replaceState({}, "", "/");
    vi.clearAllMocks();
  });

  it("uses native system file input for model entry files on web instead of a custom file manager", () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "web");

    renderWithI18n(<FilePicker acceptedExtensions={[".model3.json"]} pickLabel="Model entry" value="" />);

    fireEvent.click(screen.getByLabelText("Model entry"));

    const input = document.querySelector('input[type="file"]') as HTMLInputElement | null;
    expect(input).not.toBeNull();
    expect(input?.getAttribute("accept")).toBe(".model3.json");
    expect(screen.queryByRole("dialog", { name: "Model entry" })).not.toBeInTheDocument();
  });

  it("uses Tauri OS-native open dialog on desktop for model files and directories without custom dialogs", async () => {
    isTauriMock.mockReturnValue(true);
    const onModelPath = vi.fn();
    const onDirPath = vi.fn();
    openMock.mockResolvedValueOnce("D:/models/miku/miku.model3.json").mockResolvedValueOnce("D:/models/vosk");

    renderWithI18n(
      <>
        <FilePicker acceptedExtensions={[".model3.json"]} onPathChange={onModelPath} pickLabel="Model entry" value="" />
        <FilePicker onPathChange={onDirPath} pickLabel="Vosk folder" pickerMode="directory" value="" />
      </>,
    );

    fireEvent.click(screen.getByLabelText("Model entry"));
    await waitFor(() => expect(onModelPath).toHaveBeenCalledWith("D:/models/miku/miku.model3.json"));
    expect(openMock).toHaveBeenCalledWith(
      expect.objectContaining({
        directory: false,
        filters: [{ extensions: ["model3.json"], name: "model3.json" }],
        multiple: false,
      }),
    );

    fireEvent.click(screen.getByLabelText("Vosk folder"));
    await waitFor(() => expect(onDirPath).toHaveBeenCalledWith("D:/models/vosk"));
    expect(openMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        directory: true,
        multiple: false,
      }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens Android-safe native file input on mobile runtime", () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "mobile");

    const { rerender } = renderWithI18n(
      <PathPickerDialog
        acceptedExtensions={[".char", ".cha"]}
        onClose={vi.fn()}
        onSelect={vi.fn()}
        open
        title="Import"
      />,
    );
    let input = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.hasAttribute("accept")).toBe(false);

    rerender(
      <PathPickerDialog
        acceptedExtensions={[".mp3", ".wav"]}
        onClose={vi.fn()}
        onSelect={vi.fn()}
        open
        title="Audio"
      />,
    );
    input = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.getAttribute("accept")).toBe("audio/*,.mp3,.wav");
  });

  it("formats PlatformRequestError errorCode with i18n messages when staging fails", async () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "web");
    const stageFailure = new PlatformRequestError("raw internal fallback", 500, "files_stage_upload_failed");

    renderWithI18n(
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
