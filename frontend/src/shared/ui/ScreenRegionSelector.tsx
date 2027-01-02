import { useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";

import { useI18n } from "../i18n";
import {
  applySelectionMove,
  applySelectionResize,
  isSelectionUsable,
  MIN_SELECTION_PX,
  normalizedRectToPixels,
  normalizeRectFromPoints,
  RESIZE_HANDLES,
  type NormalizedRect,
  type Point2D,
  type ResizeHandle,
} from "../media/screenRegionGeometry";
import "./ScreenRegionSelector.css";

export interface ScreenRegionSelectorProps {
  ariaLabel: string;
  emptyHint: string;
  fullscreen?: boolean;
  imageAlt: string;
  imageHeight: number;
  imageWidth: number;
  onConfirmSelection?: () => void;
  onContextMenuCancel?: () => void;
  onSelectionChange: (rect: NormalizedRect | null) => void;
  previewUrl: string;
  selection: NormalizedRect | null;
}

type ActiveDrag =
  | {
      mode: "draw";
      pointerId: number;
      previousSelection: NormalizedRect | null;
      start: Point2D;
    }
  | {
      mode: "move";
      origin: NormalizedRect;
      pointerId: number;
      start: Point2D;
    }
  | {
      handle: ResizeHandle;
      mode: "resize";
      origin: NormalizedRect;
      pointerId: number;
      start: Point2D;
    };

function readNormalizedPoint(event: PointerEvent<HTMLDivElement>): Point2D {
  const rect = event.currentTarget.getBoundingClientRect();
  if (!(rect.width > 0 && rect.height > 0)) {
    return { x: 0, y: 0 };
  }
  return {
    x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
    y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
  };
}

function releaseStagePointerCapture(element: HTMLDivElement, pointerId: number) {
  try {
    if (element.hasPointerCapture?.(pointerId)) {
      element.releasePointerCapture?.(pointerId);
    }
  } catch {
    // ignore synthetic pointer capture cleanup errors in tests/webviews
  }
}

export function ScreenRegionSelector({
  ariaLabel,
  emptyHint,
  fullscreen = false,
  imageAlt,
  imageHeight,
  imageWidth,
  onConfirmSelection,
  onContextMenuCancel,
  onSelectionChange,
  previewUrl,
  selection,
}: ScreenRegionSelectorProps) {
  const { t } = useI18n();
  const dragRef = useRef<ActiveDrag | null>(null);
  const [dragging, setDragging] = useState(false);

  const safeWidth = Math.max(1, imageWidth);
  const safeHeight = Math.max(1, imageHeight);
  const aspectRatio = safeWidth / safeHeight;
  const minNormalizedWidth = Math.max(0.015, MIN_SELECTION_PX / safeWidth);
  const minNormalizedHeight = Math.max(0.015, MIN_SELECTION_PX / safeHeight);
  const usable = isSelectionUsable(selection, safeWidth, safeHeight);
  const pixelRect = selection ? normalizedRectToPixels(selection, safeWidth, safeHeight) : null;

  function computeNextRect(drag: ActiveDrag, point: Point2D): NormalizedRect {
    if (drag.mode === "draw") {
      return normalizeRectFromPoints(drag.start, point);
    }
    const dx = point.x - drag.start.x;
    const dy = point.y - drag.start.y;
    if (drag.mode === "move") {
      return applySelectionMove(drag.origin, dx, dy);
    }
    return applySelectionResize(drag.origin, drag.handle, dx, dy, minNormalizedWidth, minNormalizedHeight);
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button > 0 || dragRef.current || !(imageWidth > 0 && imageHeight > 0)) {
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    const handleAttr = target?.closest<HTMLElement>("[data-handle]")?.dataset.handle as ResizeHandle | undefined;
    const onBox = Boolean(target?.closest(".screen-region-selector__box"));
    const point = readNormalizedPoint(event);

    let nextDrag: ActiveDrag;
    if (handleAttr && selection) {
      nextDrag = {
        handle: handleAttr,
        mode: "resize",
        origin: selection,
        pointerId: event.pointerId,
        start: point,
      };
    } else if (onBox && selection) {
      nextDrag = {
        mode: "move",
        origin: selection,
        pointerId: event.pointerId,
        start: point,
      };
    } else {
      nextDrag = {
        mode: "draw",
        pointerId: event.pointerId,
        previousSelection: selection,
        start: point,
      };
      onSelectionChange(normalizeRectFromPoints(point, point));
    }

    dragRef.current = nextDrag;
    setDragging(true);
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // ignore pointer capture unavailability in synthetic test environments
    }
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    onSelectionChange(computeNextRect(drag, readNormalizedPoint(event)));
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    dragRef.current = null;
    setDragging(false);

    if (drag.mode === "draw") {
      const nextRect = computeNextRect(drag, readNormalizedPoint(event));
      if (commit && isSelectionUsable(nextRect, safeWidth, safeHeight)) {
        onSelectionChange(nextRect);
      } else {
        onSelectionChange(drag.previousSelection);
      }
    } else if (commit) {
      onSelectionChange(computeNextRect(drag, readNormalizedPoint(event)));
    } else {
      onSelectionChange(drag.origin);
    }

    releaseStagePointerCapture(event.currentTarget, event.pointerId);
  }

  function handleLostPointerCapture(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag) {
      return;
    }
    dragRef.current = null;
    setDragging(false);
    if (drag.mode === "draw") {
      onSelectionChange(drag.previousSelection);
    } else if (event.type === "lostpointercapture") {
      onSelectionChange(drag.origin);
    }
  }

  function handleContextMenu(event: MouseEvent<HTMLDivElement>) {
    event.preventDefault();
    if (dragRef.current) {
      return;
    }
    if (selection) {
      onSelectionChange(null);
      return;
    }
    onContextMenuCancel?.();
  }

  const stageStyle = fullscreen
    ? ({ "--selector-aspect": String(aspectRatio) } as CSSProperties)
    : ({ aspectRatio, width: `min(100%, ${aspectRatio * 56}vh)` } as CSSProperties);

  return (
    <div
      aria-label={ariaLabel}
      className="screen-region-selector"
      data-dragging={dragging ? "true" : "false"}
      data-fullscreen={fullscreen ? "true" : "false"}
      data-has-selection={selection ? "true" : "false"}
      onContextMenu={handleContextMenu}
      onLostPointerCapture={handleLostPointerCapture}
      onPointerCancel={(event) => finishDrag(event, false)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(event) => finishDrag(event, true)}
      role="group"
      style={stageStyle}
    >
      <img alt={imageAlt} className="screen-region-selector__image" draggable={false} src={previewUrl} />

      {!selection ? (
        <div aria-hidden="true" className="screen-region-selector__empty-scrim">
          <span className="screen-region-selector__empty-pill">{emptyHint}</span>
        </div>
      ) : null}

      {selection ? (
        <div
          className="screen-region-selector__box"
          data-usable={usable ? "true" : "false"}
          onDoubleClick={(event) => {
            event.stopPropagation();
            if (usable) {
              onConfirmSelection?.();
            }
          }}
          style={{
            height: `${selection.height * 100}%`,
            left: `${selection.x * 100}%`,
            top: `${selection.y * 100}%`,
            width: `${selection.width * 100}%`,
          }}
        >
          <span aria-hidden="true" className="screen-region-selector__grid" />
          {pixelRect ? (
            <span
              className="screen-region-selector__badge"
              data-inside={selection.y < 0.08 ? "true" : "false"}
              role="status"
            >
              {t("screenshot.dimensions", { height: pixelRect.height, width: pixelRect.width })}
            </span>
          ) : null}
          {RESIZE_HANDLES.map((handle) => (
            <span
              aria-hidden="true"
              className={`screen-region-selector__handle screen-region-selector__handle--${handle}`}
              data-handle={handle}
              key={handle}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
