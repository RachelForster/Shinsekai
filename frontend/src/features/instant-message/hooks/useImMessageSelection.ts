import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { QueryClient } from "@tanstack/react-query";

import { forwardImMessages, imThreadDetailQueryKey } from "../../../entities/im/repository";
import type { TranslateFn } from "../../../shared/i18n";
import { formatPlatformError } from "../../../shared/platform/errors";
import { getMessageAltText } from "../../../shared/platform/slices/imSegments";
import type {
  ImForwardMode,
  ImForwardResult,
  ImForwardSegmentData,
  ImMessage,
  ImThreadDetail,
  ImThreadSummary,
} from "../../../shared/platform/types";
import type { ToastPayload } from "../../../shared/ui";
import { appendImMessagesToCache, upsertImThreadSummary } from "../model/imThreadCache";

const DRAG_THRESHOLD_PX = 6;
const AUTO_SCROLL_EDGE_PX = 48;
const AUTO_SCROLL_MAX_PX = 14;

export interface MarqueeRect {
  height: number;
  left: number;
  top: number;
  width: number;
}

interface DragState {
  additive: boolean;
  anchorX: number;
  anchorY: number;
  baseSelection: ReadonlySet<string>;
  dragging: boolean;
  lastClientX: number;
  lastClientY: number;
  pointerId: number;
}

export interface UseImMessageSelectionOptions {
  activeMessages: readonly ImMessage[];
  activeThreadId: string | null;
  client: QueryClient;
  deliverAssistantTurn: (result: ImForwardResult, options?: { immediate?: boolean }) => void;
  showToast: (payload: ToastPayload) => void;
  t: TranslateFn;
  threads: readonly ImThreadSummary[];
}

