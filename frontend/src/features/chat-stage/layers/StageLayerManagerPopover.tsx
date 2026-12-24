import { Layers } from "lucide-react";
import { useCallback, useRef } from "react";

import { useI18n, type MessageKey } from "../../../shared/i18n";
import type { PluginStageLayerSlot } from "../../../shared/platform/types";
import { IconButton } from "../../../shared/ui";
import { useDismissableLayer } from "../hooks/useDismissableLayer";

export interface ManagedPluginLayerItem {
  baseSlot: PluginStageLayerSlot;
  floatingOverride: boolean;
  hiddenOverride: boolean;
  key: string;
  pageId: string;
  pluginId: string;
  title?: string;
}

const SLOT_LABEL_KEYS: Record<PluginStageLayerSlot, MessageKey> = {
  backdrop: "plugin.stage.slot.backdrop",
  cg: "plugin.stage.slot.cg",
  floating: "plugin.stage.slot.floating",
  hud: "plugin.stage.slot.hud",
  midground: "plugin.stage.slot.midground",
  scene: "plugin.stage.slot.scene",
  underlay: "plugin.stage.slot.underlay",
};

export interface StageLayerManagerPopoverProps {
  layers: readonly ManagedPluginLayerItem[];
  onCloseLayer: (key: string) => void;
  onOpenChange: (open: boolean) => void;
  onResetLayers: () => void;
  onSetFloating: (key: string, floating: boolean) => void;
  onToggleHidden: (key: string) => void;
  open: boolean;
}

export function StageLayerManagerPopover({
  layers,
  onCloseLayer,
  onOpenChange,
  onResetLayers,
  onSetFloating,
  onToggleHidden,
  open,
}: StageLayerManagerPopoverProps) {
  const { t } = useI18n();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);

  useDismissableLayer({
    active: open,
    onDismiss: close,
    rootRef,
  });

  if (!layers.length) {
    return null;
  }

  return (
    <div className="stage-layer-manager" ref={rootRef}>
      <IconButton
        aria-expanded={open}
        aria-haspopup="dialog"
        className="top-stage-tools__button"
        data-active={open ? "true" : "false"}
        label={t("plugin.stage.layersButton")}
        onClick={() => onOpenChange(!open)}
      >
        <Layers aria-hidden className="icon-button__icon" />
      </IconButton>
      {open ? (
        <section
          aria-label={t("plugin.stage.layersTitle")}
          className="stage-layer-manager__popover"
          data-chat-stage-hitbox="true"
          role="dialog"
        >
          <header className="stage-layer-manager__header">
            <span>{t("plugin.stage.layersTitle")}</span>
            <button
              className="stage-layer-manager__reset"
              onClick={() => {
                onResetLayers();
                onOpenChange(false);
              }}
              type="button"
            >
              {t("plugin.stage.layersReset")}
            </button>
          </header>
          <div className="stage-layer-manager__list">
            {layers.map((layer) => {
              const slotKey = SLOT_LABEL_KEYS[layer.baseSlot] ?? "plugin.stage.slot.midground";
              const displayName = layer.title || `${layer.pluginId}:${layer.pageId}`;
              return (
                <article className="stage-layer-manager__item" key={layer.key}>
                  <div className="stage-layer-manager__meta">
                    <span className="stage-layer-manager__name" title={displayName}>
                      {displayName}
                    </span>
                    <span className="stage-layer-manager__slot">{t(slotKey)}</span>
                  </div>
                  <div className="stage-layer-manager__actions">
                    <button
                      className="stage-layer-manager__action"
                      onClick={() => onToggleHidden(layer.key)}
                      type="button"
                    >
                      {t(layer.hiddenOverride ? "plugin.stage.layerShow" : "plugin.stage.layerHide")}
                    </button>
                    {layer.baseSlot !== "floating" ? (
                      <button
                        className="stage-layer-manager__action"
                        onClick={() => onSetFloating(layer.key, !layer.floatingOverride)}
                        type="button"
                      >
                        {t(layer.floatingOverride ? "plugin.stage.layerDock" : "plugin.stage.layerFloat")}
                      </button>
                    ) : null}
                    <button
                      className="stage-layer-manager__action"
                      onClick={() => onCloseLayer(layer.key)}
                      type="button"
                    >
                      {t("plugin.stage.layerClose")}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}
