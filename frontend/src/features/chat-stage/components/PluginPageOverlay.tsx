import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";

import { getPluginUiDetail } from "../../../entities/plugin/repository";
import { useI18n } from "../../../shared/i18n";
import { resolvePlatformHttpUrl } from "../../../shared/platform/platform";
import type {
  ChatBehaviorState,
  PluginBehaviorEvent,
  PluginStageLayerChrome,
  PluginStageLayerSlot,
} from "../../../shared/platform/types";
import type { PluginPageTarget } from "../../../shared/plugin/PluginSlot";
import { useIframeLoadingState } from "../../../shared/plugin/useIframeLoadingState";
import { SkeletonLoader } from "../../../shared/ui";
import { usePluginOverlayBridge, type PluginStageMediaSnapshot } from "./pluginOverlayBridge";
import "./PluginPageOverlay.css";

export type { PluginStageMediaSnapshot };

const DEFAULT_WIDTH = 360;
const DEFAULT_HEIGHT = 640;
const STAGE_FLOAT_WIDTH = 720;
const STAGE_FLOAT_HEIGHT = 540;
const VIEWPORT_MARGIN = 8;

type Pos = { x: number; y: number };
type Size = { height: number; width: number };
type PointerDrag = {
  moved: boolean;
  origin: Pos;
  pointerId: number;
  startX: number;
  startY: number;
};
type OverlayPage = { src: string; title: string };

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(min, value), Math.max(min, max));

function viewportSize(mode?: PluginPageTarget["mode"]): Size {
  const wide = mode === "layer";
  const maxWidth = wide ? STAGE_FLOAT_WIDTH : DEFAULT_WIDTH;
  const maxHeight = wide ? STAGE_FLOAT_HEIGHT : DEFAULT_HEIGHT;
  return {
    height: Math.max(1, Math.min(maxHeight, window.innerHeight - VIEWPORT_MARGIN * 2)),
    width: Math.max(1, Math.min(maxWidth, window.innerWidth - VIEWPORT_MARGIN * 2)),
  };
}

function clampPosition(pos: Pos, size: Size): Pos {
  return {
    x: clamp(pos.x, VIEWPORT_MARGIN, window.innerWidth - size.width - VIEWPORT_MARGIN),
    y: clamp(pos.y, VIEWPORT_MARGIN, window.innerHeight - size.height - VIEWPORT_MARGIN),
  };
}

function initialPosition(size: Size): Pos {
  return clampPosition(
    {
      x: window.innerWidth - size.width - 24,
      y: 84,
    },
    size,
  );
}

export interface PluginPageOverlayProps {
  behavior?: ChatBehaviorState | null;
  chrome?: PluginStageLayerChrome;
  floating?: boolean;
  inlineStage?: boolean;
  interactive?: boolean;
  layerId?: string;
  layerSlot?: PluginStageLayerSlot;
  onClose: () => void;
  onLayerFloatingChange?: (floating: boolean) => void;
  onLayerInteractiveChange?: (interactive: boolean) => void;
  renderInlineFloating?: boolean;
  stageMedia?: PluginStageMediaSnapshot | null;
  subscribeBehaviorEvents?: (listener: (event: PluginBehaviorEvent) => void, pluginId?: string) => () => void;
  syncHostTheme?: boolean;
  target: PluginPageTarget;
}

/**
 * Hosts a plugin's frontend page inside the chat stage as a floating window
 * or a docked slot layer.
 */
