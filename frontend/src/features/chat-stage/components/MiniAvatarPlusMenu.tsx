import type { ReactNode } from "react";
import { Check, FileText, ImagePlus, Keyboard, MonitorOff, MonitorUp, Play, Video, VideoOff } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import type { ChatAttachmentInput } from "../../../shared/platform/types";
import { classNames } from "../chatStageUtils";

interface MiniAvatarPlusMenuProps {
  autoPlay: boolean;
  inputDisabled: boolean;
  longPressTalk: boolean;
  onAutoPlayChange?: (value: boolean) => void;
  onClosePlusMenu: () => void;
  onLongPressTalkChange?: (value: boolean) => void;
  onPickAttachment: (kind: ChatAttachmentInput["kind"]) => void;
  onToggleScreenShare?: () => void;
  onToggleVideoCall?: () => void;
  screenShareStarting: boolean;
  screenSharing: boolean;
  videoCallActive: boolean;
  videoCallStarting: boolean;
}

interface MenuToggleEntry {
  active: boolean;
  icon: ReactNode;
  id: string;
  label: string;
  onToggle: () => void;
}

export function MiniAvatarPlusMenu({
  autoPlay,
  inputDisabled,
  longPressTalk,
  onAutoPlayChange,
  onClosePlusMenu,
  onLongPressTalkChange,
  onPickAttachment,
  onToggleScreenShare,
  onToggleVideoCall,
  screenShareStarting,
  screenSharing,
  videoCallActive,
  videoCallStarting,
}: MiniAvatarPlusMenuProps) {
  const { t } = useI18n();

  const perceptionItems = [
    onToggleScreenShare
      ? {
          disabled: screenShareStarting,
          icon: screenSharing ? (
            <MonitorOff aria-hidden className="mini-avatar__plus-icon" />
          ) : (
            <MonitorUp aria-hidden className="mini-avatar__plus-icon" />
          ),
          id: "screen-share",
          label: t(screenSharing ? "chat.toolbar.stopShareScreen" : "chat.toolbar.shareScreen"),
          onClick: onToggleScreenShare,
        }
      : null,
    onToggleVideoCall
      ? {
          disabled: videoCallStarting,
          icon: videoCallActive ? (
            <VideoOff aria-hidden className="mini-avatar__plus-icon" />
          ) : (
            <Video aria-hidden className="mini-avatar__plus-icon" />
          ),
          id: "video-call",
          label: t(videoCallActive ? "chat.toolbar.stopVideoCall" : "chat.toolbar.videoCall"),
          onClick: onToggleVideoCall,
        }
      : null,
  ].filter((item): item is NonNullable<typeof item> => item !== null);

  const preferenceToggles: MenuToggleEntry[] = [];
  if (onAutoPlayChange) {
    preferenceToggles.push({
      active: autoPlay,
      icon: <Play aria-hidden className="mini-avatar__plus-icon" />,
      id: "auto-play",
      label: t("chat.toolbar.autoPlay"),
      onToggle: () => onAutoPlayChange(!autoPlay),
    });
  }
  if (onLongPressTalkChange) {
    preferenceToggles.push({
      active: longPressTalk,
      icon: <Keyboard aria-hidden className="mini-avatar__plus-icon" />,
      id: "long-press-talk",
      label: t("chat.config.longPressTalk"),
      onToggle: () => onLongPressTalkChange(!longPressTalk),
    });
  }

  return (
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
      {perceptionItems.map((item) => (
        <button
          className="mini-avatar__plus-item"
          disabled={item.disabled}
          key={item.id}
          onClick={() => {
            onClosePlusMenu();
            item.onClick();
          }}
          type="button"
        >
          {item.icon}
          <span className="mini-avatar__plus-item-label">{item.label}</span>
        </button>
      ))}
      {preferenceToggles.map((item) => (
        <button
          aria-checked={item.active}
          className={classNames("mini-avatar__plus-item", item.active && "mini-avatar__plus-item--active")}
          key={item.id}
          onClick={() => {
            onClosePlusMenu();
            item.onToggle();
          }}
          role="menuitemcheckbox"
          type="button"
        >
          {item.icon}
          <span className="mini-avatar__plus-item-label">{item.label}</span>
          {item.active ? <Check aria-hidden className="mini-avatar__plus-check" /> : null}
        </button>
      ))}
    </div>
  );
}
