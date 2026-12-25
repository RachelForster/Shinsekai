import type { ReactNode } from "react";
import {
  Bot,
  Camera,
  FileText,
  History,
  ImagePlus,
  Lock,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  Play,
  RotateCcw,
  ScanLine,
  Settings,
  ShieldCheck,
  Shirt,
  SlidersHorizontal,
  Unlock,
  Video,
  VideoOff,
  X,
} from "lucide-react";

import type { TranslateFn } from "../../../shared/i18n";
import type { ChatCommand } from "../../../shared/platform/types";
import { ToolbarButton } from "../../../shared/ui";
import type { AgentWorkWindowState } from "../hooks/useAgentWorkWindow";

export const DESKTOP_CONTROL_ORDER = [
  "lock",
  "history",
  "auto",
  "outfit",
  "reroll",
  "asr",
  "screen-share",
  "screen-settings",
  "video-call",
  "chat-settings",
  "config",
  "close",
] as const;

/**
 * Higher priority controls stay visible inline longer when horizontal space tightens;
 * lower priority controls fold into the "More controls" overflow menu first.
 */
export const DESKTOP_CONTROL_PRIORITY: Readonly<Record<string, number>> = {
  lock: 100,
  history: 95,
  auto: 90,
  outfit: 85,
  reroll: 80,
  "chat-settings": 75,
  config: 70,
  asr: 65,
  "screen-share": 55,
  "screen-settings": 50,
  "video-call": 45,
  close: 30,
};

export const MOBILE_CONTROL_ORDER = [
  "history",
  "reroll",
  "chat-settings",
  "config",
  "auto",
  "asr",
  "screen-share",
  "screen-settings",
  "video-call",
  "outfit",
  "close",
] as const;

/** Phone bar: the row of icons under the input field. These stay on it; the rest opens from "more". */
export const PHONE_BAR_INLINE = ["asr", "attach-image", "take-photo", "history", "auto"] as const;
export const PHONE_BAR_OVERFLOW = [
  "agent-work",
  "agent-level",
  "outfit",
  "attach-file",
  "reroll",
  "chat-settings",
  "config",
  "screen-share",
  "screen-settings",
  "video-call",
  "close",
] as const;

export interface DialogControlItem {
  active?: boolean;
  ariaControls?: string;
  ariaExpanded?: boolean;
  ariaHasPopup?: "dialog" | "menu";
  ariaLabel: string;
  ariaPressed?: boolean;
  className?: string;
  disabled?: boolean;
  icon: ReactNode;
  id: string;
  label: string;
  onClick: () => void;
  /** Higher value = higher priority (stays inline longer; lower priority folds into "More" first). */
  priority: number;
}

export type MobileDialogControlItem = DialogControlItem;

export interface DialogStagePhoneBar {
  /** The assistant's work window; left out where no computer runs an assistant. */
  agentWork?: Pick<AgentWorkWindowState, "close" | "isOpen" | "open">;
  /** Attachments cannot be added right now (replay, or the input is disabled). */
  disabled?: boolean;
  onPickAttachments: (kind: "image" | "file") => void;
  onTakePhoto?: () => void;
  /** Voice input is available on this stage. */
  voice: boolean;
}

export interface DialogControlsBuilderInput {
  asrEnabled: boolean;
  auto: boolean;
  chatSettingsOpen: boolean;
  closeLabel: string;
  configOpen: boolean;
  hasSwitchableOutfits: boolean;
  hideCloseButton: boolean;
  locked?: boolean;
  onAutoChange: (auto: boolean) => void;
  onCloseSurface: () => void;
  onCommand: (command: ChatCommand) => void;
  onLockedChange?: (locked: boolean) => void;
  onOpenHistory: () => void;
  onOpenScreenSettings?: () => void;
  onToggleChatSettings: () => void;
  onToggleConfig: () => void;
  onToggleOutfit: () => void;
  onToggleScreenShare?: () => void;
  onToggleVideoCall?: () => void;
  outfitOpen: boolean;
  screenShareStarting: boolean;
  screenSharing: boolean;
  showAsrControl: boolean;
  t: TranslateFn;
  videoCallActive?: boolean;
  videoCallStarting?: boolean;
}

