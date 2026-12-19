import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { Check, ChevronDown, Mic, X } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import type { ImAttachment } from "../../../shared/platform/types";
import { Button } from "../../../shared/ui";
import { CHAT_IMAGE_EXTENSIONS } from "../../chat-stage/attachments";
import { getImControllersBySlot } from "../registry";
import type { ImControllerContext, ImSendKeyMode } from "../types";
import { ImActionButton } from "./ImActionButton";
import { ImEmojiPopover } from "./popovers/ImEmojiPopover";
import "./ImComposer.css";

const MIN_COMPOSER_HEIGHT = 136;
const MAX_COMPOSER_HEIGHT = 360;
const DEFAULT_COMPOSER_HEIGHT = 172;

export interface ImComposerProps {
  asrRecording: boolean;
  asrTranscribing: boolean;
  attachments: readonly ImAttachment[];
  canSubmit: boolean;
  controllerContext: ImControllerContext;
  disabled: boolean;
  fileInputRef: RefObject<HTMLInputElement>;
  imageInputRef: RefObject<HTMLInputElement>;
  onCloseAction: () => void;
  onDraftChange: (value: string) => void;
  onDropFiles: (files: File[]) => Promise<void>;
  onPickedFiles: (input: HTMLInputElement) => void;
  onRemoveAttachment: (attachment: ImAttachment) => void;
  onSendKeyModeChange: (mode: ImSendKeyMode) => void;
  onSubmit: () => Promise<void>;
  previousMessages: readonly string[];
  sendKeyMode: ImSendKeyMode;
  value: string;
}

