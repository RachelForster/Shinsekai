import { useEffect, type ReactNode } from "react";
import {
  History,
  Lock,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  Play,
  RotateCcw,
  ScanLine,
  Settings,
  Shirt,
  SlidersHorizontal,
  Unlock,
  Video,
  VideoOff,
  X,
} from "lucide-react";
import { useInRouterContext, useNavigate, type NavigateFunction } from "react-router-dom";

import { useI18n, type TranslateFn } from "../../../shared/i18n";
import type { ChatCommand, PluginActionRunContext, PluginSlotContribution } from "../../../shared/platform/types";
import { hasUseQueryExport, useOptionalQueryClient } from "../../../shared/plugin/optionalQueryClient";
import { renderPluginIcon } from "../../../shared/plugin/pluginIcons";
import {
  usePluginContributionRunner,
  usePluginSlotItems,
  type PluginPageTarget,
} from "../../../shared/plugin/usePluginSlotContributions";
import { ToolbarButton } from "../../../shared/ui";

export const MOBILE_MAX_VISIBLE_CONTROLS = 5;
export const MOBILE_INLINE_CONTROLS_WITH_MENU = 4;
export const EMPTY_MOBILE_PLUGIN_ITEMS: readonly PluginSlotContribution[] = [];

export interface MobileDialogControlItem {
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

export interface MobileDialogControlPartition<T> {
  inlineBuiltins: T[];
  overflowBuiltins: T[];
  showMenu: boolean;
}

/**
 * Partition mobile dialog controls so the visible toolbar buttons stay at or below `slots` (5 unless
 * the toolbar is narrower than that); with a single slot only the menu button is left.
 */
export function partitionMobileDialogControls<T>(
  builtins: readonly T[],
  pluginCount: number,
  slots: number = MOBILE_MAX_VISIBLE_CONTROLS,
): MobileDialogControlPartition<T> {
  const visible = Math.max(1, Math.min(MOBILE_MAX_VISIBLE_CONTROLS, Math.floor(slots)));
  if (builtins.length + pluginCount <= visible) {
    return {
      inlineBuiltins: [...builtins],
      overflowBuiltins: [],
      showMenu: false,
    };
  }
  return {
    inlineBuiltins: builtins.slice(0, Math.min(MOBILE_INLINE_CONTROLS_WITH_MENU, visible - 1)),
    overflowBuiltins: builtins.slice(Math.min(MOBILE_INLINE_CONTROLS_WITH_MENU, visible - 1)),
    showMenu: true,
  };
}

const MOBILE_CONTROL_ORDER = [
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
}: DialogControlsBuilderInput): Partial<Record<string, MobileDialogControlItem>> {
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
    },
    close: hideCloseButton
      ? undefined
      : {
          ariaLabel: closeLabel,
          icon: <X aria-hidden className="button__icon" />,
          id: "close",
          label: t("chat.actionBar.close"),
          onClick: onCloseSurface,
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
    },
    history: {
      ariaLabel: t("chat.toolbar.openHistory"),
      icon: <History aria-hidden className="button__icon" />,
      id: "history",
      label: t("chat.actionBar.history"),
      onClick: onOpenHistory,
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
        }
      : undefined,
    reroll: {
      ariaLabel: t("chat.toolbar.reroll"),
      icon: <RotateCcw aria-hidden className="button__icon" />,
      id: "reroll",
      label: t("chat.actionBar.reroll"),
      onClick: () => onCommand({ type: "reroll" }),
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
        }
      : undefined,
  };
}

export function selectDialogControls(
  catalog: Partial<Record<string, MobileDialogControlItem>>,
  order: readonly string[],
): MobileDialogControlItem[] {
  return order.flatMap((id) => {
    const item = catalog[id];
    return item ? [item] : [];
  });
}

/** Build mobile dialog toolbar items with History, Retry, Chat settings, and Appearance settings pinned first. */
export function buildMobileDialogControls(input: DialogControlsBuilderInput): MobileDialogControlItem[] {
  return selectDialogControls(buildDialogControlCatalog(input), MOBILE_CONTROL_ORDER);
}

export function DialogStageToolbarButton({ item }: { item: MobileDialogControlItem }) {
  return (
    <ToolbarButton
      aria-controls={item.ariaControls}
      aria-expanded={item.ariaExpanded}
      aria-haspopup={item.ariaHasPopup}
      aria-label={item.ariaLabel}
      aria-pressed={item.ariaPressed}
      className={item.className ?? "dialog-stage-controls__button"}
      data-active={item.active !== undefined ? (item.active ? "true" : "false") : undefined}
      disabled={item.disabled}
      icon={item.icon}
      onClick={item.onClick}
      tooltip={item.ariaLabel}
    >
      {item.label}
    </ToolbarButton>
  );
}

