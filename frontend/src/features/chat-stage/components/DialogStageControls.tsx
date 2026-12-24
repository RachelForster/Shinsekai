import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { Menu } from "lucide-react";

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
import { MobileStagePage } from "./MobileStagePage";
import { ChatOutfitPopover } from "./ChatOutfitPopover";
import { ChatTurnSettingsPopover } from "./ChatTurnSettingsPopover";
import {
  buildDesktopDialogControls,
  buildMobileDialogControls,
  buildPhoneBarControlCatalog,
  DialogStageToolbarButton,
  PHONE_BAR_INLINE,
  PHONE_BAR_OVERFLOW,
  selectDialogControls,
  type DialogStagePhoneBar,
} from "./DialogControlCatalog";
import {
  DialogStageMobileOverflowMenu,
  DialogStageMobilePluginSync,
  EMPTY_MOBILE_PLUGIN_ITEMS,
  partitionMobileDialogControls,
} from "./DialogStageMobileControls";

export type { DialogStagePhoneBar } from "./DialogControlCatalog";

export interface DialogStageControlsProps {
  asrEnabled: boolean;
  auto: boolean;
  autoOutfitSwitch?: boolean;
  behaviorId?: string;
  bgmVolume: number;
  effectVolume: number;
  closeLabel: string;
  /** Fold the whole toolbar into one menu button (the choices are up); it also folds by priority when narrow. */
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
}

/** The input bar's slot for the phone bar, in the same stage as the marker. */
function usePhoneBarSlot(markerRef: { current: HTMLElement | null }, enabled: boolean): HTMLElement | null {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const stage = enabled ? markerRef.current?.closest<HTMLElement>(".chat-stage") : null;
    if (!stage) {
      setSlot(null);
      return;
    }
    const sync = () => {
      const next = stage.querySelector<HTMLElement>(".input-layer__phone-bar");
      setSlot((current) => (current === next ? current : next));
    };
    sync();
    if (typeof MutationObserver === "undefined") {
      return;
    }
    const observer = new MutationObserver(sync);
    observer.observe(stage, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [enabled, markerRef]);
  return enabled ? slot : null;
}

