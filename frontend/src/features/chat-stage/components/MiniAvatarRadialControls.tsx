import type { RefObject } from "react";
import { LoaderCircle, Maximize2, MessageSquare, Mic, MicOff, Plus } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import type { ChatAttachmentInput } from "../../../shared/platform/types";
import { IconButton } from "../../../shared/ui";
import { classNames } from "../chatStageUtils";
import { MiniAvatarPlusMenu } from "./MiniAvatarPlusMenu";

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
  onToggleVideoCall?: () => void;
  plusMenuOpen: boolean;
  screenShareStarting: boolean;
  screenSharing: boolean;
  videoCallActive?: boolean;
  videoCallStarting?: boolean;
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
  onToggleVideoCall,
  plusMenuOpen,
  screenShareStarting,
  screenSharing,
  videoCallActive = false,
  videoCallStarting = false,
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
        <MiniAvatarPlusMenu
          autoPlay={autoPlay}
          inputDisabled={inputDisabled}
          longPressTalk={longPressTalk}
          onAutoPlayChange={onAutoPlayChange}
          onClosePlusMenu={onClosePlusMenu}
          onLongPressTalkChange={onLongPressTalkChange}
          onPickAttachment={onPickAttachment}
          onToggleScreenShare={onToggleScreenShare}
          onToggleVideoCall={onToggleVideoCall}
          screenShareStarting={screenShareStarting}
          screenSharing={screenSharing}
          videoCallActive={videoCallActive}
          videoCallStarting={videoCallStarting}
        />
      ) : null}
    </>
  );
}