export function buildDialogControlCatalog({
  asrEnabled,
  auto,
  chatSettingsOpen,
  closeLabel,
  configOpen,
  hasSwitchableOutfits,
  hideCloseButton,
  locked = false,
  onAutoChange,
  onCloseSurface,
  onCommand,
  onLockedChange,
  onOpenHistory,
  onOpenScreenSettings,
  onToggleChatSettings,
  onToggleConfig,
  onToggleOutfit,
  onToggleScreenShare,
  onToggleVideoCall,
  outfitOpen,
  screenShareStarting,
  screenSharing,
  showAsrControl,
  t,
  videoCallActive = false,
  videoCallStarting = false,
}: DialogControlsBuilderInput): Partial<Record<string, DialogControlItem>> {
  const lockLabel = locked ? t("chat.toolbar.unlockActions") : t("chat.toolbar.lockActions");
  const lockText = locked ? t("chat.actionBar.unlock") : t("chat.actionBar.lock");

  return {
    asr: showAsrControl
      ? {
          active: asrEnabled,
          ariaLabel: t(asrEnabled ? "chat.toolbar.pauseAsr" : "chat.toolbar.resumeAsr"),
          icon: asrEnabled ? (
            <MicOff aria-hidden className="button__icon" />
          ) : (
            <Mic aria-hidden className="button__icon" />
          ),
          id: "asr",
          label: t(asrEnabled ? "chat.actionBar.pauseAsr" : "chat.actionBar.resumeAsr"),
          onClick: () => onCommand({ type: asrEnabled ? "pause-asr" : "resume-asr" }),
          priority: DESKTOP_CONTROL_PRIORITY.asr,
        }
      : undefined,
    auto: {
      active: auto,
      ariaLabel: t("chat.toolbar.autoPlay"),
      ariaPressed: auto,
      icon: <Play aria-hidden className="button__icon" />,
      id: "auto",
      label: t("chat.actionBar.auto"),
      onClick: () => onAutoChange(!auto),
      priority: DESKTOP_CONTROL_PRIORITY.auto,
    },
    "chat-settings": {
      active: chatSettingsOpen,
      ariaControls: "chat-turn-settings-popover",
      ariaExpanded: chatSettingsOpen,
      ariaLabel: t("chat.input.settings"),
      ariaPressed: chatSettingsOpen,
      icon: <Settings aria-hidden className="button__icon" />,
      id: "chat-settings",
      label: t("chat.actionBar.settings"),
      onClick: onToggleChatSettings,
      priority: DESKTOP_CONTROL_PRIORITY["chat-settings"],
    },
    close: hideCloseButton
      ? undefined
      : {
          ariaLabel: closeLabel,
          icon: <X aria-hidden className="button__icon" />,
          id: "close",
          label: t("chat.actionBar.close"),
          onClick: onCloseSurface,
          priority: DESKTOP_CONTROL_PRIORITY.close,
        },
    config: {
      active: configOpen,
      ariaControls: "chat-stage-dialog-config",
      ariaExpanded: configOpen,
      ariaLabel: t("chat.toolbar.config"),
      ariaPressed: configOpen,
      icon: <SlidersHorizontal aria-hidden className="button__icon" />,
      id: "config",
      label: t("chat.actionBar.config"),
      onClick: onToggleConfig,
      priority: DESKTOP_CONTROL_PRIORITY.config,
    },
    history: {
      ariaLabel: t("chat.toolbar.openHistory"),
      icon: <History aria-hidden className="button__icon" />,
      id: "history",
      label: t("chat.actionBar.history"),
      onClick: onOpenHistory,
      priority: DESKTOP_CONTROL_PRIORITY.history,
    },
    lock: onLockedChange
      ? {
          active: locked,
          ariaLabel: lockLabel,
          ariaPressed: locked,
          className: "dialog-stage-controls__button dialog-stage-controls__button--lock",
          icon: locked ? (
            <Lock aria-hidden className="button__icon" />
          ) : (
            <Unlock aria-hidden className="button__icon" />
          ),
          id: "lock",
          label: lockText,
          onClick: () => onLockedChange(!locked),
          priority: DESKTOP_CONTROL_PRIORITY.lock,
        }
      : undefined,
    outfit: hasSwitchableOutfits
      ? {
          active: outfitOpen,
          ariaControls: "chat-outfit-popover",
          ariaExpanded: outfitOpen,
          ariaLabel: t("chat.toolbar.outfit"),
          ariaPressed: outfitOpen,
          icon: <Shirt aria-hidden className="button__icon" />,
          id: "outfit",
          label: t("chat.actionBar.outfit"),
          onClick: onToggleOutfit,
          priority: DESKTOP_CONTROL_PRIORITY.outfit,
        }
      : undefined,
    reroll: {
      ariaLabel: t("chat.toolbar.reroll"),
      icon: <RotateCcw aria-hidden className="button__icon" />,
      id: "reroll",
      label: t("chat.actionBar.reroll"),
      onClick: () => onCommand({ type: "reroll" }),
      priority: DESKTOP_CONTROL_PRIORITY.reroll,
    },
    "screen-settings":
      screenSharing && onOpenScreenSettings
        ? {
            ariaHasPopup: "dialog",
            ariaLabel: t("chat.perception.screenSettings"),
            icon: <ScanLine aria-hidden className="button__icon" />,
            id: "screen-settings",
            label: t("chat.perception.screenSettings"),
            onClick: onOpenScreenSettings,
            priority: DESKTOP_CONTROL_PRIORITY["screen-settings"],
          }
        : undefined,
    "screen-share": onToggleScreenShare
      ? {
          active: screenSharing,
          ariaLabel: t(screenSharing ? "chat.toolbar.stopShareScreen" : "chat.toolbar.shareScreen"),
          ariaPressed: screenSharing,
          disabled: screenShareStarting,
          icon: screenSharing ? (
            <MonitorOff aria-hidden className="button__icon" />
          ) : (
            <MonitorUp aria-hidden className="button__icon" />
          ),
          id: "screen-share",
          label: t(screenSharing ? "chat.actionBar.stopShareScreen" : "chat.actionBar.shareScreen"),
          onClick: onToggleScreenShare,
          priority: DESKTOP_CONTROL_PRIORITY["screen-share"],
        }
      : undefined,
    "video-call": onToggleVideoCall
      ? {
          active: videoCallActive,
          ariaLabel: t(videoCallActive ? "chat.toolbar.stopVideoCall" : "chat.toolbar.videoCall"),
          ariaPressed: videoCallActive,
          disabled: videoCallStarting,
          icon: videoCallActive ? (
            <VideoOff aria-hidden className="button__icon" />
          ) : (
            <Video aria-hidden className="button__icon" />
          ),
          id: "video-call",
          label: t(videoCallActive ? "chat.actionBar.stopVideoCall" : "chat.actionBar.videoCall"),
          onClick: onToggleVideoCall,
          priority: DESKTOP_CONTROL_PRIORITY["video-call"],
        }
      : undefined,
  };
}

