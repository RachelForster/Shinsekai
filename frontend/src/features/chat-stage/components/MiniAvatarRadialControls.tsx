import type { RefObject } from "react";
import {
  Check,
  FileText,
  ImagePlus,
  Keyboard,
  LoaderCircle,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  Play,
  Plus,
} from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import type { ChatAttachmentInput } from "../../../shared/platform/types";
import { IconButton } from "../../../shared/ui";
import { classNames } from "../chatStageUtils";

interface MiniAvatarRadialControlsProps {
  asrEnabled: boolean;
  asrLoading: boolean;
  asrRunning: boolean;
  autoPlay: boolean;
  chatButtonRef: RefObject<HTMLButtonElement>;
  controlsVisible: boolean;
  formattedInputShortcut: string;
  inputDisabled: boolean;
  inputPinned: boolean;
  locked: boolean;
  longPressTalk: boolean;
  onAutoPlayChange?: (value: boolean) => void;
  onClosePlusMenu: () => void;
  onExitMiniMode: () => void;
  onLongPressTalkChange?: (value: boolean) => void;
  onPickAttachment: (kind: ChatAttachmentInput["kind"]) => void;
  onPreviewBubble: () => void;
  onToggleAsr: () => void;
  onToggleInputPinned: () => void;
  onTogglePlusMenu: () => void;
  onToggleScreenShare?: () => void;
  plusMenuOpen: boolean;
  screenShareStarting: boolean;
  screenSharing: boolean;
}

