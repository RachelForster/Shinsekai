import { useCallback, useEffect, useRef, useState, type FocusEvent } from "react";

import type { ChatToolConfirmation } from "../../../shared/platform/types";
import { MINI_AVATAR_HOVER_HIDE_MS, MINI_AVATAR_IDLE_BUBBLE_HIDE_MS } from "../components/miniAvatarDisplay";

const RESTING_STATUSES = new Set(["idle", "listening", "paused"]);

interface UseMiniAvatarHoverStateOptions {
  canAdvance: boolean;
  hasInteractiveOptions: boolean;
  lineSignature: string;
  notificationVisible: boolean;
  onDesktopDragEnd?: () => void;
  plusMenuOpen: boolean;
  status: string;
  toolConfirmation?: ChatToolConfirmation | null;
  trimmedDialog: string;
  typing: boolean;
}

export function useMiniAvatarHoverState({
  canAdvance,
  hasInteractiveOptions,
  lineSignature,
  notificationVisible,
  onDesktopDragEnd,
  plusMenuOpen,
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

  // Only a new line, or the same line being spoken again, reopens a line that was put away.
  const speaking = status === "speaking";
  useEffect(() => {
    setIdleDismissed(false);
  }, [lineSignature]);
  useEffect(() => {
    if (speaking) {
      setIdleDismissed(false);
    }
  }, [speaking]);

  const canAutoDismissBubble =
    RESTING_STATUSES.has(status) &&
    !typing &&
    !canAdvance &&
    !hasInteractiveOptions &&
    !toolConfirmation &&
    !notificationVisible &&
    !hovered &&
    !hoverBubblePreview &&
    Boolean(trimmedDialog);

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
