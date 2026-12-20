import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { Menu } from "lucide-react";

import { PermissionLevel } from "../../../entities/agent/ui/PermissionLevel";
import { useI18n } from "../../../shared/i18n";
import { PluginSlot, type PluginPageTarget } from "../../../shared/plugin/PluginSlot";
import type {
  CharacterOutfitCatalogEntry,
  CharacterOutfitState,
  ChatCommand,
  ChatTurnOptions,
  ChatTurnState,
  MemoryMode,
  PluginActionRunContext,
  PluginSlotContribution,
} from "../../../shared/platform/types";
import { ThemeFrame, ToolbarButton } from "../../../shared/ui";
import { useMobileInlineSlots } from "../hooks/useMobileInlineSlots";
import { useDialogControlsDensity } from "../hooks/useDialogControlsDensity";
import { useDismissableLayer } from "../hooks/useDismissableLayer";
import { useStagePopoverPlacement } from "../hooks/useStagePopoverPlacement";
import { partitionPhoneBarControls, usePhoneBarSlot, type DialogStagePhoneBar } from "./DialogStagePhoneBar";
import { MobileStagePage } from "./MobileStagePage";
import { ChatOutfitPopover } from "./ChatOutfitPopover";
import { ChatTurnSettingsPopover } from "./ChatTurnSettingsPopover";
import {
  buildDialogControlCatalog,
  buildMobileDialogControls,
  DialogStageMobileOverflowMenu,
  DialogStageMobilePluginSync,
  DialogStageToolbarButton,
  EMPTY_MOBILE_PLUGIN_ITEMS,
  partitionMobileDialogControls,
  selectDialogControls,
} from "./DialogStageMobileControls";