export function DialogStageControls(props: DialogStageControlsProps) {
  const {
    autoOutfitSwitch = true,
    collapse = false,
    hidden,
    mobile: mobileProp = false,
    phoneBar,
    screenShareStarting = false,
    screenSharing = false,
    videoCallActive = false,
    videoCallStarting = false,
  } = props;
  const { t } = useI18n();
  const [chatSettingsOpen, setChatSettingsOpen] = useState(false);
  const [outfitOpen, setOutfitOpen] = useState(false);
  const [overflowMenuOpen, setOverflowMenuOpen] = useState(false);
  const [pluginItems, setPluginItems] = useState<readonly PluginSlotContribution[]>(EMPTY_MOBILE_PLUGIN_ITEMS);
  const mobile = mobileProp || Boolean(phoneBar);
  const markerRef = useRef<HTMLSpanElement | null>(null);
  const barSlot = usePhoneBarSlot(markerRef, Boolean(phoneBar) && !hidden);
  const bar = Boolean(phoneBar && barSlot);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);

  const closeChatSettings = useCallback(() => setChatSettingsOpen(false), []);
  const closeOutfitPopover = useCallback(() => setOutfitOpen(false), []);
  const closeOverflowMenu = useCallback(() => setOverflowMenuOpen(false), []);
  const closePopovers = useCallback(() => {
    setChatSettingsOpen(false);
    setOutfitOpen(false);
    setOverflowMenuOpen(false);
  }, []);
  const handlePluginItemsChange = useCallback((next: readonly PluginSlotContribution[]) => {
    setPluginItems((current) => (current.length === 0 && next.length === 0 ? current : next));
  }, []);
  useStagePopoverPlacement(
    surfaceRef,
    chatSettingsOpen ? "chat-settings" : outfitOpen ? "outfit" : overflowMenuOpen ? "overflow" : null,
  );
  useDismissableLayer({
    active: chatSettingsOpen || outfitOpen || overflowMenuOpen,
    onDismiss: closePopovers,
    rootRef,
  });

  const hasSwitchableOutfits = Boolean(
    props.outfitCatalog && Object.values(props.outfitCatalog).some((entry) => entry.groups.length > 1),
  );
  const builderInput = {
    asrEnabled: props.asrEnabled,
    auto: props.auto,
    chatSettingsOpen,
    closeLabel: props.closeLabel,
    configOpen: props.configOpen,
    hasSwitchableOutfits,
    hideCloseButton: props.hideCloseButton,
    locked: props.locked,
    onAutoChange: props.onAutoChange,
    onCloseSurface: props.onCloseSurface,
    onCommand: props.onCommand,
    onLockedChange: props.onLockedChange,
    onOpenHistory: props.onOpenHistory,
    onOpenScreenSettings: props.onOpenScreenSettings
      ? () => {
          closePopovers();
          props.onConfigOpenChange(false);
          props.onOpenScreenSettings?.();
        }
      : undefined,
    onToggleChatSettings: () => {
      setOutfitOpen(false);
      setOverflowMenuOpen(false);
      props.onConfigOpenChange(false);
      setChatSettingsOpen((current) => !current);
    },
    onToggleConfig: () => {
      closePopovers();
      props.onConfigOpenChange(!props.configOpen);
    },
    onToggleOutfit: () => {
      setChatSettingsOpen(false);
      setOverflowMenuOpen(false);
      props.onConfigOpenChange(false);
      setOutfitOpen((current) => !current);
    },
    onToggleScreenShare: props.onToggleScreenShare,
    onToggleVideoCall: props.onToggleVideoCall,
    outfitOpen,
    screenShareStarting,
    screenSharing,
    showAsrControl: bar ? Boolean(phoneBar?.voice) : props.showAsrControl,
    t,
    videoCallActive,
    videoCallStarting,
  };

  const desktopBuiltins = mobile ? [] : buildDesktopDialogControls(builderInput);
  const desktopSpecKey = desktopBuiltins.map((item) => `${item.id}:${item.priority}`).join("|");
  const desktopControlSpecs = useMemo(
    () => desktopBuiltins.map(({ id, priority }) => ({ id, priority })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [desktopSpecKey],
  );
  const menuText = t("chat.actionBar.menu");
  const controlsSignature = `${desktopBuiltins.map((item) => `${item.id}:${item.priority}:${item.label}`).join("|")}::${pluginItems.map((item) => `${item.pluginId}:${item.id}:${item.actionLabel || item.title}`).join("|")}::${menuText}`;

  const { compactPluginCollapse, density, foldPlugins, inlineIds, measuring, overflowIds, overflowing } =
    useDialogControlsDensity({
      collapsed: !mobile && collapse,
      controls: desktopControlSpecs,
      controlsSignature,
      hasPlugins: pluginItems.length > 0,
      hidden,
      mobile,
      railRef,
      rootRef,
      surfaceRef,
    });

  const mobileSlots = useMobileInlineSlots({ enabled: mobile && !bar && !hidden, railRef, rootRef, surfaceRef });
  const mobileBuiltins = mobile ? buildMobileDialogControls(builderInput) : [];
  const tabPartition = partitionMobileDialogControls(
    mobileBuiltins,
    mobile ? pluginItems.length : 0,
    collapse ? 1 : mobileSlots,
  );
  const barCatalog = bar && phoneBar ? buildPhoneBarControlCatalog(builderInput, phoneBar) : {};
  const mobilePartition = bar
    ? {
        inlineBuiltins: selectDialogControls(barCatalog, PHONE_BAR_INLINE),
        overflowBuiltins: selectDialogControls(barCatalog, PHONE_BAR_OVERFLOW),
        showMenu: true,
      }
    : tabPartition;

  // Desktop: next to choices everything folds into one menu button; otherwise lower-priority controls
  // fold progressively into "more" only when width detection sees they would squeeze neighboring UI.
  const foldedAll = !mobile && collapse;
  const foldedRest = !mobile && !collapse && overflowing;
  const collapsed = !mobile && (foldedAll || foldedRest);
  const inlineIdSet = new Set(inlineIds);
  const overflowIdSet = new Set(overflowIds);
  const desktopInline = foldedAll
    ? []
    : foldedRest
      ? desktopBuiltins.filter((item) => inlineIdSet.has(item.id))
      : desktopBuiltins;
  const desktopOverflow = foldedAll
    ? desktopBuiltins
    : foldedRest
      ? desktopBuiltins.filter((item) => overflowIdSet.has(item.id))
      : [];
  const showDesktopInlinePlugins = !mobile && !foldedAll && (!foldedRest || !foldPlugins);
  const showDesktopOverflowPlugins = !mobile && (foldedAll || (foldedRest && foldPlugins));

  const menuVisible = mobile ? mobilePartition.showMenu : collapsed;
  const overflowBuiltins = mobile ? mobilePartition.overflowBuiltins : desktopOverflow;
  const overflowPluginItems = mobile || showDesktopOverflowPlugins ? pluginItems : EMPTY_MOBILE_PLUGIN_ITEMS;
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
        props.onConfigOpenChange(false);
        setOverflowMenuOpen((current) => !current);
      }}
      tooltip={t("chat.toolbar.moreControls")}
    >
      {menuText}
    </ToolbarButton>
  );

  useEffect(() => {
    if (hidden) {
      setChatSettingsOpen(false);
      setOutfitOpen(false);
      setOverflowMenuOpen(false);
    }
  }, [hidden]);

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
    ...props.pluginContext,
    entityId: props.pluginContext?.entityId ?? (props.sessionId || undefined),
    entityType: props.pluginContext?.entityType ?? "chat-session",
    extra: {
      behaviorId: props.behaviorId ?? "",
      sessionId: props.sessionId ?? "",
      ...props.pluginContext?.extra,
    },
    page: props.pluginContext?.page ?? "chat-stage",
  };

  const root = (
    <div
      className="dialog-stage-controls"
      data-phone-bar={bar ? "true" : undefined}
      data-chat-stage-hitbox="true"
      data-collapsed={collapsed ? "true" : "false"}
      data-density={foldedAll ? "full" : density}
      data-folded={foldedAll ? "all" : foldedRest ? "rest" : "none"}
      data-locked={props.locked ? "true" : "false"}
      data-mobile-controls={mobile ? "true" : "false"}
      onClick={stopDialogActionPropagation}
      onPointerDown={stopDialogPointerPropagation}
      ref={rootRef}
    >
      <div className="dialog-stage-controls__surface" ref={surfaceRef}>
        <ThemeFrame prefix="chat-toolbar" />
        <DialogStageMobilePluginSync active={!hidden} onChange={handlePluginItemsChange} />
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
          ) : foldedAll ? (
            menuButton
          ) : (
            <>
              {desktopInline.map((item) => (
                <DialogStageToolbarButton item={item} key={item.id} />
              ))}
              {showDesktopInlinePlugins ? (
                <PluginSlot
                  context={resolvedPluginContext}
                  maxInline={compactPluginCollapse ? 0 : 2}
                  menuPlacement="top"
                  onOpenPluginPage={props.onOpenPluginPage}
                  slot="chat-dialog-actions"
                />
              ) : null}
              {measuring ? (
                <ToolbarButton
                  aria-hidden
                  className="dialog-stage-controls__button dialog-stage-controls__button--menu"
                  data-measure-menu="true"
                  icon={<Menu aria-hidden className="button__icon" />}
                  tabIndex={-1}
                >
                  {menuText}
                </ToolbarButton>
              ) : foldedRest ? (
                menuButton
              ) : null}
            </>
          )}
        </div>
        <MobileStagePage
          anchorRef={rootRef}
          onClose={closePopovers}
          open={mobile && (chatSettingsOpen || outfitOpen || overflowMenuOpen)}
          title={
            chatSettingsOpen
              ? t("chat.input.settings")
              : outfitOpen
                ? t("chat.outfit.title")
                : t("chat.toolbar.moreControls")
          }
        >
          {menuVisible ? (
            <DialogStageMobileOverflowMenu
              onClose={closeOverflowMenu}
              onOpenPluginPage={props.onOpenPluginPage}
              open={overflowMenuOpen}
              overflowBuiltins={overflowBuiltins}
              pluginContext={resolvedPluginContext}
              pluginItems={overflowPluginItems}
            />
          ) : null}
          {hasSwitchableOutfits && props.outfitCatalog ? (
            <ChatOutfitPopover
              autoOutfitSwitch={autoOutfitSwitch}
              onClose={closeOutfitPopover}
              onCommand={props.onCommand}
              open={outfitOpen}
              outfitCatalog={props.outfitCatalog}
              outfits={props.outfits ?? {}}
            />
          ) : null}
          <ChatTurnSettingsPopover
            behaviorId={props.behaviorId}
            onEditConversation={
              props.onEditConversation
                ? () => {
                    closeChatSettings();
                    props.onEditConversation?.();
                  }
                : undefined
            }
            bgmVolume={props.bgmVolume}
            effectVolume={props.effectVolume}
            longPressTalk={props.longPressTalk}
            memoryMode={props.memoryMode}
            onBgmVolumeChange={props.onBgmVolumeChange}
            onEffectVolumeChange={props.onEffectVolumeChange}
            onCancelBatch={props.onCancelBatch}
            onClose={closeChatSettings}
            onFlushBatch={props.onFlushBatch}
            onLongPressTalkChange={props.onLongPressTalkChange}
            onMemoryModeChange={
              props.memoryMode
                ? (nextMode) => props.onCommand({ type: "set-memory-mode", payload: { memoryMode: nextMode } })
                : undefined
            }
            onTurnOptionsChange={props.onTurnOptionsChange}
            open={chatSettingsOpen}
            pluginContext={resolvedPluginContext}
            sessionId={props.sessionId}
            turnOptions={props.turnOptions}
            turnState={props.turnState}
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
