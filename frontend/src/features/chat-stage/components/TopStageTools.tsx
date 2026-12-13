import type { ReactNode } from "react";
import { Activity, BookOpen, CircleUserRound, Laptop, LayoutGrid, Maximize2, Minus, X } from "lucide-react";

import { isAndroidNativeBridgeAvailable } from "../../../shared/desktop/androidNativeBridge";
import { minimizeDesktopWindow, toggleMaximizeDesktopWindow } from "../../../shared/desktop/desktopApi";
import { useI18n } from "../../../shared/i18n";
import { PluginSlot, type PluginPageTarget } from "../../../shared/plugin/PluginSlot";
import type { ChatTransportMode, ChatTransportState, PluginActionRunContext } from "../../../shared/platform/types";
import { IconButton, ThemeFrame } from "../../../shared/ui";
import { runtimeStatusText, transportStatusText } from "../chatStageUtils";
import { useAutoHideRegion } from "../hooks/useAutoHideRegion";
import { ChatThemePicker } from "../theme/ChatThemePicker";

export function TopStageTools({
  autoHide = false,
  hidden,
  layerManager,
  layerManagerOpen = false,
  miniAvatarDisabled = false,
  needsApiKeyBadge = false,
  novelProgressLabel,
  onCloseDesktopWindow,
  onEnterMiniAvatar,
  onOpenNovelChapters,
  onOpenPluginPage,
  onOpenRuntimeMode,
  onOpenWorkspace,
  onThemePickerOpenChange,
  onTokenUsageOpenChange,
  pluginContext,
  standaloneDesktopWindow,
  status,
  themePickerOpen,
  tokenUsageAvailable,
  tokenUsageOpen,
  transportMode,
  transportState,
}: {
  autoHide?: boolean;
  hidden: boolean;
  layerManager?: ReactNode;
  layerManagerOpen?: boolean;
  miniAvatarDisabled?: boolean;
  needsApiKeyBadge?: boolean;
  novelProgressLabel?: string;
  onCloseDesktopWindow: () => Promise<void>;
  onEnterMiniAvatar?: () => void;
  onOpenNovelChapters?: () => void;
  onOpenPluginPage: (target: PluginPageTarget) => void;
  onOpenRuntimeMode?: () => void;
  onOpenWorkspace?: () => void;
  onThemePickerOpenChange: (open: boolean) => void;
  onTokenUsageOpenChange: (open: boolean) => void;
  pluginContext?: PluginActionRunContext;
  standaloneDesktopWindow: boolean;
  status: string;
  themePickerOpen: boolean;
  tokenUsageAvailable: boolean;
  tokenUsageOpen: boolean;
  transportMode: ChatTransportMode;
  transportState: ChatTransportState;
}) {
  const { t } = useI18n();
  const autoHideRegion = useAutoHideRegion({ enabled: autoHide, forceVisible: tokenUsageOpen || layerManagerOpen });

  if (hidden) {
    return null;
  }

  const transportText = transportStatusText(t, transportState, transportMode);
  const plainStatus = runtimeStatusText(t, status, "plain");
  const characterStatus = runtimeStatusText(t, status, "character");
  const runWindowAction = (action: () => Promise<void>) => {
    void action().catch((error) => {
      console.error("Desktop chat window action failed", error);
    });
  };

  return (
    <div
      aria-label={t("chat.toolbar.tools")}
      className="top-stage-tools"
      data-auto-hide={autoHide ? "true" : "false"}
      data-chat-stage-hitbox="true"
      data-floating-avatar={isAndroidNativeBridgeAvailable() ? "true" : "false"}
      data-standalone-desktop={standaloneDesktopWindow ? "true" : "false"}
      data-force-visible={tokenUsageOpen ? "true" : "false"}
      data-transport-mode={transportMode}
      data-transport-state={transportState}
      data-visible={autoHideRegion.visible ? "true" : "false"}
      onBlurCapture={autoHideRegion.handleBlur}
      onFocusCapture={autoHideRegion.handleFocus}
      onPointerEnter={autoHideRegion.show}
      onPointerLeave={autoHideRegion.scheduleHide}
      role="toolbar"
      style={autoHideRegion.visible ? undefined : { pointerEvents: "none" }}
      tabIndex={0}
    >
      <ThemeFrame prefix="chat-toolbar" />
      <div className="top-stage-tools__status">
        <span className="top-stage-tools__transport">{transportText}</span>
        <span className="top-stage-tools__state" data-runtime-status={status}>
          {/* Both wordings are here; the theme's `status.wording` picks one (top-tools-glass.css). */}
          <span data-wording="plain">{plainStatus}</span>
          <span data-wording="character">
            {status === "speaking" ? (
              <span aria-label={characterStatus} className="top-stage-tools__voice" role="img">
                <i />
                <i />
                <i />
                <i />
                <i />
              </span>
            ) : (
              characterStatus
            )}
          </span>
          {novelProgressLabel ? ` · ${novelProgressLabel}` : null}
        </span>
      </div>
      <div className="top-stage-tools__controls">
        <PluginSlot
          context={pluginContext}
          maxInline={3}
          menuPlacement="bottom"
          onOpenPluginPage={onOpenPluginPage}
          slot="chat-top-toolbar"
        />
        {layerManager}
        {onOpenNovelChapters ? (
          <IconButton
            className="top-stage-tools__button"
            label={novelProgressLabel || t("novel.drawer.title")}
            onClick={onOpenNovelChapters}
          >
            <BookOpen aria-hidden className="icon-button__icon" />
          </IconButton>
        ) : null}
        {onOpenRuntimeMode ? (
          <IconButton
            className="top-stage-tools__button"
            data-active={needsApiKeyBadge ? "true" : "false"}
            label={t("chat.toolbar.runtimeMode")}
            onClick={onOpenRuntimeMode}
          >
            <Laptop aria-hidden className="icon-button__icon" />
          </IconButton>
        ) : null}
        {onOpenWorkspace ? (
          <IconButton
            className="top-stage-tools__button"
            label={t("chat.toolbar.backToWorkspace")}
            onClick={onOpenWorkspace}
          >
            <LayoutGrid aria-hidden className="icon-button__icon" />
          </IconButton>
        ) : null}
        <ChatThemePicker
          className="top-stage-tools__button"
          onOpenChange={onThemePickerOpenChange}
          open={themePickerOpen}
        />
        <IconButton
          aria-pressed={tokenUsageOpen}
          className="top-stage-tools__button"
          data-active={tokenUsageOpen ? "true" : "false"}
          disabled={!tokenUsageAvailable}
          label={t("chat.toolbar.tokens")}
          onClick={() => onTokenUsageOpenChange(!tokenUsageOpen)}
        >
          <Activity aria-hidden className="icon-button__icon" />
        </IconButton>
        {onEnterMiniAvatar ? (
          <IconButton
            className="top-stage-tools__button top-stage-tools__button--mini-avatar"
            disabled={miniAvatarDisabled}
            label={t("chat.mini.enter")}
            onClick={onEnterMiniAvatar}
          >
            <CircleUserRound aria-hidden className="icon-button__icon" />
          </IconButton>
        ) : null}
        {standaloneDesktopWindow ? (
          <>
            <IconButton
              className="top-stage-tools__button"
              label={t("desktop.titlebar.minimize")}
              onClick={() => runWindowAction(minimizeDesktopWindow)}
            >
              <Minus aria-hidden className="icon-button__icon" />
            </IconButton>
            <IconButton
              className="top-stage-tools__button"
              label={t("desktop.titlebar.maximize")}
              onClick={() => runWindowAction(toggleMaximizeDesktopWindow)}
            >
              <Maximize2 aria-hidden className="icon-button__icon" />
            </IconButton>
            <IconButton
              className="top-stage-tools__button"
              label={t("desktop.titlebar.close")}
              onClick={() => runWindowAction(onCloseDesktopWindow)}
            >
              <X aria-hidden className="icon-button__icon" />
            </IconButton>
          </>
        ) : null}
      </div>
    </div>
  );
}
