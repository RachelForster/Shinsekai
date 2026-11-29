import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";

import { getPluginUiDetail } from "../../../entities/plugin/repository";
import { useI18n } from "../../../shared/i18n";
import { resolvePlatformHttpUrl } from "../../../shared/platform/platform";
import type { ChatBehaviorState, PluginBehaviorEvent } from "../../../shared/platform/types";
import type { PluginPageTarget } from "../../../shared/plugin/PluginSlot";
import "./PluginPageOverlay.css";

const DEFAULT_WIDTH = 360;
const DEFAULT_HEIGHT = 640;
const STAGE_FLOAT_WIDTH = 720;
const STAGE_FLOAT_HEIGHT = 540;
const VIEWPORT_MARGIN = 8;
const MAX_PENDING_BEHAVIOR_EVENTS = 32;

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

export interface PluginStageMediaSnapshot {
  dialogVisible: boolean;
  embedded: boolean;
  inputVisible: boolean;
  motions: Record<string, { motion: string; seq: number }>;
  speaker: string;
  sprites: Array<{ characterName: string; path: string }>;
  status: string;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(min, value), Math.max(min, max));

function viewportSize(mode?: PluginPageTarget["mode"]): Size {
  const maxWidth = mode === "stage" ? STAGE_FLOAT_WIDTH : DEFAULT_WIDTH;
  const maxHeight = mode === "stage" ? STAGE_FLOAT_HEIGHT : DEFAULT_HEIGHT;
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

/**
 * A floating, draggable window that hosts a plugin's frontend page over the chat
 * stage. Opened when a chat-UI-slot contribution declares pageMode "overlay"
 * (see FrontendChatUIContribution). Drag it by the bottom bar, or — for a
 * cooperating page — from any blank area inside it (the page streams
 * `{ __pluginOverlay: "drag", type, dx, dy }` messages using absolute screen
 * coordinates). Tapping the bottom bar (a press with no drag) collapses it.
 */
export function PluginPageOverlay({
  behavior,
  inlineStage = false,
  onClose,
  onStageSurfaceChange,
  stageMedia,
  subscribeBehaviorEvents,
  target,
}: {
  behavior?: ChatBehaviorState | null;
  inlineStage?: boolean;
  onClose: () => void;
  onStageSurfaceChange?: (embedded: boolean) => void;
  stageMedia?: PluginStageMediaSnapshot | null;
  subscribeBehaviorEvents?: (listener: (event: PluginBehaviorEvent) => void, pluginId?: string) => () => void;
  target: PluginPageTarget;
}) {
  const { t } = useI18n();
  const [floatingOverride, setFloatingOverride] = useState(false);
  const [size, setSize] = useState<Size>(() => viewportSize(target.mode));
  const [pos, setPos] = useState<Pos>(() => initialPosition(viewportSize(target.mode)));
  const isStageSurface = target.mode === "stage" && !floatingOverride;
  const [page, setPage] = useState<OverlayPage | null>(null);
  const [pageError, setPageError] = useState(false);
  const posRef = useRef(pos);
  posRef.current = pos;
  const dragBase = useRef<Pos | null>(null);
  const pointerDragRef = useRef<PointerDrag | null>(null);
  const suppressClickRef = useRef(false);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const frameLoadedRef = useRef(false);
  const hadPluginBehaviorRef = useRef(false);
  const pendingEventsRef = useRef<PluginBehaviorEvent[]>([]);

  useEffect(() => {
    setFloatingOverride(false);
    const nextSize = viewportSize(target.mode);
    setSize(nextSize);
    setPos(initialPosition(nextSize));
  }, [target.mode, target.pageId, target.pluginId, target.presentationId]);

  useEffect(() => {
    let active = true;
    frameLoadedRef.current = false;
    hadPluginBehaviorRef.current = false;
    pendingEventsRef.current = [];
    setPage(null);
    setPageError(false);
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
  }, [target.pageId, target.pluginId]);

  const postToPluginFrame = useCallback(
    (message: Record<string, unknown>) => {
      const frameWindow = frameRef.current?.contentWindow;
      if (!frameWindow || !page) {
        return false;
      }
      try {
        const targetOrigin = new URL(page.src, window.location.href).origin;
        frameWindow.postMessage(
          {
            __shinsekai: "plugin-page",
            ...message,
          },
          targetOrigin,
        );
        return true;
      } catch {
        // A malformed page URL is handled by the iframe load/error state.
        return false;
      }
    },
    [page],
  );

  const postPresentation = useCallback(() => {
    if (!target.presentationId) {
      return;
    }
    postToPluginFrame({
      payload: target.payload ?? {},
      presentationId: target.presentationId,
      type: "present",
    });
  }, [postToPluginFrame, target.payload, target.presentationId]);

  const postBehaviorState = useCallback(() => {
    if (!frameLoadedRef.current) {
      return;
    }
    if (behavior && behavior.pluginId === target.pluginId) {
      hadPluginBehaviorRef.current = true;
      postToPluginFrame({
        behavior,
        type: "behavior.state",
      });
      return;
    }
    if (!behavior && hadPluginBehaviorRef.current) {
      hadPluginBehaviorRef.current = false;
      postToPluginFrame({
        behavior: null,
        type: "behavior.state",
      });
    }
  }, [behavior, postToPluginFrame, target.pluginId]);

  const postStageMedia = useCallback(() => {
    if (!frameLoadedRef.current || !stageMedia) {
      return;
    }
    postToPluginFrame({
      stage: stageMedia,
      type: "stage.media",
    });
  }, [postToPluginFrame, stageMedia]);

  const postBehaviorEvent = useCallback(
    (event: PluginBehaviorEvent) => {
      if (event.pluginId !== target.pluginId) {
        return;
      }
      if (
        !frameLoadedRef.current ||
        !postToPluginFrame({
          eventType: event.eventType,
          payload: event.payload,
          pluginId: event.pluginId,
          seq: event.seq,
          type: "behavior.event",
        })
      ) {
        const queue = pendingEventsRef.current;
        queue.push(event);
        if (queue.length > MAX_PENDING_BEHAVIOR_EVENTS) {
          queue.shift();
        }
      }
    },
    [postToPluginFrame, target.pluginId],
  );

  const flushPendingBehaviorEvents = useCallback(() => {
    if (!frameLoadedRef.current || !pendingEventsRef.current.length) {
      return;
    }
    const queued = pendingEventsRef.current.splice(0);
    for (const event of queued) {
      postBehaviorEvent(event);
    }
  }, [postBehaviorEvent]);

  useEffect(() => {
    if (frameLoadedRef.current) {
      postPresentation();
    }
  }, [postPresentation]);

  useEffect(() => {
    if (frameLoadedRef.current) {
      postBehaviorState();
    }
  }, [postBehaviorState]);

  useEffect(() => {
    if (frameLoadedRef.current) {
      postStageMedia();
    }
  }, [postStageMedia]);

  useEffect(() => {
    onStageSurfaceChange?.(isStageSurface);
  }, [isStageSurface, onStageSurfaceChange]);

  useEffect(() => {
    if (!subscribeBehaviorEvents) {
      return;
    }
    return subscribeBehaviorEvents((event) => {
      postBehaviorEvent(event);
    }, target.pluginId);
  }, [postBehaviorEvent, subscribeBehaviorEvents, target.pluginId]);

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

  // Optional drag from inside a cooperating iframe page (press any blank area), streamed
  // via postMessage as absolute screen-coordinate deltas so moving the window stays exact.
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
      if (isStageSurface) {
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
  }, [isStageSurface, onClose, size]);

  const stageClass = isStageSurface
    ? inlineStage
      ? " plugin-overlay--stage plugin-overlay--stage-embedded"
      : " plugin-overlay--stage"
    : "";

  const overlayNode = (
    <section
      aria-label={page?.title || target.pageId}
      className={`plugin-overlay${stageClass}`}
      data-chat-stage-hitbox="true"
      data-plugin-page-overlay="true"
      role="dialog"
      style={isStageSurface ? undefined : { height: size.height, left: pos.x, top: pos.y, width: size.width }}
    >
      {isStageSurface ? (
        <header className="plugin-overlay__stage-bar">
          <span className="plugin-overlay__stage-title">{page?.title || target.pageId}</span>
          <div className="plugin-overlay__stage-actions">
            <button
              className="plugin-overlay__stage-btn"
              onClick={() => {
                const nextSize = viewportSize(target.mode);
                setSize(nextSize);
                setPos(initialPosition(nextSize));
                setFloatingOverride(true);
              }}
              type="button"
            >
              {t("plugin.stage.float")}
            </button>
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
      {page ? (
        <iframe
          className="plugin-overlay__frame"
          ref={frameRef}
          sandbox="allow-forms allow-same-origin allow-scripts"
          src={page.src}
          title={page.title}
          onLoad={() => {
            frameLoadedRef.current = true;
            postPresentation();
            postBehaviorState();
            postStageMedia();
            flushPendingBehaviorEvents();
          }}
        />
      ) : (
        <div className="plugin-overlay__status" role={pageError ? "alert" : "status"}>
          {t(pageError ? "plugin.loadError.unavailable" : "plugin.detail.loading")}
        </div>
      )}
      {!isStageSurface ? (
        target.mode === "stage" ? (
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
              onClick={() => setFloatingOverride(false)}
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

  return inlineStage ? overlayNode : createPortal(overlayNode, document.body);
}
