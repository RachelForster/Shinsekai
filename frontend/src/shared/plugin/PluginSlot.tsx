import { MoreHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useInRouterContext, useNavigate, type NavigateFunction } from "react-router-dom";

import { useOptionalI18n } from "../i18n";
import type { PluginActionRunContext, PluginSlotContribution, PluginSlotId } from "../platform/types";
import { Button, ToolbarButton } from "../ui";
import { hasUseQueryExport, useOptionalQueryClient } from "./optionalQueryClient";
import { renderPluginIcon } from "./pluginIcons";
import {
  normalizePluginContributions,
  normalizeSerializablePluginContributions,
  usePluginContributionRunner,
  usePluginSlotItems,
  type PluginInsertMode,
  type PluginPageTarget,
  type PluginRenderContext,
  type PluginUIContribution,
} from "./usePluginSlotContributions";
import "./PluginSlot.css";

export {
  normalizePluginContributions,
  normalizeSerializablePluginContributions,
  type PluginInsertMode,
  type PluginPageTarget,
  type PluginRenderContext,
  type PluginUIContribution,
};

interface PluginSlotProps {
  context?: PluginActionRunContext;
  contributions?: PluginUIContribution[];
  maxInline?: number;
  menuPlacement?: "bottom" | "top";
  onInsertText?: (text: string, mode: PluginInsertMode) => void;
  onLaunchConversation?: (id: string) => Promise<void>;
  onOpenPluginPage?: (target: PluginPageTarget) => void;
  slot: PluginSlotId;
}

function SerializableContribution({
  context,
  contribution,
  navigate,
  onInsertText,
  onLaunchConversation,
  onOpenPluginPage,
}: {
  context?: PluginActionRunContext;
  contribution: PluginSlotContribution;
  navigate?: NavigateFunction;
  onInsertText?: (text: string, mode: PluginInsertMode) => void;
  onLaunchConversation?: (id: string) => Promise<void>;
  onOpenPluginPage?: (target: PluginPageTarget) => void;
}) {
  const { canRun, run, running } = usePluginContributionRunner({
    context,
    contribution,
    navigate,
    onInsertText,
    onLaunchConversation,
    onOpenPluginPage,
  });

  if (contribution.slot === "chat-output") {
    return (
      <article className="plugin-slot__output" title={contribution.description || undefined}>
        <span className="plugin-slot__output-icon">{renderPluginIcon(contribution.icon)}</span>
        <span className="plugin-slot__output-copy">
          <strong>{contribution.title}</strong>
          {contribution.description ? <small>{contribution.description}</small> : null}
        </span>
        {contribution.actionable ? (
          <Button loading={running} onClick={() => void run()} variant={contribution.variant}>
            {contribution.actionLabel}
          </Button>
        ) : null}
      </article>
    );
  }

  const iconOnly = contribution.presentation === "icon-only" || contribution.slot === "chat-top-toolbar";
  const ActionButton = contribution.slot === "chat-dialog-actions" ? ToolbarButton : Button;
  const className =
    contribution.slot === "chat-dialog-actions"
      ? "dialog-stage-controls__button"
      : contribution.slot === "chat-top-toolbar"
        ? "top-stage-tools__button plugin-slot__icon-button"
        : contribution.slot === "chat-history-actions"
          ? "chat-history__header-action"
          : "";

  return (
    <ActionButton
      aria-label={iconOnly ? contribution.title : undefined}
      className={className}
      disabled={!canRun}
      icon={renderPluginIcon(contribution.icon)}
      loading={running}
      onClick={() => void run()}
      tooltip={contribution.description || contribution.title}
      variant={contribution.variant}
    >
      {iconOnly ? null : contribution.actionLabel}
    </ActionButton>
  );
}

function OverflowMenuItem({
  context,
  contribution,
  navigate,
  onDone,
  onInsertText,
  onLaunchConversation,
  onOpenPluginPage,
}: {
  context?: PluginActionRunContext;
  contribution: PluginSlotContribution;
  navigate?: NavigateFunction;
  onDone: () => void;
  onInsertText?: (text: string, mode: PluginInsertMode) => void;
  onLaunchConversation?: (id: string) => Promise<void>;
  onOpenPluginPage?: (target: PluginPageTarget) => void;
}) {
  const { canRun, run, running } = usePluginContributionRunner({
    context,
    contribution,
    navigate,
    onInsertText,
    onLaunchConversation,
    onOpenPluginPage,
  });

  return (
    <button
      className="plugin-slot__more-item"
      disabled={!canRun || running}
      onClick={() => {
        onDone();
        void run();
      }}
      role="menuitem"
      title={contribution.description || contribution.title}
      type="button"
    >
      {renderPluginIcon(contribution.icon)}
      <span>{contribution.actionLabel || contribution.title}</span>
    </button>
  );
}