export function MiniAvatarRadialControls({
  asrEnabled,
  asrLoading,
  asrRunning,
  autoPlay,
  chatButtonRef,
  controlsVisible,
  formattedInputShortcut,
  inputDisabled,
  inputPinned,
  locked,
  longPressTalk,
  onAutoPlayChange,
  onClosePlusMenu,
  onExitMiniMode,
  onLongPressTalkChange,
  onPickAttachment,
  onPreviewBubble,
  onToggleAsr,
  onToggleInputPinned,
  onTogglePlusMenu,
  onToggleScreenShare,
  plusMenuOpen,
  screenShareStarting,
  screenSharing,
}: MiniAvatarRadialControlsProps) {
  const { t } = useI18n();
  const asrLabel = t(asrEnabled ? "chat.toolbar.pauseAsr" : "chat.toolbar.resumeAsr");
  const asrIcon = asrLoading ? (
    <LoaderCircle aria-hidden className="icon-button__icon input-layer__asr-spinner" />
  ) : asrEnabled ? (
    <MicOff aria-hidden className="icon-button__icon" />
  ) : (
    <Mic aria-hidden className="icon-button__icon" />
  );

  return (
    <>
      {asrEnabled || asrRunning || asrLoading ? (
        <span
          aria-label={t("chat.mini.micActive")}
          className="mini-avatar__mic-badge"
          data-listening={asrRunning ? "true" : "false"}
          role="status"
          title={t("chat.mini.micActive")}
        >
          <Mic aria-hidden className="mini-avatar__mic-badge-icon" />
        </span>
      ) : null}

      <div
        aria-label={t("chat.mini.controlsLabel")}
        className="mini-avatar__controls"
        data-visible={controlsVisible ? "true" : "false"}
        role="toolbar"
      >
        <IconButton
          className="mini-avatar__satellite mini-avatar__satellite--exit"
          label={t("chat.mini.exit")}
          onClick={onExitMiniMode}
          tabIndex={controlsVisible ? 0 : -1}
        >
          <Maximize2 aria-hidden className="icon-button__icon" />
        </IconButton>

        <IconButton
          aria-busy={asrLoading}
          aria-pressed={asrEnabled}
          className={classNames(
            "mini-avatar__satellite mini-avatar__satellite--voice",
            asrEnabled && "mini-avatar__satellite--active",
          )}
          data-active={asrEnabled ? "true" : "false"}
          disabled={locked || (inputDisabled && !asrEnabled)}
          label={asrLabel}
          onClick={onToggleAsr}
          tabIndex={controlsVisible ? 0 : -1}
        >
          {asrIcon}
        </IconButton>

        <IconButton
          aria-expanded={inputPinned}
          aria-keyshortcuts={formattedInputShortcut || undefined}
          aria-pressed={inputPinned}
          className={classNames(
            "mini-avatar__satellite mini-avatar__satellite--chat",
            inputPinned && "mini-avatar__satellite--active",
          )}
          data-active={inputPinned ? "true" : "false"}
          disabled={locked}
          label={t(inputPinned ? "chat.mini.collapseInput" : "chat.mini.toggleInput")}
          onClick={onToggleInputPinned}
          onPointerEnter={onPreviewBubble}
          ref={chatButtonRef}
          tabIndex={controlsVisible ? 0 : -1}
          title={
            formattedInputShortcut
              ? `${t(inputPinned ? "chat.mini.collapseInput" : "chat.mini.toggleInput")} (${formattedInputShortcut})`
              : t(inputPinned ? "chat.mini.collapseInput" : "chat.mini.toggleInput")
          }
        >
          <MessageSquare aria-hidden className="icon-button__icon" />
        </IconButton>

        <IconButton
          aria-expanded={plusMenuOpen}
          className={classNames(
            "mini-avatar__satellite mini-avatar__satellite--plus",
            plusMenuOpen && "mini-avatar__satellite--active",
          )}
          data-active={plusMenuOpen ? "true" : "false"}
          disabled={locked}
          label={t("chat.input.moreActions")}
          onClick={onTogglePlusMenu}
          tabIndex={controlsVisible ? 0 : -1}
        >
          <Plus aria-hidden className="icon-button__icon" />
        </IconButton>
      </div>

      {plusMenuOpen ? (
        <div
          aria-label={t("chat.input.moreActions")}
          className="mini-avatar__plus-menu"
          data-chat-stage-hitbox="true"
          role="group"
        >
          <button
            className="mini-avatar__plus-item"
            disabled={inputDisabled}
            onClick={() => onPickAttachment("image")}
            type="button"
          >
            <ImagePlus aria-hidden className="mini-avatar__plus-icon" />
            <span>{t("chat.input.attachImage")}</span>
          </button>
          <button
            className="mini-avatar__plus-item"
            disabled={inputDisabled}
            onClick={() => onPickAttachment("file")}
            type="button"
          >
            <FileText aria-hidden className="mini-avatar__plus-icon" />
            <span>{t("chat.input.attachFile")}</span>
          </button>
          {onToggleScreenShare ? (
            <button
              className="mini-avatar__plus-item"
              disabled={screenShareStarting}
              onClick={() => {
                onClosePlusMenu();
                onToggleScreenShare();
              }}
              type="button"
            >
              {screenSharing ? (
                <MonitorOff aria-hidden className="mini-avatar__plus-icon" />
              ) : (
                <MonitorUp aria-hidden className="mini-avatar__plus-icon" />
              )}
              <span className="mini-avatar__plus-item-label">
                {t(screenSharing ? "chat.toolbar.stopShareScreen" : "chat.toolbar.shareScreen")}
              </span>
            </button>
          ) : null}
          {onAutoPlayChange ? (
            <button
              aria-checked={autoPlay}
              className={classNames("mini-avatar__plus-item", autoPlay && "mini-avatar__plus-item--active")}
              onClick={() => {
                onClosePlusMenu();
                onAutoPlayChange(!autoPlay);
              }}
              role="menuitemcheckbox"
              type="button"
            >
              <Play aria-hidden className="mini-avatar__plus-icon" />
              <span className="mini-avatar__plus-item-label">{t("chat.toolbar.autoPlay")}</span>
              {autoPlay ? <Check aria-hidden className="mini-avatar__plus-check" /> : null}
            </button>
          ) : null}
          {onLongPressTalkChange ? (
            <button
              aria-checked={longPressTalk}
              className={classNames("mini-avatar__plus-item", longPressTalk && "mini-avatar__plus-item--active")}
              onClick={() => {
                onClosePlusMenu();
                onLongPressTalkChange(!longPressTalk);
              }}
              role="menuitemcheckbox"
              type="button"
            >
              <Keyboard aria-hidden className="mini-avatar__plus-icon" />
              <span className="mini-avatar__plus-item-label">{t("chat.config.longPressTalk")}</span>
              {longPressTalk ? <Check aria-hidden className="mini-avatar__plus-check" /> : null}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
