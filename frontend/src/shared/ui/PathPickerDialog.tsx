import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ChangeEvent } from "react";
import { Check, Upload } from "lucide-react";

import type { PathPickerMode } from "../platform/types";
import { formatPlatformError } from "../platform/errors";
import { getPlatform } from "../platform/platform";
import { getRuntimeTarget, isDesktopOnlyFeaturesHidden } from "../platform/runtimeTarget";
import { stageUploadedFiles } from "../platform/standalone/storage/vfsBlobRegistry";
import { isTauriDesktop, pickDesktopNativePath } from "../desktop/desktopApi";
import { useI18n } from "../i18n";
import "./PathPickerDialog.css";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { FileManager, type FileBrowseHandler } from "./FileManager";

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp", "svg", "avif"]);
const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov", "mkv", "avi"]);
const AUDIO_EXTENSIONS = new Set(["mp3", "wav", "ogg", "flac", "m4a", "aac", "opus", "wma"]);

export function buildSystemFileAccept(acceptedExtensions?: string[]): string | undefined {
  const exts = Array.from(
    new Set((acceptedExtensions ?? []).map((ext) => ext.trim().replace(/^\.+/, "").toLowerCase()).filter(Boolean)),
  );
  if (!exts.length) {
    return undefined;
  }
  if (exts.every((ext) => IMAGE_EXTENSIONS.has(ext))) {
    return ["image/*", ...exts.map((ext) => `.${ext}`)].join(",");
  }
  if (exts.every((ext) => IMAGE_EXTENSIONS.has(ext) || VIDEO_EXTENSIONS.has(ext))) {
    return ["image/*", "video/*", ...exts.map((ext) => `.${ext}`)].join(",");
  }
  if (exts.every((ext) => AUDIO_EXTENSIONS.has(ext))) {
    return ["audio/*", ...exts.map((ext) => `.${ext}`)].join(",");
  }
  const mobileClient =
    getRuntimeTarget() === "mobile" ||
    (typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent ?? ""));
  // Android DocumentsUI hides or greys out files with custom package extensions (.char/.cha/.bg/.ef).
  if (mobileClient) {
    return undefined;
  }
  return exts.map((ext) => `.${ext}`).join(",");
}

interface PathPickerDialogProps {
  acceptedExtensions?: string[];
  mode?: PathPickerMode;
  multiple?: boolean;
  onBrowse?: FileBrowseHandler;
  onClose: () => void;
  onSelect: (path: string) => void;
  onSelectMany?: (paths: string[]) => void;
  onStageFiles?: (files: File[]) => Promise<string[]>;
  open: boolean;
  preferHostPath?: boolean;
  title: string;
  value?: string;
}

function confirmLabelForMode(mode: PathPickerMode, t: ReturnType<typeof useI18n>["t"]) {
  if (mode === "directory") {
    return t("filePicker.selectCurrent");
  }
  if (mode === "path") {
    return t("filePicker.selectPath");
  }
  return t("filePicker.selectFile");
}