export function PluginPageOverlay({
  behavior,
  chrome = "auto",
  floating,
  inlineStage = false,
  interactive = true,
  layerId,
  layerSlot,
  onClose,
  onLayerFloatingChange,
  onLayerInteractiveChange,
  renderInlineFloating = false,
  stageMedia,
  subscribeBehaviorEvents,
  syncHostTheme = false,
  target,
}: PluginPageOverlayProps) {
  const { language, t } = useI18n();
  const [internalFloating, setInternalFloating] = useState(false);
  const [size, setSize] = useState<Size>(() => viewportSize(target.mode));
  const [pos, setPos] = useState<Pos>(() => initialPosition(viewportSize(target.mode)));
  const effectiveFloating = floating ?? internalFloating;
  const isDockedLayer = inlineStage && !effectiveFloating;
  const [page, setPage] = useState<OverlayPage | null>(null);
  const [pageError, setPageError] = useState(false);
  const posRef = useRef(pos);
  posRef.current = pos;
  const dragBase = useRef<Pos | null>(null);
  const pointerDragRef = useRef<PointerDrag | null>(null);
  const suppressClickRef = useRef(false);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const {
    isLoaded: isFrameLoaded,
    markLoaded: markFrameLoaded,
    resetLoaded: resetFrameLoaded,
  } = useIframeLoadingState(page?.src, frameRef);

  const setFloatingState = (nextFloating: boolean) => {
    if (nextFloating) {
      const nextSize = viewportSize(target.mode);
      setSize(nextSize);
      setPos(initialPosition(nextSize));
    }
    if (floating === undefined) {
      setInternalFloating(nextFloating);
    }
    onLayerFloatingChange?.(nextFloating);
  };

  useEffect(() => {
    if (floating === undefined) {
      setInternalFloating(false);
    }
    const nextSize = viewportSize(target.mode);
    setSize(nextSize);
    setPos(initialPosition(nextSize));
  }, [floating, target.mode, target.pageId, target.pluginId, target.presentationId]);

  useEffect(() => {
    let active = true;
    setPage(null);
    setPageError(false);
    resetFrameLoaded();
    void getPluginUiDetail(target.pluginId)
      .then((detail) => {
        if (!active) {
          return;
        }
        const matchedPage = detail.pages.find(
          (item) => item.id === target.pageId && item.pluginId === target.pluginId && item.frontendUrl,
        );
        if (!matchedPage?.frontendUrl) {
          setPageError(true);
          return;
        }
        setPage({
          src: resolvePlatformHttpUrl(matchedPage.frontendUrl),
          title: matchedPage.title || target.pageId,
        });
      })
      .catch(() => {
        if (active) {
          setPageError(true);
        }
      });
    return () => {
      active = false;
    };
  }, [resetFrameLoaded, target.pageId, target.pluginId]);

  const { handleFrameLoad } = usePluginOverlayBridge({
    behavior,
    floating: effectiveFloating,
    frameRef,
    interactive,
    language,
    layerId,
    layerSlot,
    onClose,
    onLayerFloatingChange: setFloatingState,
    onLayerInteractiveChange,
    pageSrc: page?.src,
    stageMedia,
    subscribeBehaviorEvents,
    syncHostTheme: syncHostTheme || Boolean(layerSlot || layerId),
    target,
  });

  useEffect(() => {
    const handleResize = () => {
      const nextSize = viewportSize(target.mode);
      setSize(nextSize);
      setPos((current) => clampPosition(current, nextSize));
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [target.mode]);

  const onBarPointerDown = (event: ReactPointerEvent) => {
    if (event.button !== 0) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerDragRef.current = {
      moved: false,
      origin: posRef.current,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    };
  };

  const onBarPointerMove = (event: ReactPointerEvent) => {
    const drag = pointerDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      drag.moved = true;
    }
    setPos(clampPosition({ x: drag.origin.x + dx, y: drag.origin.y + dy }, size));
  };

  const finishBarPointerDrag = (event: ReactPointerEvent) => {
    const drag = pointerDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    suppressClickRef.current = drag.moved;
    pointerDragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const onBarClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onClose();
  };

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frame = frameRef.current;
      if (!frame || event.source !== frame.contentWindow) {
        return;
      }
      const d = event.data as { __pluginOverlay?: string; dx?: number; dy?: number; type?: string } | null;
      if (!d || d.__pluginOverlay !== "drag") {
        return;
      }
      if (d.type === "close") {
        onClose();
        return;
      }
      if (isDockedLayer) {
        return;
      }
      if (d.type === "start") {
        dragBase.current = posRef.current;
      } else if (d.type === "move" && dragBase.current) {
        const dx = Number.isFinite(d.dx) ? (d.dx ?? 0) : 0;
        const dy = Number.isFinite(d.dy) ? (d.dy ?? 0) : 0;
        setPos(
          clampPosition(
            {
              x: dragBase.current.x + dx,
              y: dragBase.current.y + dy,
            },
            size,
          ),
        );
      } else if (d.type === "end") {
        dragBase.current = null;
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [isDockedLayer, onClose, size]);

  const resolvedChrome = chrome === "auto" ? (isDockedLayer ? "pill" : "bar") : chrome;
  const stageClass = isDockedLayer
    ? " plugin-overlay--docked"
    : renderInlineFloating
      ? " plugin-overlay--inline-floating"
      : "";
  const canDock = Boolean(onLayerFloatingChange);

  const overlayNode = (
    <section
      aria-label={page?.title || target.pageId}
      className={`plugin-overlay${stageClass}`}
      data-chat-stage-hitbox={interactive ? "true" : undefined}
      data-plugin-page-overlay="true"
      data-stage-layer-chrome={resolvedChrome}
      role="dialog"
      style={isDockedLayer ? undefined : { height: size.height, left: pos.x, top: pos.y, width: size.width }}
    >
      {isDockedLayer && resolvedChrome === "bar" ? (
        <header className="plugin-overlay__stage-bar">
          <span className="plugin-overlay__stage-title">{page?.title || target.pageId}</span>
          <div className="plugin-overlay__stage-actions">
            {canDock ? (
              <button className="plugin-overlay__stage-btn" onClick={() => setFloatingState(true)} type="button">
                {t("plugin.stage.float")}
              </button>
            ) : null}
            <button
              className="plugin-overlay__stage-btn plugin-overlay__stage-btn--close"
              onClick={onClose}
              type="button"
            >
              {t("plugin.stage.returnToStage")}
            </button>
          </div>
        </header>
      ) : null}
      {isDockedLayer && resolvedChrome === "pill" ? (
        <div className="plugin-overlay__pill-bar">
          {canDock ? (
            <button className="plugin-overlay__stage-btn" onClick={() => setFloatingState(true)} type="button">
              {t("plugin.stage.float")}
            </button>
          ) : null}
          <button
            aria-label={t("plugin.stage.layerClose")}
            className="plugin-overlay__stage-btn plugin-overlay__stage-btn--close"
            onClick={onClose}
            type="button"
          >
            {t("plugin.stage.layerClose")}
          </button>
        </div>
      ) : null}
      {page ? (
        <div className="plugin-overlay__frame-wrap" data-iframe-loaded={isFrameLoaded ? "true" : "false"}>
          {!isFrameLoaded ? (
            <SkeletonLoader
              className="plugin-overlay__skeleton"
              label={t("plugin.page.loading")}
              tone="stage"
              variant="overlay"
            />
          ) : null}
          <iframe
            allow="microphone; camera; autoplay; clipboard-read; clipboard-write"
            className={`plugin-overlay__frame${!isFrameLoaded ? " plugin-overlay__frame--loading" : ""}`}
            onLoad={() => {
              markFrameLoaded();
              handleFrameLoad();
            }}
            ref={frameRef}
            sandbox="allow-forms allow-same-origin allow-scripts allow-downloads"
            src={page.src}
            title={page.title}
          />
        </div>
      ) : pageError ? (
        <div className="plugin-overlay__status" role="alert">
          {t("plugin.loadError.unavailable")}
        </div>
      ) : (
        <SkeletonLoader
          className="plugin-overlay__skeleton-placeholder"
          label={t("plugin.page.loading")}
          tone="stage"
          variant="overlay"
        />
      )}
      {!isDockedLayer && resolvedChrome !== "none" ? (
        canDock ? (
          <div className="plugin-overlay__footer">
            <button
              aria-label={t("common.close")}
              className="plugin-overlay__bar"
              onClick={onBarClick}
              onPointerCancel={finishBarPointerDrag}
              onPointerDown={onBarPointerDown}
              onPointerMove={onBarPointerMove}
              onPointerUp={finishBarPointerDrag}
              type="button"
            >
              <span aria-hidden className="plugin-overlay__grip" />
            </button>
            <button
              className="plugin-overlay__stage-btn plugin-overlay__expand-btn"
              onClick={() => setFloatingState(false)}
              type="button"
            >
              {t("plugin.stage.expand")}
            </button>
          </div>
        ) : (
          <button
            aria-label={t("common.close")}
            className="plugin-overlay__bar"
            onClick={onBarClick}
            onPointerCancel={finishBarPointerDrag}
            onPointerDown={onBarPointerDown}
            onPointerMove={onBarPointerMove}
            onPointerUp={finishBarPointerDrag}
            type="button"
          >
            <span aria-hidden className="plugin-overlay__grip" />
          </button>
        )
      ) : null}
    </section>
  );

  return inlineStage || renderInlineFloating ? overlayNode : createPortal(overlayNode, document.body);
}
