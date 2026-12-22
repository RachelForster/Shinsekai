import { useEffect, useRef, type MouseEvent } from "react";
import { X } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import type { ChatOption, ChatToolConfirmation } from "../../../shared/platform/types";
import { chatOptionKey } from "../state/behaviorCommands";
import { toolConfirmationLabel } from "./toolConfirmationLabel";

interface MiniAvatarSpeechBubbleProps {
  bubbleVisible: boolean;
  busyText?: string;
  canAdvance: boolean;
  hasInteractiveOptions: boolean;
  isThinking: boolean;
  lineOpen: boolean;
  locked: boolean;
  noticeText: string;
  onAdvance: () => void;
  onDismiss: () => void;
  onResolveToolConfirmation: (action: "confirm" | "cancel") => void;
  onSelectOption: (option: ChatOption) => void;
  options: ChatOption[];
  reactionText: string;
  speakerLabel: string;
  toolConfirmation?: ChatToolConfirmation | null;
  trimmedDialog: string;
  typing: boolean;
}

export function MiniAvatarSpeechBubble({
  bubbleVisible,
  busyText,
  canAdvance,
  hasInteractiveOptions,
  isThinking,
  lineOpen,
  locked,
  noticeText,
  onAdvance,
  onDismiss,
  onResolveToolConfirmation,
  onSelectOption,
  options,
  reactionText,
  speakerLabel,
  toolConfirmation,
  trimmedDialog,
  typing,
}: MiniAvatarSpeechBubbleProps) {
  const { t } = useI18n();

  const bubbleHint = toolConfirmation
    ? t("chat.toolConfirmation.label")
    : hasInteractiveOptions
      ? t("chat.options.label")
      : isThinking
        ? ""
        : typing
          ? t("chat.mini.skipHint")
          : canAdvance
            ? `${t("chat.mini.nextHint")} ▾`
            : "";

  const currentText =
    noticeText ||
    (isThinking && !lineOpen
      ? busyText?.trim() || t("chat.mini.thinking")
      : lineOpen
        ? trimmedDialog
        : toolConfirmation?.detail?.trim()
          ? toolConfirmation.detail.trim()
          : !hasInteractiveOptions && !toolConfirmation
            ? reactionText
            : "");
  // Keep the last text and its speaker while the bubble fades out, so closing it never flashes something else.
  const lastShownRef = useRef<{ speaker: string; text: string } | null>(null);
  useEffect(() => {
    if (bubbleVisible) {
      lastShownRef.current = { speaker: speakerLabel, text: currentText };
    }
  }, [bubbleVisible, currentText, speakerLabel]);
  const shown =
    bubbleVisible || !lastShownRef.current
      ? { speaker: speakerLabel, text: bubbleVisible ? currentText : "" }
      : lastShownRef.current;

  const handleBubbleClick = (event: MouseEvent<HTMLElement>) => {
    if (
      event.target instanceof Element &&
      event.target.closest("button, a, input, textarea, select, [role='button']")
    ) {
      return;
    }
    if (toolConfirmation || hasInteractiveOptions || isThinking) {
      return;
    }
    if (typing || canAdvance) {
      onAdvance();
      return;
    }
    onDismiss();
  };

  return (
    <aside
      aria-hidden={!bubbleVisible}
      aria-live="polite"
      className="mini-avatar__bubble"
      data-chat-stage-hitbox={bubbleVisible ? "true" : undefined}
      data-visible={bubbleVisible ? "true" : "false"}
      onClick={handleBubbleClick}
    >
      {shown.speaker || bubbleHint || (!isThinking && !toolConfirmation && !hasInteractiveOptions) ? (
        <div className="mini-avatar__bubble-header">
          {shown.speaker ? <span className="mini-avatar__bubble-speaker">{shown.speaker}</span> : <span />}
          <span className="mini-avatar__bubble-meta">
            {bubbleHint ? <span className="mini-avatar__bubble-hint">{bubbleHint}</span> : null}
            {!toolConfirmation && !hasInteractiveOptions && !isThinking && !typing && !canAdvance ? (
              <button
                aria-label={t("chat.mini.dismissBubble")}
                className="mini-avatar__bubble-dismiss"
                onClick={(event) => {
                  event.stopPropagation();
                  onDismiss();
                }}
                title={t("chat.mini.dismissBubble")}
                type="button"
              >
                <X aria-hidden className="mini-avatar__bubble-dismiss-icon" />
              </button>
            ) : null}
          </span>
        </div>
      ) : null}

      {shown.text ? <div className="mini-avatar__bubble-body">{shown.text}</div> : null}

      {toolConfirmation ? (
        <div aria-label={t("chat.toolConfirmation.label")} className="mini-avatar__bubble-options" role="list">
          <button
            className="mini-avatar__option-button"
            onClick={() => onResolveToolConfirmation("confirm")}
            type="button"
          >
            {toolConfirmationLabel(toolConfirmation.toolName, t)}
          </button>
          <button
            className="mini-avatar__option-button mini-avatar__option-button--muted"
            onClick={() => onResolveToolConfirmation("cancel")}
            type="button"
          >
            {t("common.cancel")}
          </button>
        </div>
      ) : hasInteractiveOptions ? (
        <div aria-label={t("chat.options.label")} className="mini-avatar__bubble-options" role="list">
          {options.map((option) => {
            const label = typeof option === "string" ? option : option.label;
            const disabled = locked || (typeof option !== "string" && !option.enabled);
            const key = chatOptionKey(option);
            return (
              <button
                className="mini-avatar__option-button"
                disabled={disabled}
                key={key}
                onClick={() => onSelectOption(option)}
                type="button"
              >
                {label}
              </button>
            );
          })}
        </div>
      ) : null}
    </aside>
  );
}