export function useImMessageSelection({
  activeMessages,
  activeThreadId,
  client,
  deliverAssistantTurn,
  showToast,
  t,
  threads,
}: UseImMessageSelectionOptions) {
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [marqueeRect, setMarqueeRect] = useState<MarqueeRect | null>(null);
  const [forwardModal, setForwardModal] = useState<{ messageIds: string[]; mode: ImForwardMode } | null>(null);
  const [forwardPreview, setForwardPreview] = useState<ImForwardSegmentData | null>(null);
  const [submittingForward, setSubmittingForward] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const rafRef = useRef<number | null>(null);
  const selectedIdsRef = useRef<ReadonlySet<string>>(selectedIds);
  const selectionModeRef = useRef(selectionMode);
  selectedIdsRef.current = selectedIds;
  selectionModeRef.current = selectionMode;

  const stopAutoScroll = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const clearSelection = useCallback(() => {
    stopAutoScroll();
    dragRef.current = null;
    setMarqueeRect(null);
    setSelectionMode(false);
    setSelectedIds(new Set());
  }, [stopAutoScroll]);

  useEffect(() => {
    clearSelection();
    setForwardModal(null);
    setForwardPreview(null);
  }, [activeThreadId, clearSelection]);

  useEffect(() => {
    if (!selectionMode) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !forwardModal && !forwardPreview) {
        clearSelection();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [clearSelection, forwardModal, forwardPreview, selectionMode]);

  useEffect(() => stopAutoScroll, [stopAutoScroll]);

  const updateMarqueeSelection = useCallback((clientX: number, clientY: number) => {
    const drag = dragRef.current;
    const scrollEl = scrollRef.current;
    const listEl = listRef.current;
    if (!drag || !scrollEl || !listEl) return;

    const listRect = listEl.getBoundingClientRect();
    const currentX = clientX - listRect.left;
    const currentY = clientY - listRect.top;
    const left = Math.min(drag.anchorX, currentX);
    const top = Math.min(drag.anchorY, currentY);
    const width = Math.abs(currentX - drag.anchorX);
    const height = Math.abs(currentY - drag.anchorY);
    setMarqueeRect({ height, left, top, width });

    const viewportRect = {
      bottom: Math.max(listRect.top + drag.anchorY, clientY),
      left: Math.min(listRect.left + drag.anchorX, clientX),
      right: Math.max(listRect.left + drag.anchorX, clientX),
      top: Math.min(listRect.top + drag.anchorY, clientY),
    };

    const next = drag.additive ? new Set(drag.baseSelection) : new Set<string>();
    const rows = listEl.querySelectorAll<HTMLElement>("[data-selectable-msg-id]");
    rows.forEach((row) => {
      const id = row.getAttribute("data-selectable-msg-id");
      if (!id) return;
      const box = row.getBoundingClientRect();
      const intersects =
        box.right >= viewportRect.left &&
        box.left <= viewportRect.right &&
        box.bottom >= viewportRect.top &&
        box.top <= viewportRect.bottom;
      if (intersects) {
        next.add(id);
      }
    });
    setSelectedIds(next);
  }, []);

  const stepAutoScroll = useCallback(() => {
    const drag = dragRef.current;
    const scrollEl = scrollRef.current;
    if (!drag || !drag.dragging || !scrollEl) {
      rafRef.current = null;
      return;
    }
    const rect = scrollEl.getBoundingClientRect();
    let delta = 0;
    if (drag.lastClientY < rect.top + AUTO_SCROLL_EDGE_PX) {
      const depth = Math.min(1, (rect.top + AUTO_SCROLL_EDGE_PX - drag.lastClientY) / AUTO_SCROLL_EDGE_PX);
      delta = -Math.max(2, Math.round(depth * AUTO_SCROLL_MAX_PX));
    } else if (drag.lastClientY > rect.bottom - AUTO_SCROLL_EDGE_PX) {
      const depth = Math.min(1, (drag.lastClientY - (rect.bottom - AUTO_SCROLL_EDGE_PX)) / AUTO_SCROLL_EDGE_PX);
      delta = Math.max(2, Math.round(depth * AUTO_SCROLL_MAX_PX));
    }
    if (delta !== 0) {
      const prevScroll = scrollEl.scrollTop;
      scrollEl.scrollTop = Math.max(0, scrollEl.scrollTop + delta);
      if (scrollEl.scrollTop !== prevScroll) {
        updateMarqueeSelection(drag.lastClientX, drag.lastClientY);
      }
    }
    rafRef.current = window.requestAnimationFrame(stepAutoScroll);
  }, [updateMarqueeSelection]);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || !activeThreadId) return;
      const target = event.target as HTMLElement | null;
      if (!target || target.closest("button, a, input, textarea, [data-no-marquee]")) return;
      if (!selectionModeRef.current && target.closest(".im-bubble, .im-voice-bubble")) return;
      const listEl = listRef.current;
      if (!listEl) return;

      const listRect = listEl.getBoundingClientRect();
      dragRef.current = {
        additive: event.ctrlKey || event.metaKey || event.shiftKey,
        anchorX: event.clientX - listRect.left,
        anchorY: event.clientY - listRect.top,
        baseSelection: new Set(selectedIdsRef.current),
        dragging: false,
        lastClientX: event.clientX,
        lastClientY: event.clientY,
        pointerId: event.pointerId,
      };
    },
    [activeThreadId],
  );

  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      const listEl = listRef.current;
      if (!drag || event.pointerId !== drag.pointerId || !listEl) return;
      drag.lastClientX = event.clientX;
      drag.lastClientY = event.clientY;
      if (!drag.dragging) {
        const listRect = listEl.getBoundingClientRect();
        const dx = event.clientX - (listRect.left + drag.anchorX);
        const dy = event.clientY - (listRect.top + drag.anchorY);
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
        drag.dragging = true;
        setSelectionMode(true);
        if (rafRef.current === null) {
          rafRef.current = window.requestAnimationFrame(stepAutoScroll);
        }
      }
      updateMarqueeSelection(event.clientX, event.clientY);
    };

    const onPointerUp = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || event.pointerId !== drag.pointerId) return;
      const wasDragging = drag.dragging;
      stopAutoScroll();
      dragRef.current = null;
      setMarqueeRect(null);
      if (wasDragging && selectedIdsRef.current.size === 0 && !drag.additive) {
        setSelectionMode(false);
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [stepAutoScroll, stopAutoScroll, updateMarqueeSelection]);

  const enterSelectionMode = useCallback((initialId?: string) => {
    setSelectionMode(true);
    if (initialId) {
      setSelectedIds(new Set([initialId]));
    }
  }, []);

  const toggleSelectMessage = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const openForwardModal = useCallback((mode: ImForwardMode, explicitIds?: readonly string[]) => {
    const ids = explicitIds ? [...explicitIds] : [...selectedIdsRef.current];
    if (ids.length === 0) return;
    setForwardModal({ messageIds: ids, mode });
  }, []);

  const copySelectedMessages = useCallback(() => {
    const ordered = activeMessages.filter((msg) => selectedIdsRef.current.has(msg.id));
    const text = ordered
      .map((msg) => {
        const body = getMessageAltText(msg);
        return msg.sender ? `${msg.sender}: ${body}` : body;
      })
      .filter(Boolean)
      .join("\n");
    if (!text) return;
    void navigator.clipboard?.writeText(text).then(
      () => showToast({ kind: "info", title: t("im.thread.copied") }),
      () => undefined,
    );
  }, [activeMessages, showToast, t]);

  const submitForward = useCallback(
    async (targetThreadIds: string[], comment: string) => {
      if (!activeThreadId || !forwardModal || targetThreadIds.length === 0 || submittingForward) return;
      setSubmittingForward(true);
      try {
        const targetNames: string[] = [];
        for (const targetId of targetThreadIds) {
          const result = await forwardImMessages(targetId, {
            comment: comment || undefined,
            messageIds: forwardModal.messageIds,
            mode: forwardModal.mode,
            sourceThreadId: activeThreadId,
          });
          const label =
            result.thread.title ||
            threads.find((item) => item.id === targetId)?.title ||
            result.thread.characters.join(" · ");
          if (label) targetNames.push(label);

          if (targetId === activeThreadId) {
            appendImMessagesToCache(client, result.thread, result.forwardedMessages);
            deliverAssistantTurn(result, { immediate: false });
          } else {
            const cached = client.getQueryData<ImThreadDetail>(imThreadDetailQueryKey(targetId));
            if (cached) {
              appendImMessagesToCache(client, result.thread, [...result.forwardedMessages, ...result.appendedMessages]);
            } else {
              upsertImThreadSummary(client, result.thread);
            }
          }
        }
        setForwardModal(null);
        clearSelection();
        showToast({ kind: "success", title: t("im.forward.sent", { targets: targetNames.join("、") }) });
      } catch (error) {
        showToast({
          kind: "error",
          message: formatPlatformError(error, t),
          title: t("common.operationFailed"),
        });
      } finally {
        setSubmittingForward(false);
      }
    },
    [
      activeThreadId,
      clearSelection,
      client,
      deliverAssistantTurn,
      forwardModal,
      showToast,
      submittingForward,
      t,
      threads,
    ],
  );

  return {
    clearSelection,
    copySelectedMessages,
    enterSelectionMode,
    forwardModal,
    forwardPreview,
    handlePointerDown,
    listRef,
    marqueeRect,
    openForwardModal,
    scrollRef,
    selectedIds,
    selectionMode,
    setForwardModal,
    setForwardPreview,
    submitForward,
    submittingForward,
    toggleSelectMessage,
  };
}
