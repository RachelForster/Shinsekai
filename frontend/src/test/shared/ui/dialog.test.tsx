import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { AlertDialog, FilePicker, PathPickerDialog } from "../../../shared/ui";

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
    wrapper: ({ children }) => <I18nProvider language="zh_CN">{children}</I18nProvider>,
  });
}

describe("AlertDialog", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("blocks dismissal and repeated confirmation while an operation is pending", () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    const props = {
      body: "Save changes?",
      cancelLabel: "Cancel",
      confirmLabel: "Save",
      onCancel,
      onConfirm,
      open: true,
      title: "Confirm save",
    };
    const view = render(<AlertDialog {...props} pending />);

    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onCancel).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();

    view.rerender(<AlertDialog {...props} pending={false} />);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("labels the dialog and closes on Escape", () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();

    render(
      <AlertDialog
        body="确认执行操作？"
        confirmLabel="执行"
        onCancel={onCancel}
        onConfirm={onConfirm}
        open
        title="确认操作"
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "确认操作" });
    expect(dialog).toHaveAttribute("aria-modal", "true");

    fireEvent.keyDown(dialog, { key: "Escape" });

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe("FilePicker", () => {
  beforeEach(() => {
    isTauriMock.mockReturnValue(false);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    window.history.replaceState({}, "", "/");
    vi.clearAllMocks();
  });

  it("uses the system file input for multiple file selection", async () => {
    const onPathsChange = vi.fn();

    renderWithI18n(<FilePicker multiple onPathsChange={onPathsChange} pickLabel="选择素材" value="" />);

    fireEvent.click(screen.getByLabelText("选择素材"));

    const input = document.querySelector('input[type="file"]') as HTMLInputElement | null;
    expect(input).not.toBeNull();
    expect(input?.multiple).toBe(true);
    expect(screen.queryByRole("dialog", { name: "选择素材" })).not.toBeInTheDocument();

    const files = [new File(["a"], "a.png", { type: "image/png" }), new File(["b"], "b.png", { type: "image/png" })];
    fireEvent.change(input!, { target: { files } });

    await waitFor(() => {
      expect(onPathsChange).toHaveBeenCalledWith(["/preview-uploads/a.png", "/preview-uploads/b.png"]);
    });
  });

  it("configures Android-safe accept filters and omits custom package filters on mobile", () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "mobile");
    window.history.replaceState({}, "", "/?shinsekai_bridge=http%3A%2F%2F127.0.0.1%3A41261#/");

    const onClose = vi.fn();
    const { rerender } = renderWithI18n(
      <PathPickerDialog
        acceptedExtensions={[".char", ".cha"]}
        onClose={onClose}
        onSelect={vi.fn()}
        open
        title="导入"
      />,
    );
    let input = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.hasAttribute("accept")).toBe(false);

    rerender(
      <PathPickerDialog
        acceptedExtensions={[".png", ".mp4"]}
        onClose={onClose}
        onSelect={vi.fn()}
        open
        title="选择立绘"
      />,
    );
    input = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.getAttribute("accept")).toBe("image/*,video/*,.png,.mp4");

    rerender(
      <PathPickerDialog
        acceptedExtensions={[".mp3", ".wav"]}
        onClose={onClose}
        onSelect={vi.fn()}
        open
        title="选择音效"
      />,
    );
    input = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.getAttribute("accept")).toBe("audio/*,.mp3,.wav");
  });

  it("closes on native cancel events and reopens cleanly on the next click", () => {
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => undefined);
    const onSelect = vi.fn();
    const onPathChange = vi.fn();

    renderWithI18n(<FilePicker onPathChange={onPathChange} pickLabel="导入人物" value="" />);

    fireEvent.click(screen.getByLabelText("导入人物"));
    expect(clickSpy).toHaveBeenCalledTimes(1);

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    act(() => {
      input.dispatchEvent(new Event("cancel"));
    });
    expect(onPathChange).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText("导入人物"));
    expect(clickSpy).toHaveBeenCalledTimes(2);
    clickSpy.mockRestore();
  });

  it("shows an unsupported notice instead of a custom file manager for directory mode on non-desktop", async () => {
    renderWithI18n(<FilePicker onPathChange={vi.fn()} pickLabel="选择路径" pickerMode="directory" value="" />);

    fireEvent.click(screen.getByLabelText("选择路径"));

    const dialog = await screen.findByRole("dialog", { name: "选择路径" });
    expect(
      screen.getByText(
        "当前环境暂不支持通过系统选择器直接获取本地文件夹路径；请使用桌面端应用选择文件夹，或在输入框中手动填写路径。",
      ),
    ).toBeInTheDocument();
    expect(dialog.querySelector("table")).toBeNull();
  });
});

