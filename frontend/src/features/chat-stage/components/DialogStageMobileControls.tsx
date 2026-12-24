import { useEffect } from "react";
import { useInRouterContext, useNavigate, type NavigateFunction } from "react-router-dom";

import { useI18n } from "../../../shared/i18n";
import type { PluginActionRunContext, PluginSlotContribution } from "../../../shared/platform/types";
import { hasUseQueryExport, useOptionalQueryClient } from "../../../shared/plugin/optionalQueryClient";
import { renderPluginIcon } from "../../../shared/plugin/pluginIcons";
import {
  usePluginContributionRunner,
  usePluginSlotItems,
  type PluginPageTarget,
} from "../../../shared/plugin/usePluginSlotContributions";
import type { DialogControlItem } from "./DialogControlCatalog";

export {
  buildDesktopDialogControls,
  buildDialogControlCatalog,
  buildMobileDialogControls,
  buildPhoneBarControlCatalog,
  DESKTOP_CONTROL_ORDER,
  DESKTOP_CONTROL_PRIORITY,
  DialogStageToolbarButton,
  MOBILE_CONTROL_ORDER,
  PHONE_BAR_INLINE,
  PHONE_BAR_OVERFLOW,
  selectDialogControls,
  type DialogControlItem,
  type DialogControlsBuilderInput,
  type DialogStagePhoneBar,
  type MobileDialogControlItem,
} from "./DialogControlCatalog";

export const MOBILE_MAX_VISIBLE_CONTROLS = 5;
export const MOBILE_INLINE_CONTROLS_WITH_MENU = 4;
export const EMPTY_MOBILE_PLUGIN_ITEMS: readonly PluginSlotContribution[] = [];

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

/** Query `chat-dialog-actions` plugin items when active and React Query is available. */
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
  overflowBuiltins: readonly DialogControlItem[];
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