export function buildPhoneBarControlCatalog(
  input: DialogControlsBuilderInput,
  phoneBar: DialogStagePhoneBar,
  { levelOpen, onToggleLevel }: { levelOpen: boolean; onToggleLevel: () => void },
): Partial<Record<string, DialogControlItem>> {
  const { t } = input;
  const { agentWork } = phoneBar;
  return {
    ...buildDialogControlCatalog(input),
    "agent-level": agentWork && {
      active: levelOpen,
      ariaHasPopup: "dialog",
      ariaLabel: t("agent.level.title"),
      icon: <ShieldCheck aria-hidden className="button__icon" />,
      id: "agent-level",
      label: t("agent.level.title"),
      onClick: onToggleLevel,
      priority: 60,
    },
    "agent-work": agentWork && {
      active: agentWork.isOpen,
      ariaLabel: t("agent.work.title"),
      icon: <Bot aria-hidden className="button__icon" />,
      id: "agent-work",
      label: t("agent.work.title"),
      onClick: () => (agentWork.isOpen ? agentWork.close() : agentWork.open()),
      priority: 65,
    },
    "attach-file": {
      ariaLabel: t("chat.input.attachFile"),
      disabled: phoneBar.disabled,
      icon: <FileText aria-hidden className="button__icon" />,
      id: "attach-file",
      label: t("chat.input.attachFile"),
      onClick: () => phoneBar.onPickAttachments("file"),
      priority: 55,
    },
    "attach-image": {
      ariaLabel: t("chat.input.attachImage"),
      disabled: phoneBar.disabled,
      icon: <ImagePlus aria-hidden className="button__icon" />,
      id: "attach-image",
      label: t("chat.input.attachImage"),
      onClick: () => phoneBar.onPickAttachments("image"),
      priority: 90,
    },
    "take-photo": phoneBar.onTakePhoto
      ? {
          ariaLabel: t("chat.input.takePhoto"),
          disabled: phoneBar.disabled,
          icon: <Camera aria-hidden className="button__icon" />,
          id: "take-photo",
          label: t("chat.input.takePhoto"),
          onClick: phoneBar.onTakePhoto,
          priority: 85,
        }
      : undefined,
  };
}

export function selectDialogControls(
  catalog: Partial<Record<string, DialogControlItem>>,
  order: readonly string[],
): DialogControlItem[] {
  return order.flatMap((id) => {
    const item = catalog[id];
    return item ? [item] : [];
  });
}

export function buildDesktopDialogControls(input: DialogControlsBuilderInput): DialogControlItem[] {
  return selectDialogControls(buildDialogControlCatalog(input), DESKTOP_CONTROL_ORDER);
}

/** Build mobile dialog toolbar items with History, Retry, Chat settings, and Appearance settings pinned first. */
export function buildMobileDialogControls(input: DialogControlsBuilderInput): DialogControlItem[] {
  return selectDialogControls(buildDialogControlCatalog(input), MOBILE_CONTROL_ORDER);
}

export function DialogStageToolbarButton({ item }: { item: DialogControlItem }) {
  return (
    <ToolbarButton
      aria-controls={item.ariaControls}
      aria-expanded={item.ariaExpanded}
      aria-haspopup={item.ariaHasPopup}
      aria-label={item.ariaLabel}
      aria-pressed={item.ariaPressed}
      className={item.className ?? "dialog-stage-controls__button"}
      data-active={item.active !== undefined ? (item.active ? "true" : "false") : undefined}
      data-control-id={item.id}
      data-priority={item.priority}
      disabled={item.disabled}
      icon={item.icon}
      onClick={item.onClick}
      tooltip={item.ariaLabel}
    >
      {item.label}
    </ToolbarButton>
  );
}