describe("FilePicker on the Tauri desktop", () => {
  beforeEach(() => {
    isTauriMock.mockReturnValue(true);
    openMock.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("opens the OS-native file dialog and reports the picked path", async () => {
    const onPathChange = vi.fn();
    openMock.mockResolvedValueOnce("C:/assets/mio.png");

    renderWithI18n(<FilePicker onPathChange={onPathChange} pickLabel="选择素材" value="" />);

    fireEvent.click(screen.getByLabelText("选择素材"));

    await waitFor(() => {
      expect(onPathChange).toHaveBeenCalledWith("C:/assets/mio.png");
    });
    expect(openMock).toHaveBeenCalledWith(expect.objectContaining({ directory: false, multiple: false }));
    expect(screen.queryByRole("dialog", { name: "选择素材" })).not.toBeInTheDocument();
  });

  it("opens a directory dialog for directory mode", async () => {
    const onPathChange = vi.fn();
    openMock.mockResolvedValueOnce("D:/models/asr");

    renderWithI18n(<FilePicker onPathChange={onPathChange} pickLabel="选择目录" pickerMode="directory" value="" />);

    fireEvent.click(screen.getByLabelText("选择目录"));

    await waitFor(() => {
      expect(onPathChange).toHaveBeenCalledWith("D:/models/asr");
    });
    expect(openMock).toHaveBeenCalledWith(expect.objectContaining({ directory: true, multiple: false }));
  });

  it("keeps one native dialog across parent renders and uses the latest selection callback", async () => {
    let resolvePick!: (paths: string[]) => void;
    openMock.mockImplementationOnce(
      () =>
        new Promise<string[]>((resolve) => {
          resolvePick = resolve;
        }),
    );
    const onPathsChange = vi.fn();
    const onUpdatedPathsChange = vi.fn();
    const picker = (onChange: (paths: string[]) => void) => (
      <FilePicker
        acceptedExtensions={[".char", ".cha"]}
        multiple
        onPathsChange={onChange}
        pickLabel="导入人物"
        value=""
      />
    );
    const { rerender } = renderWithI18n(picker(onPathsChange));

    fireEvent.click(screen.getByLabelText("导入人物"));
    await waitFor(() => expect(openMock).toHaveBeenCalledTimes(1));
    rerender(picker(onUpdatedPathsChange));
    await act(async () => {});

    expect(openMock).toHaveBeenCalledTimes(1);
    expect(openMock).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: [{ extensions: ["char", "cha"], name: "char, cha" }],
        multiple: true,
      }),
    );
    await act(async () => resolvePick(["C:/characters/mio.char", "C:/characters/aki.cha"]));
    expect(onUpdatedPathsChange).toHaveBeenCalledTimes(1);
    expect(onUpdatedPathsChange).toHaveBeenCalledWith(["C:/characters/mio.char", "C:/characters/aki.cha"]);
    expect(onPathsChange).not.toHaveBeenCalled();
  });

  it("opens and handles the native dialog once when mounted open in StrictMode", async () => {
    const onClose = vi.fn();
    const onSelect = vi.fn();
    openMock.mockResolvedValue("C:/characters/mio.char");
    const picker = () => (
      <StrictMode>
        <PathPickerDialog
          acceptedExtensions={[".char", ".cha"]}
          onClose={() => onClose()}
          onSelect={(path) => onSelect(path)}
          open
          title="导入人物"
        />
      </StrictMode>
    );
    const { rerender } = renderWithI18n(picker());

    await waitFor(() => expect(onSelect).toHaveBeenCalledWith("C:/characters/mio.char"));
    rerender(picker());
    await act(async () => {});

    expect(openMock).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("opens a fresh native dialog after cancellation", async () => {
    const onPathChange = vi.fn();
    openMock.mockResolvedValueOnce(null).mockResolvedValueOnce("C:/characters/mio.char");
    renderWithI18n(<FilePicker onPathChange={onPathChange} pickLabel="导入人物" value="" />);

    await act(async () => fireEvent.click(screen.getByLabelText("导入人物")));
    expect(openMock).toHaveBeenCalledTimes(1);
    expect(onPathChange).not.toHaveBeenCalled();

    await act(async () => fireEvent.click(screen.getByLabelText("导入人物")));
    expect(openMock).toHaveBeenCalledTimes(2);
    expect(onPathChange).toHaveBeenCalledTimes(1);
    expect(onPathChange).toHaveBeenCalledWith("C:/characters/mio.char");
  });

  it("ignores a closed native dialog result after reopening", async () => {
    let resolveFirstPick!: (path: string) => void;
    let resolveSecondPick!: (path: string) => void;
    openMock
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveFirstPick = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveSecondPick = resolve;
          }),
      );
    const onClose = vi.fn();
    const onSelect = vi.fn();
    const picker = (open: boolean) => (
      <PathPickerDialog onClose={onClose} onSelect={onSelect} open={open} title="导入人物" />
    );
    const { rerender } = renderWithI18n(picker(true));
    await waitFor(() => expect(openMock).toHaveBeenCalledTimes(1));
    rerender(picker(false));
    rerender(picker(true));
    await waitFor(() => expect(openMock).toHaveBeenCalledTimes(2));

    await act(async () => resolveFirstPick("C:/characters/old.char"));
    expect(onClose).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    await act(async () => resolveSecondPick("C:/characters/mio.char"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith("C:/characters/mio.char");
  });

  it("keeps the value unchanged when the native dialog is cancelled", async () => {
    const onPathChange = vi.fn();
    openMock.mockResolvedValueOnce(null);

    renderWithI18n(<FilePicker onPathChange={onPathChange} pickLabel="选择素材" value="" />);

    fireEvent.click(screen.getByLabelText("选择素材"));

    await waitFor(() => {
      expect(openMock).toHaveBeenCalledTimes(1);
    });
    expect(onPathChange).not.toHaveBeenCalled();
  });

  it("shows an error dialog with retry instead of a custom file browser when the native dialog fails", async () => {
    const onPathChange = vi.fn();
    openMock.mockRejectedValueOnce(new Error("plugin unavailable")).mockResolvedValueOnce("C:/assets/retried.png");

    renderWithI18n(<FilePicker onPathChange={onPathChange} pickLabel="选择素材" value="" />);

    fireEvent.click(screen.getByLabelText("选择素材"));

    const dialog = await screen.findByRole("dialog", { name: "选择素材" });
    expect(screen.getByText("plugin unavailable")).toBeInTheDocument();
    expect(dialog.querySelector("table")).toBeNull();
    expect(onPathChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "重试" }));

    await waitFor(() => {
      expect(onPathChange).toHaveBeenCalledWith("C:/assets/retried.png");
    });
    expect(openMock).toHaveBeenCalledTimes(2);
  });

  it("keeps the native error dialog open across parent renders without auto-retrying the native dialog", async () => {
    openMock.mockRejectedValue(new Error("plugin unavailable"));
    const picker = () => <FilePicker acceptedExtensions={[".char", ".cha"]} pickLabel="导入人物" value="" />;
    const { rerender } = renderWithI18n(picker());
    fireEvent.click(screen.getByLabelText("导入人物"));
    expect(await screen.findByRole("dialog", { name: "导入人物" })).toBeInTheDocument();
    expect(screen.getByText("plugin unavailable")).toBeInTheDocument();

    rerender(picker());
    await act(async () => {});

    expect(openMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog", { name: "导入人物" })).toBeInTheDocument();
  });
});
