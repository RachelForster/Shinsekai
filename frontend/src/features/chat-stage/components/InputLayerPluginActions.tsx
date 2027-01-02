import type { ReactNode } from "react";
import { Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useInRouterContext, useNavigate, type NavigateFunction } from "react-router-dom";

import { useI18n } from "../../../shared/i18n";
import type { PluginActionRunContext, PluginSlotContribution } from "../../../shared/platform/types";
import type { PluginPageTarget } from "../../../shared/plugin/PluginSlot";
import { hasUseQueryExport, useOptionalQueryClient } from "../../../shared/plugin/optionalQueryClient";
import { renderPluginIcon } from "../../../shared/plugin/pluginIcons";
import {
  usePluginContributionRunner,
  usePluginSlotItems,
  type PluginInsertMode,
} from "../../../shared/plugin/usePluginSlotContributions";
import { IconButton } from "../../../shared/ui";

interface InputPluginActionProps {
  context?: PluginActionRunContext;
  disabled: boolean;
  locked?: boolean;
  onInsertText: (text: string, mode: PluginInsertMode) => void;
  onOpenPluginPage?: (target: PluginPageTarget) => void;
}

function PanelActionButton({
  context,
  contribution,
  disabled,
  navigate,
  onAfterRun,
  onInsertText,
  onOpenPluginPage,
  tabIndex,
}: {
  context?: PluginActionRunContext;
  contribution: PluginSlotContribution;
  disabled: boolean;
  navigate?: NavigateFunction;
  onAfterRun: () => void;
  onInsertText: (text: string, mode: PluginInsertMode) => void;
  onOpenPluginPage?: (target: PluginPageTarget) => void;
  tabIndex?: number;
}) {
  const { canRun, run, running } = usePluginContributionRunner({
    context,
    contribution,
    navigate,
    onInsertText,
    onOpenPluginPage,
  });

  return (
    <button
      className="input-layer__panel-button"
      data-plugin-contribution={contribution.id}
      data-plugin-id={contribution.pluginId}
      disabled={disabled || !canRun || running}
      onClick={() => {
        onAfterRun();
        void run();
      }}
      tabIndex={tabIndex}
      title={contribution.description || contribution.title}
      type="button"
    >
      <span className="input-layer__panel-icon">{renderPluginIcon(contribution.icon)}</span>
      <span>{contribution.actionLabel || contribution.title}</span>
    </button>
  );
}

function DesktopSinglePluginButton({
  context,
  contribution,
  disabled,
  navigate,
  onInsertText,
  onOpenPluginPage,
}: {
  context?: PluginActionRunContext;
  contribution: PluginSlotContribution;
  disabled: boolean;
  navigate?: NavigateFunction;
  onInsertText: (text: string, mode: PluginInsertMode) => void;
  onOpenPluginPage?: (target: PluginPageTarget) => void;
}) {
  const { canRun, run, running } = usePluginContributionRunner({
    context,
    contribution,
    navigate,
    onInsertText,
    onOpenPluginPage,
  });

  return (
    <IconButton
      className="input-layer__attachment-button input-layer__plugin-button"
      data-plugin-contribution={contribution.id}
      data-plugin-id={contribution.pluginId}
      disabled={disabled || !canRun || running}
      label={contribution.actionLabel || contribution.title}
      onClick={() => void run()}
    >
      {renderPluginIcon(contribution.icon)}
    </IconButton>
  );
}

function PanelItemsInner({
  context,
  disabled,
  onAfterRun,
  onInsertText,
  onOpenPluginPage,
  panelOpen,
}: InputPluginActionProps & {
  onAfterRun: () => void;
  panelOpen: boolean;
}) {
  const inRouter = useInRouterContext();
  const navigate = inRouter ? useNavigate() : undefined;
  const items = usePluginSlotItems("chat-input-actions");

  if (!items.length) {
    return null;
  }

  return (
    <>
      <div aria-hidden className="input-layer__panel-divider" />
      {items.map((item) => (
        <PanelActionButton
          context={context}
          contribution={item}
          disabled={disabled}
          key={`${item.pluginId}:${item.id}`}
          navigate={navigate}
          onAfterRun={onAfterRun}
          onInsertText={onInsertText}
          onOpenPluginPage={onOpenPluginPage}
          tabIndex={panelOpen ? undefined : -1}
        />
      ))}
    </>
  );
}

export function InputLayerPluginPanelItems(
  props: InputPluginActionProps & {
    onAfterRun: () => void;
    panelOpen: boolean;
  },
) {
  const queryClient = useOptionalQueryClient();
  if (!queryClient || !hasUseQueryExport()) {
    return null;
  }
  return <PanelItemsInner {...props} />;
}

function DesktopActionsInner({
  context,
  disabled,
  locked = false,
  menuOpen,
  onInsertText,
  onMenuOpenChange,
  onOpenPluginPage,
}: InputPluginActionProps & {
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const inRouter = useInRouterContext();
  const navigate = inRouter ? useNavigate() : undefined;
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const items = usePluginSlotItems("chat-input-actions");

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(event.target as Node)) {
        onMenuOpenChange(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onMenuOpenChange(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen, onMenuOpenChange]);

  if (!items.length) {
    return null;
  }

  if (items.length === 1) {
    return (
      <DesktopSinglePluginButton
        context={context}
        contribution={items[0]!}
        disabled={disabled}
        navigate={navigate}
        onInsertText={onInsertText}
        onOpenPluginPage={onOpenPluginPage}
      />
    );
  }

  return (
    <div className="input-layer__plugin-anchor" ref={anchorRef}>
      <IconButton
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        className="input-layer__attachment-button input-layer__plugin-more"
        disabled={locked}
        label={t("plugin.slot.inputActions")}
        onClick={() => onMenuOpenChange(!menuOpen)}
      >
        <Plus aria-hidden className="icon-button__icon" />
      </IconButton>
      {menuOpen ? (
        <div className="input-layer__plugin-menu" role="menu">
          {items.map((item) => (
            <PanelActionButton
              context={context}
              contribution={item}
              disabled={disabled}
              key={`${item.pluginId}:${item.id}`}
              navigate={navigate}
              onAfterRun={() => onMenuOpenChange(false)}
              onInsertText={onInsertText}
              onOpenPluginPage={onOpenPluginPage}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function InputLayerDesktopPluginActions(
  props: InputPluginActionProps & {
    menuOpen: boolean;
    onMenuOpenChange: (open: boolean) => void;
  },
) {
  const queryClient = useOptionalQueryClient();
  if (!queryClient || !hasUseQueryExport()) {
    return null;
  }
  return <DesktopActionsInner {...props} />;
}

function PluginGateInner({ children }: { children: ReactNode }) {
  const items = usePluginSlotItems("chat-input-actions");
  return items.length ? <>{children}</> : null;
}

/** With `active`, shows its children only while a plugin adds something to the input bar. */
export function InputLayerPluginGate({ active, children }: { active: boolean; children: ReactNode }) {
  const queryClient = useOptionalQueryClient();
  if (!active) {
    return <>{children}</>;
  }
  if (!queryClient || !hasUseQueryExport()) {
    return null;
  }
  return <PluginGateInner>{children}</PluginGateInner>;
}