interface ConnectedPluginSlotProps {
  context?: PluginActionRunContext;
  maxInline?: number;
  menuPlacement?: "bottom" | "top";
  navigate?: NavigateFunction;
  onInsertText?: (text: string, mode: PluginInsertMode) => void;
  onLaunchConversation?: (id: string) => Promise<void>;
  onOpenPluginPage?: (target: PluginPageTarget) => void;
  slot: PluginSlotId;
}

function ConnectedPluginSlotInner({
  context,
  maxInline,
  menuPlacement,
  navigate,
  onInsertText,
  onLaunchConversation,
  onOpenPluginPage,
  slot,
}: ConnectedPluginSlotProps) {
  const { t } = useOptionalI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const items = usePluginSlotItems(slot);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (moreRef.current && !moreRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  if (!items.length) {
    return null;
  }

  const shouldCollapse =
    maxInline !== undefined &&
    slot !== "chat-output" &&
    ((maxInline === 0 && items.length > 1) || (maxInline > 0 && items.length > maxInline));
  const inlineItems = shouldCollapse ? items.slice(0, maxInline) : items;
  const overflowItems = shouldCollapse ? items.slice(maxInline) : [];
  const isDialogActions = slot === "chat-dialog-actions";
  const isChatToolbar = isDialogActions || slot === "chat-top-toolbar";
  const resolvedPlacement = menuPlacement ?? (isDialogActions ? "top" : "bottom");
  const MoreTriggerButton = isDialogActions ? ToolbarButton : Button;
  const moreTriggerLabel = isDialogActions ? t("plugin.slot.extensions") : t("plugin.slot.moreActions");
  const moreTriggerClassName = isDialogActions
    ? "dialog-stage-controls__button"
    : slot === "chat-top-toolbar"
      ? "top-stage-tools__button plugin-slot__icon-button"
      : slot === "chat-history-actions"
        ? "chat-history__header-action"
        : "";

  return (
    <div className="plugin-slot" data-plugin-slot={slot}>
      {inlineItems.map((item) => (
        <div
          data-plugin-contribution={item.id}
          data-plugin-id={item.pluginId}
          data-plugin-title={item.title}
          key={`${item.pluginId}:${item.id}`}
        >
          <SerializableContribution
            context={context}
            contribution={item}
            navigate={navigate}
            onInsertText={onInsertText}
            onLaunchConversation={onLaunchConversation}
            onOpenPluginPage={onOpenPluginPage}
          />
        </div>
      ))}
      {overflowItems.length ? (
        <div className="plugin-slot__more" ref={moreRef}>
          <MoreTriggerButton
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            aria-label={moreTriggerLabel}
            className={moreTriggerClassName}
            data-active={isDialogActions && menuOpen ? "true" : undefined}
            icon={<MoreHorizontal aria-hidden className="button__icon" />}
            onClick={() => setMenuOpen((open) => !open)}
            tooltip={moreTriggerLabel}
            variant="ghost"
          >
            {isDialogActions ? moreTriggerLabel : null}
          </MoreTriggerButton>
          {menuOpen ? (
            <div
              className="plugin-slot__more-menu"
              data-placement={resolvedPlacement}
              data-surface={isChatToolbar ? "chat-toolbar" : undefined}
              role="menu"
            >
              {overflowItems.map((item) => (
                <OverflowMenuItem
                  context={context}
                  contribution={item}
                  key={`${item.pluginId}:${item.id}`}
                  navigate={navigate}
                  onDone={() => setMenuOpen(false)}
                  onInsertText={onInsertText}
                  onLaunchConversation={onLaunchConversation}
                  onOpenPluginPage={onOpenPluginPage}
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function RouterPluginSlot(props: ConnectedPluginSlotProps) {
  const navigate = useNavigate();
  return <ConnectedPluginSlotInner {...props} navigate={navigate} />;
}

function QueryGuardedPluginSlot(props: ConnectedPluginSlotProps) {
  const inRouter = useInRouterContext();
  const queryClient = useOptionalQueryClient();
  if (!queryClient || !hasUseQueryExport()) {
    return null;
  }
  return inRouter ? <RouterPluginSlot {...props} /> : <ConnectedPluginSlotInner {...props} />;
}

export function PluginSlot({
  context,
  contributions,
  maxInline,
  menuPlacement,
  onInsertText,
  onLaunchConversation,
  onOpenPluginPage,
  slot,
}: PluginSlotProps) {
  if (contributions === undefined) {
    return (
      <QueryGuardedPluginSlot
        context={context}
        maxInline={maxInline}
        menuPlacement={menuPlacement}
        onInsertText={onInsertText}
        onLaunchConversation={onLaunchConversation}
        onOpenPluginPage={onOpenPluginPage}
        slot={slot}
      />
    );
  }
  const items = normalizePluginContributions(contributions).filter((item) => item.slot === slot);
  if (!items.length) {
    return null;
  }

  return (
    <>
      {items.map((item) => (
        <div data-plugin-contribution={item.id} data-plugin-slot={slot} data-plugin-title={item.title} key={item.id}>
          {item.render({ contributionId: item.id, slot, title: item.title })}
        </div>
      ))}
    </>
  );
}