export function PathPickerDialog({
  acceptedExtensions,
  mode = "file",
  multiple = false,
  onBrowse,
  onClose,
  onSelect,
  onSelectMany,
  onStageFiles,
  open,
  preferHostPath = false,
  title,
  value = "",
}: PathPickerDialogProps) {
  const { t } = useI18n();
  const [confirmPaths, setConfirmPaths] = useState<string[]>([]);
  const [nativeDialogFailed, setNativeDialogFailed] = useState(false);
  const nativeRequestRef = useRef<{
    handled: boolean;
    promise: Promise<string[] | null>;
  } | null>(null);

  const systemInputRef = useRef<HTMLInputElement>(null);
  const systemOpenedRef = useRef(false);
  const systemPickedRef = useRef(false);
  const windowBlurredRef = useRef(false);
  const cancelTimerRef = useRef<number | null>(null);
  const activeRunIdRef = useRef(0);
  const stagingBusyRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [stagingBusy, setStagingBusy] = useState(false);
  const [stagingError, setStagingError] = useState("");
  stagingBusyRef.current = stagingBusy;

  const desktopNative = isTauriDesktop();
  const hideDesktopOnly = isDesktopOnlyFeaturesHidden();
  const useSystemFileInput = !desktopNative && mode !== "directory" && !(preferHostPath && !hideDesktopOnly);

  const clearCancelTimer = useCallback(() => {
    if (cancelTimerRef.current !== null) {
      window.clearTimeout(cancelTimerRef.current);
      cancelTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!open) {
      nativeRequestRef.current = null;
      setConfirmPaths([]);
      setNativeDialogFailed(false);
      activeRunIdRef.current += 1;
      setStagingBusy(false);
      setStagingError("");
    }
  }, [open]);

  // On the Tauri desktop the OS-native dialog replaces the in-app browser.
  useEffect(() => {
    if (!open || !desktopNative) {
      return;
    }
    // Keep one request for this opening. Parent renders and StrictMode effect
    // replays may resubscribe, but cleanup cannot close an OS-native dialog.
    const request = (nativeRequestRef.current ??= {
      handled: false,
      promise: pickDesktopNativePath({
        defaultPath: value,
        extensions: acceptedExtensions,
        mode,
        multiple,
        title,
      }),
    });
    let cancelled = false;
    void (async () => {
      try {
        const paths = await request.promise;
        if (cancelled || request.handled) {
          return;
        }
        request.handled = true;
        if (paths === null) {
          onClose();
          return;
        }
        if (multiple && mode === "file" && onSelectMany) {
          onSelectMany(paths);
        } else if (paths[0]) {
          onSelect(paths[0]);
        }
        onClose();
      } catch {
        // The dialog plugin may be unavailable (e.g. older desktop shell);
        // fall back to the in-app browser instead of failing the pick.
        if (!cancelled && !request.handled) {
          request.handled = true;
          setNativeDialogFailed(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [acceptedExtensions, desktopNative, mode, multiple, onClose, onSelect, onSelectMany, open, title, value]);

  // Trigger the OS/browser file chooser synchronously in layout commit so the
  // user's click activation is preserved on Android WebView and Safari.
  useLayoutEffect(() => {
    if (!open || !useSystemFileInput) {
      systemOpenedRef.current = false;
      systemPickedRef.current = false;
      windowBlurredRef.current = false;
      clearCancelTimer();
      return;
    }
    if (!systemOpenedRef.current) {
      systemOpenedRef.current = true;
      systemPickedRef.current = false;
      windowBlurredRef.current = false;
      systemInputRef.current?.click();
    }
  }, [clearCancelTimer, open, useSystemFileInput]);

  useEffect(() => {
    if (!open || !useSystemFileInput) {
      return;
    }
    const input = systemInputRef.current;
    const handleCancel = () => {
      clearCancelTimer();
      if (!systemPickedRef.current && !stagingBusyRef.current) {
        onCloseRef.current();
      }
    };
    const handleWindowBlur = () => {
      windowBlurredRef.current = true;
    };
    const handleWindowFocus = () => {
      if (!windowBlurredRef.current || systemPickedRef.current || stagingBusyRef.current) {
        return;
      }
      clearCancelTimer();
      // Some Android WebViews restore window focus slightly before input.onchange fires.
      cancelTimerRef.current = window.setTimeout(() => {
        cancelTimerRef.current = null;
        if (!systemPickedRef.current && !stagingBusyRef.current) {
          onCloseRef.current();
        }
      }, 400);
    };

    input?.addEventListener("cancel", handleCancel);
    window.addEventListener("blur", handleWindowBlur);
    window.addEventListener("focus", handleWindowFocus);
    return () => {
      clearCancelTimer();
      input?.removeEventListener("cancel", handleCancel);
      window.removeEventListener("blur", handleWindowBlur);
      window.removeEventListener("focus", handleWindowFocus);
    };
  }, [clearCancelTimer, open, useSystemFileInput]);

  const handleConfirm = () => {
    if (!confirmPaths.length) {
      return;
    }
    if (multiple && mode === "file") {
      onSelectMany?.(confirmPaths);
    } else {
      onSelect(confirmPaths[0]);
    }
    onClose();
  };

  const handleOpenFile = useCallback(
    (path: string) => {
      onSelect(path);
      onClose();
    },
    [onClose, onSelect],
  );

  const handleSelectionChange = useCallback((selection: { confirmPaths: string[] }) => {
    setConfirmPaths(selection.confirmPaths);
  }, []);

  const systemAccept = buildSystemFileAccept(acceptedExtensions);

  const stageFiles = useCallback(
    (files: File[]) => {
      if (onStageFiles) {
        return onStageFiles(files);
      }
      const platformStage = getPlatform().files.stageUploads;
      if (platformStage) {
        return platformStage(files);
      }
      return stageUploadedFiles(files, "uploads");
    },
    [onStageFiles],
  );

  const handleSystemFilePick = async (event: ChangeEvent<HTMLInputElement>) => {
    systemPickedRef.current = true;
    clearCancelTimer();
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) {
      onClose();
      return;
    }
    const runId = (activeRunIdRef.current += 1);
    setStagingBusy(true);
    setStagingError("");
    try {
      const stagedPaths = await stageFiles(files);
      if (activeRunIdRef.current !== runId) {
        return;
      }
      if (multiple && mode === "file" && onSelectMany) {
        onSelectMany(stagedPaths);
      } else if (stagedPaths[0]) {
        onSelect(stagedPaths[0]);
      }
      onClose();
    } catch (error) {
      if (activeRunIdRef.current !== runId) {
        return;
      }
      setStagingError(formatPlatformError(error, t));
    } finally {
      if (activeRunIdRef.current === runId) {
        setStagingBusy(false);
      }
    }
  };

  if (!open) {
    return null;
  }
  if (desktopNative && !nativeDialogFailed) {
    // The native dialog owns the whole flow; render nothing behind it.
    return null;
  }

  if (useSystemFileInput) {
    const hiddenInput = (
      <input
        accept={systemAccept}
        aria-label={title}
        className="path-picker__standalone-input"
        multiple={multiple && mode === "file"}
        onChange={(event) => void handleSystemFilePick(event)}
        ref={systemInputRef}
        type="file"
      />
    );
    if (!stagingBusy && !stagingError) {
      return hiddenInput;
    }
    return (
      <>
        {hiddenInput}
        <Dialog
          bodyClassName="path-picker__body"
          className="path-picker path-picker--standalone"
          closeLabel={t("common.close")}
          footer={
            <>
              <Button onClick={onClose}>{t("common.cancel")}</Button>
              {stagingError ? (
                <Button
                  icon={<Upload aria-hidden className="button__icon" />}
                  onClick={() => {
                    systemPickedRef.current = false;
                    setStagingError("");
                    systemInputRef.current?.click();
                  }}
                  variant="primary"
                >
                  {t("filePicker.standalone.pickFromDevice")}
                </Button>
              ) : null}
            </>
          }
          onClose={onClose}
          open={open}
          title={title}
        >
          <div className="path-picker__standalone-box">
            {stagingBusy ? <p className="path-picker__standalone-note">{t("filePicker.standalone.reading")}</p> : null}
            {stagingError ? <p className="path-picker__error">{stagingError}</p> : null}
          </div>
        </Dialog>
      </>
    );
  }

  if (hideDesktopOnly && mode === "directory") {
    return (
      <Dialog
        bodyClassName="path-picker__body"
        className="path-picker path-picker--standalone"
        closeLabel={t("common.close")}
        footer={<Button onClick={onClose}>{t("common.cancel")}</Button>}
        onClose={onClose}
        open={open}
        title={title}
      >
        <div className="path-picker__standalone-box">
          <p className="path-picker__standalone-note">{t("filePicker.standalone.directoryUnsupported")}</p>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      bodyClassName="path-picker__body"
      className="path-picker"
      closeLabel={t("common.close")}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            disabled={!confirmPaths.length}
            icon={<Check aria-hidden className="button__icon" />}
            onClick={handleConfirm}
            variant="primary"
          >
            {confirmLabelForMode(mode, t)}
          </Button>
        </>
      }
      onClose={onClose}
      open={open}
      title={title}
    >
      <FileManager
        acceptedExtensions={acceptedExtensions}
        mode={mode}
        multiple={multiple}
        onBrowse={onBrowse}
        onOpenFile={handleOpenFile}
        onSelectionChange={handleSelectionChange}
        value={value}
      />
    </Dialog>
  );
}