function DialogStageMobilePluginSyncLoaded({
  onChange,
}: {
  onChange: (items: readonly PluginSlotContribution[]) => void;
}) {
  const items = usePluginSlotItems("chat-dialog-actions");
  useEffect(() => {
    onChange(items);
  }, [items, onChange]);
  return null;
}

/** Query `chat-dialog-actions` plugin items only when mobile mode is active and React Query is available. */
export function DialogStageMobilePluginSync({
  active,
  onChange,
}: {
  active: boolean;
  onChange: (items: readonly PluginSlotContribution[]) => void;
}) {
  const queryClient = useOptionalQueryClient();
  const enabled = active && Boolean(queryClient) && hasUseQueryExport();

  useEffect(() => {
    if (!enabled) {
      onChange(EMPTY_MOBILE_PLUGIN_ITEMS);
    }
  }, [enabled, onChange]);

  if (!enabled) {
    return null;
  }

  return <DialogStageMobilePluginSyncLoaded onChange={onChange} />;
}

function MobilePluginOverflowItemInner({
  context,
  contribution,
  navigate,
  onClose,
  onOpenPluginPage,
}: {
  context: PluginActionRunContext;
  contribution: PluginSlotContribution;
  navigate?: NavigateFunction;
  onClose: () => void;
  onOpenPluginPage: (target: PluginPageTarget) => void;
}) {
  const { canRun, run, running } = usePluginContributionRunner({
    context,
    contribution,
    navigate,
    onOpenPluginPage,
  });

  return (
    <button
      className="dialog-stage-controls__overflow-item"
      data-plugin-contribution={contribution.id}
      data-plugin-id={contribution.pluginId}
      disabled={!canRun || running}
      onClick={() => {
        onClose();
        void run();
      }}
      role="menuitem"
      title={contribution.description || contribution.title}
      type="button"
    >
      {renderPluginIcon(contribution.icon)}
      <span className="dialog-stage-controls__overflow-item-label">
        {contribution.actionLabel || contribution.title}
      </span>
    </button>
  );
}

function RouterMobilePluginOverflowItem(props: Omit<Parameters<typeof MobilePluginOverflowItemInner>[0], "navigate">) {
  const navigate = useNavigate();
  return <MobilePluginOverflowItemInner {...props} navigate={navigate} />;
}

function MobilePluginOverflowItem(props: Omit<Parameters<typeof MobilePluginOverflowItemInner>[0], "navigate">) {
  const inRouter = useInRouterContext();
  return inRouter ? <RouterMobilePluginOverflowItem {...props} /> : <MobilePluginOverflowItemInner {...props} />;
}

export function DialogStageMobileOverflowMenu({
  onClose,
  open,
  overflowBuiltins,
  pluginContext,
  pluginItems,
  onOpenPluginPage,
}: {
  onClose: () => void;
  onOpenPluginPage: (target: PluginPageTarget) => void;
  open: boolean;
  overflowBuiltins: readonly MobileDialogControlItem[];
  pluginContext: PluginActionRunContext;
  pluginItems: readonly PluginSlotContribution[];
}) {
  const { t } = useI18n();

  if (!open) {
    return null;
  }

  return (
    <div
      aria-label={t("chat.toolbar.moreControls")}
      className="dialog-stage-controls__overflow-menu"
      id="dialog-stage-controls-overflow-menu"
      role="menu"
    >
      {overflowBuiltins.map((item) => (
        <button
          className="dialog-stage-controls__overflow-item"
          data-active={item.active ? "true" : "false"}
          data-control-id={item.id}
          disabled={item.disabled}
          key={item.id}
          onClick={() => {
            onClose();
            item.onClick();
          }}
          role="menuitem"
          type="button"
        >
          {item.icon}
          <span className="dialog-stage-controls__overflow-item-label">{item.ariaLabel}</span>
          {item.active ? <span aria-hidden className="dialog-stage-controls__overflow-state-dot" /> : null}
        </button>
      ))}
      {overflowBuiltins.length > 0 && pluginItems.length > 0 ? (
        <div aria-hidden className="dialog-stage-controls__overflow-divider" />
      ) : null}
      {pluginItems.map((item) => (
        <MobilePluginOverflowItem
          context={pluginContext}
          contribution={item}
          key={`${item.pluginId}:${item.id}`}
          onClose={onClose}
          onOpenPluginPage={onOpenPluginPage}
        />
      ))}
    </div>
  );
}
