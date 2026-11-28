import { useCallback, useEffect, useRef, useState, type FocusEvent } from "react";

import type { ChatToolConfirmation } from "../../../shared/platform/types";
import { MINI_AVATAR_HOVER_HIDE_MS, MINI_AVATAR_IDLE_BUBBLE_HIDE_MS } from "../components/miniAvatarDisplay";

interface UseMiniAvatarHoverStateOptions {
  canAdvance: boolean;
  contentSignature: string;
  hasInteractiveOptions: boolean;
  notificationVisible: boolean;
  onDesktopDragEnd?: () => void;
  plusMenuOpen: boolean;
  reactionText: string;
  status: string;
  toolConfirmation?: ChatToolConfirmation | null;
  trimmedDialog: string;
  typing: boolean;
}

export function useMiniAvatarHoverState({
  canAdvance,
  contentSignature,
  hasInteractiveOptions,
  notificationVisible,
  onDesktopDragEnd,
  plusMenuOpen,
  reactionText,
  status,
  toolConfirmation,
  trimmedDialog,
  typing,
}: UseMiniAvatarHoverStateOptions) {
  const [hovered, setHovered] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const [hoverBubblePreview, setHoverBubblePreview] = useState(false);
  const [idleDismissed, setIdleDismissed] = useState(false);
  const hoverHideTimerRef = useRef<number | null>(null);

  const clearHoverTimer = useCallback(() => {
    if (hoverHideTimerRef.current != null) {
      window.clearTimeout(hoverHideTimerRef.current);
      hoverHideTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearHoverTimer, [clearHoverTimer]);

  useEffect(() => {
    setIdleDismissed(false);
  }, [contentSignature]);

  const canAutoDismissBubble =
    status === "idle" &&
    !typing &&
    !canAdvance &&
    !hasInteractiveOptions &&
    !toolConfirmation &&
    !notificationVisible &&
    !hovered &&
    !hoverBubblePreview &&
    Boolean(trimmedDialog || reactionText);

  useEffect(() => {
    if (!canAutoDismissBubble || idleDismissed) {
      return;
    }
    const timer = window.setTimeout(() => {
      setIdleDismissed(true);
    }, MINI_AVATAR_IDLE_BUBBLE_HIDE_MS);
    return () => window.clearTimeout(timer);
  }, [canAutoDismissBubble, idleDismissed]);

  const handleHubPointerEnter = useCallback(() => {
    clearHoverTimer();
    setHovered(true);
    onDesktopDragEnd?.();
  }, [clearHoverTimer, onDesktopDragEnd]);

  const handleHubPointerLeave = useCallback(() => {
    clearHoverTimer();
    hoverHideTimerRef.current = window.setTimeout(() => {
      hoverHideTimerRef.current = null;
      setHovered(false);
      setHoverBubblePreview(false);
    }, MINI_AVATAR_HOVER_HIDE_MS);
  }, [clearHoverTimer]);

  const handleHubFocus = useCallback(() => {
    clearHoverTimer();
    setFocusWithin(true);
  }, [clearHoverTimer]);

  const handleHubBlur = useCallback((event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setFocusWithin(false);
    }
  }, []);

  const dismissBubble = useCallback(() => {
    setIdleDismissed(true);
    setHoverBubblePreview(false);
  }, []);

  const restoreBubble = useCallback(() => {
    setIdleDismissed(false);
  }, []);

  const showHoverBubblePreview = useCallback(() => {
    setHoverBubblePreview(true);
  }, []);

  return {
    controlsVisible: hovered || focusWithin || plusMenuOpen,
    dismissBubble,
    handleHubBlur,
    handleHubFocus,
    handleHubPointerEnter,
    handleHubPointerLeave,
    hoverBubblePreview,
    idleDismissed,
    restoreBubble,
    showHoverBubblePreview,
  };
}