const DESKTOP_CONTROL_ORDER = [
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

/** The controls that stay on the toolbar, as bare icons, when there is no room for the whole row. */
const DESKTOP_PRIORITY_CONTROLS: readonly string[] = ["lock", "history", "auto", "outfit"];

export function DialogStageControls({
  asrEnabled,
  auto,
  autoOutfitSwitch = true,
  behaviorId,
  bgmVolume,
  effectVolume,
  closeLabel,
  collapse = false,
  configOpen,
  hideCloseButton,
  hidden,
  longPressTalk,
  locked,
  memoryMode,
  mobile: mobileProp = false,
  phoneBar,
  onAutoChange,
  onBgmVolumeChange,
  onEffectVolumeChange,
  onCancelBatch,
  onCloseSurface,
  onCommand,
  onConfigOpenChange,
  onFlushBatch,
  onLongPressTalkChange,
  onLockedChange,
  onOpenHistory,
  onEditConversation,
  onOpenPluginPage,
  onOpenScreenSettings,
  onToggleScreenShare,
  onToggleVideoCall,
  onTurnOptionsChange,
  outfitCatalog,
  outfits,
  pluginContext,
  screenShareStarting = false,
  screenSharing = false,
  sessionId,
  showAsrControl,
  turnOptions,
  turnState,
  videoCallActive = false,
  videoCallStarting = false,
}: {
  asrEnabled: boolean;
  auto: boolean;
  autoOutfitSwitch?: boolean;
  behaviorId?: string;
  bgmVolume: number;
  effectVolume: number;
  closeLabel: string;
  /** Fold the whole toolbar into one menu button (the choices are up); it also folds itself when it cannot fit. */
  collapse?: boolean;
  configOpen: boolean;
  hidden: boolean;
  hideCloseButton: boolean;
  longPressTalk: boolean;
  locked: boolean;
  memoryMode?: MemoryMode;
  mobile?: boolean;
  /** Phone layout: the controls become the row of icons under the input field, when there is one. */
  phoneBar?: DialogStagePhoneBar;
  onAutoChange: (auto: boolean) => void;
  onBgmVolumeChange: (value: number) => void;
  onEffectVolumeChange: (value: number) => void;
  onCancelBatch: () => void;
  onCloseSurface: () => void;
  onCommand: (command: ChatCommand) => void;
  onConfigOpenChange: (open: boolean) => void;
  onFlushBatch: () => void;
  onLongPressTalkChange: (value: boolean) => void;
  onLockedChange: (locked: boolean) => void;
  onOpenHistory: () => void;
  onEditConversation?: () => void;
  onOpenPluginPage: (target: PluginPageTarget) => void;
  onOpenScreenSettings?: () => void;
  onToggleScreenShare?: () => void;
  onToggleVideoCall?: () => void;
  onTurnOptionsChange: (options: ChatTurnOptions) => void;
  outfitCatalog?: Record<string, CharacterOutfitCatalogEntry>;
  outfits?: Record<string, CharacterOutfitState>;
  pluginContext?: PluginActionRunContext;
  screenShareStarting?: boolean;
  screenSharing?: boolean;
  sessionId?: string;
  showAsrControl: boolean;
  turnOptions: ChatTurnOptions;
  turnState: ChatTurnState;
  videoCallActive?: boolean;
  videoCallStarting?: boolean;
}) {
  const { t } = useI18n();
  const [chatSettingsOpen, setChatSettingsOpen] = useState(false);
  const [outfitOpen, setOutfitOpen] = useState(false);
  const [overflowMenuOpen, setOverflowMenuOpen] = useState(false);
  const [levelOpen, setLevelOpen] = useState(false);
  const [mobilePluginItems, setMobilePluginItems] =
    useState<readonly PluginSlotContribution[]>(EMPTY_MOBILE_PLUGIN_ITEMS);
  const mobile = mobileProp || Boolean(phoneBar);
  const markerRef = useRef<HTMLSpanElement | null>(null);
  const barSlot = usePhoneBarSlot(markerRef, Boolean(phoneBar) && !hidden);
  const bar = Boolean(phoneBar && barSlot);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const [overflowCollapsed, setOverflowCollapsed] = useState(false);
  const collapsed = !mobile && (collapse || overflowCollapsed);
  const { compactPluginCollapse, initialDensity, overflowing } = useDialogControlsDensity({
    collapsed,
    hidden,
    railRef,
    rootRef,
    surfaceRef,
  });
  useEffect(() => {
    setOverflowCollapsed(overflowing);
  }, [overflowing]);
  const mobileSlots = useMobileInlineSlots({ enabled: mobile && !bar && !hidden, railRef, rootRef, surfaceRef });
  const closeChatSettings = useCallback(() => setChatSettingsOpen(false), []);
  const closeOutfitPopover = useCallback(() => setOutfitOpen(false), []);
  const closeOverflowMenu = useCallback(() => setOverflowMenuOpen(false), []);
  const closePopovers = useCallback(() => {
    setLevelOpen(false);
    setChatSettingsOpen(false);
    setOutfitOpen(false);
    setOverflowMenuOpen(false);
  }, []);
  const handleMobilePluginItemsChange = useCallback((next: readonly PluginSlotContribution[]) => {
    setMobilePluginItems((current) => (current.length === 0 && next.length === 0 ? current : next));
  }, []);
  useStagePopoverPlacement(
    surfaceRef,
    chatSettingsOpen ? "chat-settings" : outfitOpen ? "outfit" : overflowMenuOpen ? "overflow" : null,
  );
  useDismissableLayer({
    active: chatSettingsOpen || levelOpen || outfitOpen || overflowMenuOpen,
    onDismiss: closePopovers,
    rootRef,
  });

  const hasSwitchableOutfits = Boolean(
    outfitCatalog && Object.values(outfitCatalog).some((entry) => entry.groups.length > 1),
  );
  const builderInput = {
    asrEnabled,
    auto,
    chatSettingsOpen,
    closeLabel,
    configOpen,
    hasSwitchableOutfits,
    hideCloseButton,
    locked,
    onAutoChange,
    onCloseSurface,
    onCommand,
    onLockedChange,
    onOpenHistory,
    onOpenScreenSettings: onOpenScreenSettings
      ? () => {
          closePopovers();
          onConfigOpenChange(false);
          onOpenScreenSettings();
        }
      : undefined,
    onToggleChatSettings: () => {
      setOutfitOpen(false);
      setOverflowMenuOpen(false);
      onConfigOpenChange(false);
      setChatSettingsOpen((current) => !current);
    },
    onToggleConfig: () => {
      closePopovers();
      onConfigOpenChange(!configOpen);
    },
    onToggleOutfit: () => {
      setChatSettingsOpen(false);
      setOverflowMenuOpen(false);
      onConfigOpenChange(false);
      setOutfitOpen((current) => !current);
    },
    onToggleScreenShare,
    onToggleVideoCall,
    outfitOpen,
    screenShareStarting,
    screenSharing,
    showAsrControl: bar ? Boolean(phoneBar?.voice) : showAsrControl,
    t,
    videoCallActive,
    videoCallStarting,
  };

  const desktopBuiltins = mobile
    ? []
    : selectDialogControls(buildDialogControlCatalog(builderInput), DESKTOP_CONTROL_ORDER);
  const mobileBuiltins = mobile ? buildMobileDialogControls(builderInput) : [];
  // On a phone the whole toolbar folds into the menu button next to the choices, as on the desktop.
  const tabPartition = partitionMobileDialogControls(
    mobileBuiltins,
    mobile ? mobilePluginItems.length : 0,
    collapse ? 1 : mobileSlots,
  );
  const mobilePartition =
    bar && phoneBar
      ? partitionPhoneBarControls(buildDialogControlCatalog(builderInput), phoneBar, {
          levelOpen,
          onToggleLevel: () => {
            closePopovers();
            onConfigOpenChange(false);
            setLevelOpen(!levelOpen);
          },
          t,
        })
      : tabPartition;
  // Desktop: next to the choices everything folds into the menu button; when the row merely does not
  // fit, the priority controls stay as bare icons and only the rest goes into the menu.
  const foldedAll = !mobile && collapse;
  const foldedRest = !mobile && !collapse && overflowCollapsed;
  const desktopInline = foldedRest ? desktopBuiltins.filter((item) => DESKTOP_PRIORITY_CONTROLS.includes(item.id)) : [];
  const desktopOverflow = foldedRest
    ? desktopBuiltins.filter((item) => !DESKTOP_PRIORITY_CONTROLS.includes(item.id))
    : desktopBuiltins;
  const menuVisible = mobile ? mobilePartition.showMenu : collapsed;
  const overflowBuiltins = mobile ? mobilePartition.overflowBuiltins : desktopOverflow;
  const hasActiveOverflow = menuVisible && overflowBuiltins.some((item) => Boolean(item.active));
  const menuButton = (
    <ToolbarButton
      aria-controls="dialog-stage-controls-overflow-menu"
      aria-expanded={overflowMenuOpen}
      aria-haspopup="menu"
      aria-label={t("chat.toolbar.moreControls")}
      className="dialog-stage-controls__button dialog-stage-controls__button--menu"
      data-active={overflowMenuOpen ? "true" : "false"}
      data-has-active-overflow={hasActiveOverflow ? "true" : "false"}
      icon={<Menu aria-hidden className="button__icon" />}
      onClick={() => {
        setChatSettingsOpen(false);
        setOutfitOpen(false);
        onConfigOpenChange(false);
        setOverflowMenuOpen((current) => !current);
      }}
      tooltip={t("chat.toolbar.moreControls")}
    >
      {t("chat.actionBar.menu")}
    </ToolbarButton>
  );

  useEffect(() => {
    if (hidden) {
      closePopovers();
    }
  }, [closePopovers, hidden]);

  useEffect(() => {
    if (!menuVisible) {
      setOverflowMenuOpen(false);
    }
  }, [menuVisible]);

  const stopDialogActionPropagation = (event: MouseEvent<HTMLDivElement>) => {
    event.stopPropagation();
  };
  const stopDialogPointerPropagation = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
  };

  if (hidden) {
    return null;
  }

  const resolvedPluginContext: PluginActionRunContext = {
    ...pluginContext,
    entityId: pluginContext?.entityId ?? (sessionId || undefined),
    entityType: pluginContext?.entityType ?? "chat-session",
    extra: {
      behaviorId: behaviorId ?? "",
      sessionId: sessionId ?? "",
      ...pluginContext?.extra,
    },
    page: pluginContext?.page ?? "chat-stage",
  };

  const root = (
    <div
      className="dialog-stage-controls"
      data-phone-bar={bar ? "true" : undefined}
      data-chat-stage-hitbox="true"
      data-collapsed={collapsed ? "true" : "false"}
      data-density={initialDensity}
      data-folded={foldedAll ? "all" : foldedRest ? "rest" : "none"}
      data-locked={locked ? "true" : "false"}
      data-mobile-controls={mobile ? "true" : "false"}
      onClick={stopDialogActionPropagation}
      onPointerDown={stopDialogPointerPropagation}
      ref={rootRef}
    >
      <div className="dialog-stage-controls__surface" ref={surfaceRef}>
        <ThemeFrame prefix="chat-toolbar" />
        <DialogStageMobilePluginSync active={mobile || collapsed} onChange={handleMobilePluginItemsChange} />
        <div
          aria-label={t("chat.actionBar.title")}
          className="dialog-stage-controls__rail"
          ref={railRef}
          role="toolbar"
        >
          {mobile ? (
            <>
              {mobilePartition.inlineBuiltins.map((item) => (
                <DialogStageToolbarButton item={item} key={item.id} />
              ))}
              {mobilePartition.showMenu ? menuButton : null}
            </>
          ) : collapsed ? (
            <>
              {desktopInline.map((item) => (
                <DialogStageToolbarButton item={item} key={item.id} />
              ))}
              {menuButton}
            </>
          ) : (
            <>
              {desktopBuiltins.map((item) => (
                <DialogStageToolbarButton item={item} key={item.id} />
              ))}
              <PluginSlot
                context={resolvedPluginContext}
                maxInline={compactPluginCollapse ? 0 : 2}
                menuPlacement="top"
                onOpenPluginPage={onOpenPluginPage}
                slot="chat-dialog-actions"
              />
            </>
          )}
        </div>
        <MobileStagePage
          anchorRef={rootRef}
          onClose={closePopovers}
          open={mobile && (chatSettingsOpen || levelOpen || outfitOpen || overflowMenuOpen)}
          title={
            chatSettingsOpen
              ? t("chat.input.settings")
              : outfitOpen
                ? t("chat.outfit.title")
                : t(levelOpen ? "agent.level.title" : "chat.toolbar.moreControls")
          }
        >
          {bar && levelOpen ? <PermissionLevel /> : null}
          {menuVisible ? (
            <DialogStageMobileOverflowMenu
              onClose={closeOverflowMenu}
              onOpenPluginPage={onOpenPluginPage}
              open={overflowMenuOpen}
              overflowBuiltins={overflowBuiltins}
              pluginContext={resolvedPluginContext}
              pluginItems={mobilePluginItems}
            />
          ) : null}
          {hasSwitchableOutfits && outfitCatalog ? (
            <ChatOutfitPopover
              autoOutfitSwitch={autoOutfitSwitch}
              onClose={closeOutfitPopover}
              onCommand={onCommand}
              open={outfitOpen}
              outfitCatalog={outfitCatalog}
              outfits={outfits ?? {}}
            />
          ) : null}
          <ChatTurnSettingsPopover
            behaviorId={behaviorId}
            onEditConversation={
              onEditConversation
                ? () => {
                    closeChatSettings();
                    onEditConversation();
                  }
                : undefined
            }
            bgmVolume={bgmVolume}
            effectVolume={effectVolume}
            longPressTalk={longPressTalk}
            memoryMode={memoryMode}
            onBgmVolumeChange={onBgmVolumeChange}
            onEffectVolumeChange={onEffectVolumeChange}
            onCancelBatch={onCancelBatch}
            onClose={closeChatSettings}
            onFlushBatch={onFlushBatch}
            onLongPressTalkChange={onLongPressTalkChange}
            onMemoryModeChange={
              memoryMode
                ? (nextMode) => onCommand({ type: "set-memory-mode", payload: { memoryMode: nextMode } })
                : undefined
            }
            onTurnOptionsChange={onTurnOptionsChange}
            open={chatSettingsOpen}
            pluginContext={resolvedPluginContext}
            sessionId={sessionId}
            turnOptions={turnOptions}
            turnState={turnState}
          />
        </MobileStagePage>
      </div>
    </div>
  );

  return (
    <>
      <span className="dialog-stage-controls__marker" hidden ref={markerRef} />
      {barSlot && bar ? createPortal(root, barSlot) : root}
    </>
  );
}
