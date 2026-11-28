import { useEffect, useRef, type DragEvent, type FocusEvent, type RefObject } from "react";
import { Send, X } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import type { ChatAttachmentInput } from "../../../shared/platform/types";
import { IconButton, TextInput } from "../../../shared/ui";

interface MiniAvatarInputBarProps {
  asrRunning: boolean;
  attachments: ChatAttachmentInput[];
  batchEnabled: boolean;
  focusInputSoon: () => void;
  inputBarRef: RefObject<HTMLDivElement>;
  inputDisabled: boolean;
  inputPinned: boolean;
  inputRef: RefObject<HTMLInputElement>;
  inputValue: string;
  locked: boolean;
  longPressTalk: boolean;
  onBlurCapture: (event: FocusEvent<HTMLDivElement>) => void;
  onChangeInput: (value: string) => void;
  onCloseInput: () => void;
  onDragLeave: (event: DragEvent<HTMLElement>) => void;
  onDragOver: (event: DragEvent<HTMLElement>) => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
  onFlushBatch: () => void | Promise<void>;
  onInputActivity: (state: { composing: boolean; hasText: boolean }) => void;
  onRemoveAttachment: (attachment: ChatAttachmentInput) => void;
  onSubmit: (textOverride?: string) => void | Promise<void>;
  previousMessages: string[];
  submitDisabled: boolean;
}

export function MiniAvatarInputBar({
  asrRunning,
  attachments,
  batchEnabled,
  focusInputSoon,
  inputBarRef,
  inputDisabled,
  inputPinned,
  inputRef,
  inputValue,
  locked,
  longPressTalk,
  onBlurCapture,
  onChangeInput,
  onCloseInput,
  onDragLeave,
  onDragOver,
  onDrop,
  onFlushBatch,
  onInputActivity,
  onRemoveAttachment,
  onSubmit,
  previousMessages,
  submitDisabled,
}: MiniAvatarInputBarProps) {
  const { t } = useI18n();
  const historyIndexRef = useRef(-1);
  const inputActivityRef = useRef("");

  useEffect(() => {
    if (!inputValue.trim()) {
      inputActivityRef.current = "false:false";
    }
  }, [inputValue]);

  useEffect(() => {
    historyIndexRef.current = -1;
  }, [previousMessages]);

  const reportInputActivity = (nextValue: string, composing: boolean) => {
    if (!batchEnabled) {
      return;
    }
    const activity = { composing, hasText: Boolean(nextValue.trim()) };
    const key = `${activity.hasText}:${activity.composing}`;
    if (inputActivityRef.current === key) {
      return;
    }
    inputActivityRef.current = key;
    onInputActivity(activity);
  };

  const handleInputChange = (nextValue: string) => {
    historyIndexRef.current = -1;
    onChangeInput(nextValue);
    reportInputActivity(nextValue, false);
  };

  const recallPreviousMessage = () => {
    if (!previousMessages.length || (inputValue && historyIndexRef.current < 0)) {
      return false;
    }
    historyIndexRef.current = (historyIndexRef.current + 1) % previousMessages.length;
    const previousMessage = previousMessages[historyIndexRef.current]!;
    onChangeInput(previousMessage);
    reportInputActivity(previousMessage, false);
    return true;
  };

  const canSubmit = Boolean(inputValue.trim() || attachments.length) && !inputDisabled && !submitDisabled && !locked;

  const submitKeepingExpanded = async (flushBatch = false) => {
    if (!canSubmit) {
      return;
    }
    if (inputRef.current && !inputRef.current.disabled) {
      inputRef.current.focus();
    }
    await onSubmit();
    if (flushBatch && batchEnabled) {
      await onFlushBatch();
    }
    focusInputSoon();
  };

  return (
    <div
      className="mini-avatar__input-bar"
      data-chat-stage-hitbox="true"
      onBlurCapture={onBlurCapture}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
      ref={inputBarRef}
      tabIndex={-1}
    >
      {attachments.length ? (
        <div aria-label={t("chat.input.attachments")} className="mini-avatar__attachments">
          {attachments.map((attachment) => (
            <button
              aria-label={t("chat.input.removeAttachment", { name: attachment.name })}
              className="mini-avatar__attachment-chip"
              disabled={inputDisabled}
              key={`${attachment.kind}:${attachment.path}`}
              onClick={() => onRemoveAttachment(attachment)}
              onMouseDown={(event) => event.preventDefault()}
              title={attachment.name}
              type="button"
            >
              <span className="mini-avatar__attachment-name">{attachment.name}</span>
              <X aria-hidden className="mini-avatar__attachment-remove" />
            </button>
          ))}
        </div>
      ) : null}
      <div className="mini-avatar__input-row">
        <TextInput
          autoComplete="off"
          className="mini-avatar__input"
          disabled={inputDisabled || locked}
          onChange={(event) => handleInputChange(event.target.value)}
          onCompositionEnd={(event) => reportInputActivity(event.currentTarget.value, false)}
          onCompositionStart={(event) => reportInputActivity(event.currentTarget.value, true)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing && !(longPressTalk && asrRunning)) {
              event.preventDefault();
              onCloseInput();
              return;
            }
            if (event.key === "ArrowUp" && !event.nativeEvent.isComposing && recallPreviousMessage()) {
              event.preventDefault();
              return;
            }
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submitKeepingExpanded(event.ctrlKey);
            }
          }}
          placeholder={t("chat.input.placeholder")}
          ref={inputRef}
          value={inputValue}
        />
        <IconButton
          className="mini-avatar__send-button"
          disabled={!canSubmit}
          label={t("chat.input.send")}
          onClick={() => void submitKeepingExpanded(false)}
          onMouseDown={(event) => event.preventDefault()}
        >
          <Send aria-hidden className="icon-button__icon" />
        </IconButton>
        {inputPinned ? (
          <IconButton className="mini-avatar__close-input" label={t("chat.mini.collapseInput")} onClick={onCloseInput}>
            <X aria-hidden className="icon-button__icon" />
          </IconButton>
        ) : null}
      </div>
    </div>
  );
}