export function ImComposer({
  asrRecording,
  asrTranscribing,
  attachments,
  canSubmit,
  controllerContext,
  disabled,
  fileInputRef,
  imageInputRef,
  onCloseAction,
  onDraftChange,
  onDropFiles,
  onPickedFiles,
  onRemoveAttachment,
  onSendKeyModeChange,
  onSubmit,
  previousMessages,
  sendKeyMode,
  value,
}: ImComposerProps) {
  const { t } = useI18n();
  const [height, setHeight] = useState(DEFAULT_COMPOSER_HEIGHT);
  const [dragActive, setDragActive] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const submitBtnRef = useRef<HTMLButtonElement | null>(null);
  const pendingRefocusRef = useRef(false);
  const historyIndexRef = useRef(-1);
  const resizeRef = useRef<{ startHeight: number; startY: number } | null>(null);

  const leftControllers = getImControllersBySlot("composer-left");
  const rightControllers = getImControllersBySlot("composer-right");

  useEffect(() => {
    historyIndexRef.current = -1;
  }, [previousMessages]);

  useEffect(() => {
    pendingRefocusRef.current = false;
  }, [controllerContext.activeThread?.id]);

  const focusTextareaIfIdle = useCallback(() => {
    const el = textareaRef.current;
    if (!el || el.disabled) {
      return;
    }
    const active = document.activeElement;
    if (active && active !== document.body && active !== el && active !== submitBtnRef.current) {
      return;
    }
    el.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!disabled && pendingRefocusRef.current) {
      pendingRefocusRef.current = false;
      window.requestAnimationFrame(() => {
        focusTextareaIfIdle();
      });
    }
  }, [disabled, focusTextareaIfIdle]);

  const handleSubmit = () => {
    if (!canSubmit) {
      return;
    }
    pendingRefocusRef.current = true;
    void onSubmit().finally(() => {
      window.requestAnimationFrame(() => {
        if (pendingRefocusRef.current && !textareaRef.current?.disabled) {
          pendingRefocusRef.current = false;
          focusTextareaIfIdle();
        }
      });
    });
  };

  const handleChange = (nextText: string) => {
    historyIndexRef.current = -1;
    onDraftChange(nextText);
  };

  const handleInsertEmoji = (emoji: string) => {
    const textarea = textareaRef.current;
    if (!textarea) {
      handleChange(`${value}${emoji}`);
      return;
    }
    const start = textarea.selectionStart ?? value.length;
    const end = textarea.selectionEnd ?? value.length;
    const nextValue = `${value.slice(0, start)}${emoji}${value.slice(end)}`;
    handleChange(nextValue);
    window.requestAnimationFrame(() => {
      const nextCursor = start + emoji.length;
      textarea.focus();
      textarea.setSelectionRange(nextCursor, nextCursor);
    });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "ArrowUp" && !event.nativeEvent.isComposing && previousMessages.length && !value) {
      historyIndexRef.current = (historyIndexRef.current + 1) % previousMessages.length;
      const recalled = previousMessages[historyIndexRef.current] ?? "";
      onDraftChange(recalled);
      event.preventDefault();
      return;
    }
    if (event.key !== "Enter" || event.nativeEvent.isComposing) {
      return;
    }
    const shouldSubmit = sendKeyMode === "enter" ? !event.shiftKey && !event.ctrlKey : event.ctrlKey || event.metaKey;
    if (!shouldSubmit) {
      return;
    }
    event.preventDefault();
    if (canSubmit) {
      handleSubmit();
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (disabled) return;
    const pastedFiles = Array.from(event.clipboardData?.items ?? [])
      .filter((item) => item.kind === "file")
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null);
    if (pastedFiles.length > 0) {
      event.preventDefault();
      void onDropFiles(pastedFiles);
    }
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (disabled || !Array.from(event.dataTransfer.types).includes("Files")) {
      return;
    }
    event.preventDefault();
    setDragActive(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (event.currentTarget === event.target) {
      setDragActive(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    if (disabled) return;
    event.preventDefault();
    setDragActive(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) {
      void onDropFiles(files);
    }
  };

  const handleResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    resizeRef.current = { startHeight: height, startY: event.clientY };
  };

  const handleResizePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizeRef.current) return;
    const delta = resizeRef.current.startY - event.clientY;
    setHeight(Math.min(MAX_COMPOSER_HEIGHT, Math.max(MIN_COMPOSER_HEIGHT, resizeRef.current.startHeight + delta)));
  };

  const handleResizePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizeRef.current) return;
    resizeRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  return (
    <section
      aria-label={t("im.composer.ariaLabel")}
      className="im-composer"
      data-drag-active={dragActive ? "true" : "false"}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      style={{ height: `${height}px` }}
    >
      <input
        accept={CHAT_IMAGE_EXTENSIONS.join(",")}
        aria-label={t("chat.input.imagePickerTitle")}
        hidden
        multiple
        onChange={(event) => onPickedFiles(event.currentTarget)}
        ref={imageInputRef}
        type="file"
      />
      <input
        aria-label={t("chat.input.filePickerTitle")}
        hidden
        multiple
        onChange={(event) => onPickedFiles(event.currentTarget)}
        ref={fileInputRef}
        type="file"
      />

      <div
        aria-label={t("im.composer.resizeHandle")}
        aria-orientation="horizontal"
        className="im-composer__resizer"
        onKeyDown={(event) => {
          if (event.key === "ArrowUp") {
            event.preventDefault();
            setHeight((current) => Math.min(MAX_COMPOSER_HEIGHT, current + 16));
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            setHeight((current) => Math.max(MIN_COMPOSER_HEIGHT, current - 16));
          }
        }}
        onPointerCancel={handleResizePointerEnd}
        onPointerDown={handleResizePointerDown}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerEnd}
        role="separator"
        tabIndex={0}
      />

      <div className="im-composer__toolbar">
        <div className="im-composer__tools-left" role="toolbar" aria-label={t("im.composer.ariaLabel")}>
          {leftControllers.map((controller) => (
            <ImActionButton controller={controller} ctx={controllerContext} key={controller.id} />
          ))}
        </div>
        <div className="im-composer__tools-right" role="toolbar">
          {rightControllers.map((controller) => (
            <ImActionButton controller={controller} ctx={controllerContext} key={controller.id} />
          ))}
        </div>

        {controllerContext.openPopover === "emoji" ? (
          <ImEmojiPopover onClose={controllerContext.closePopovers} onInsertEmoji={handleInsertEmoji} />
        ) : null}
      </div>

      {attachments.length > 0 || asrRecording || asrTranscribing ? (
        <div className="im-composer__strips">
          {attachments.map((attachment) => (
            <button
              aria-label={t("chat.input.removeAttachment", { name: attachment.name })}
              className="im-composer__chip"
              disabled={disabled}
              key={`${attachment.kind}:${attachment.path}`}
              onClick={() => onRemoveAttachment(attachment)}
              type="button"
            >
              <span>{attachment.name}</span>
              <X aria-hidden size={12} />
            </button>
          ))}
          {asrRecording || asrTranscribing ? (
            <span className="im-composer__status-pill" role="status">
              <Mic aria-hidden size={12} />
              <span>{t("im.composer.asrListening")}</span>
            </span>
          ) : null}
        </div>
      ) : null}

      <textarea
        aria-label={t("im.composer.placeholder")}
        className="im-composer__textarea"
        disabled={disabled}
        onChange={(event) => handleChange(event.target.value)}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        placeholder={t("im.composer.placeholder")}
        ref={textareaRef}
        value={value}
      />

      <footer className="im-composer__footer">
        <Button className="im-composer__close-btn" onClick={onCloseAction}>
          {t("im.composer.close")}
        </Button>

        <div className="im-send-split">
          <button
            className="im-send-split__submit"
            disabled={!canSubmit}
            onClick={handleSubmit}
            ref={submitBtnRef}
            type="button"
          >
            {t("im.composer.send")}
          </button>
          <span aria-hidden className="im-send-split__divider" />
          <button
            aria-expanded={controllerContext.openPopover === "send-mode"}
            aria-haspopup="menu"
            aria-label={t("im.composer.sendOptions")}
            className="im-send-split__toggle"
            onClick={() => controllerContext.togglePopover("send-mode")}
            title={t("im.composer.sendOptions")}
            type="button"
          >
            <ChevronDown aria-hidden size={14} />
          </button>

          {controllerContext.openPopover === "send-mode" ? (
            <div aria-label={t("im.composer.sendOptions")} className="im-popover im-send-menu" role="menu">
              {(["enter", "ctrl-enter"] as const).map((mode) => {
                const selected = sendKeyMode === mode;
                return (
                  <button
                    aria-checked={selected}
                    className="im-send-menu__item"
                    key={mode}
                    onClick={() => {
                      onSendKeyModeChange(mode);
                      controllerContext.closePopovers();
                    }}
                    role="menuitemradio"
                    type="button"
                  >
                    <span className="im-send-menu__check">{selected ? <Check aria-hidden size={14} /> : null}</span>
                    <span>{t(mode === "enter" ? "im.composer.sendWithEnter" : "im.composer.sendWithCtrlEnter")}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </footer>
    </section>
  );
}
