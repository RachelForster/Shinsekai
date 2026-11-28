import { useCallback, useEffect, useRef, useState, type FocusEvent } from "react";

interface UseMiniAvatarInputPinningOptions {
  attachmentCount: number;
  hasActiveShortcut: boolean;
  inputDisabled: boolean;
  inputValue: string;
  locked: boolean;
  onClosePlusMenu: () => void;
  onInputPinnedChange?: (pinned: boolean) => void;
  previousMessages: string[];
  shortcutDisabled: boolean;
}

export function useMiniAvatarInputPinning({
  attachmentCount,
  hasActiveShortcut,
  inputDisabled,
  inputValue,
  locked,
  onClosePlusMenu,
  onInputPinnedChange,
  previousMessages,
  shortcutDisabled,
}: UseMiniAvatarInputPinningOptions) {
  const [inputPinned, setInputPinned] = useState(false);

  const historyIndexRef = useRef(-1);
  const inputActivityRef = useRef("");
  const pickingAttachmentTimerRef = useRef<number | null>(null);
  const windowFocusCleanupRef = useRef<(() => void) | null>(null);
  const pickingAttachmentRef = useRef(false);
  const prevAttachmentCountRef = useRef(0);
  const chatButtonRef = useRef<HTMLButtonElement>(null);
  const inputBarRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastShortcutHandledAtRef = useRef(-Infinity);
  const shortcutActivatingUntilRef = useRef(-Infinity);
  const shortcutRetryTimerRef = useRef<number | null>(null);

  const focusInputImmediately = useCallback(() => {
    if (inputRef.current && !inputRef.current.disabled) {
      inputRef.current.focus();
    } else {
      inputBarRef.current?.focus();
    }
  }, []);

  const focusInputSoon = useCallback(() => {
    window.requestAnimationFrame(focusInputImmediately);
  }, [focusInputImmediately]);

  const clearPickingAttachmentTimer = useCallback(() => {
    if (pickingAttachmentTimerRef.current != null) {
      window.clearTimeout(pickingAttachmentTimerRef.current);
      pickingAttachmentTimerRef.current = null;
    }
    windowFocusCleanupRef.current?.();
    windowFocusCleanupRef.current = null;
  }, []);

  useEffect(() => {
    onInputPinnedChange?.(inputPinned);
  }, [inputPinned, onInputPinnedChange]);

  useEffect(() => {
    if (!inputValue.trim()) {
      inputActivityRef.current = "false:false";
    }
  }, [inputValue]);

  useEffect(() => {
    historyIndexRef.current = -1;
  }, [previousMessages]);

  useEffect(
    () => () => {
      onInputPinnedChange?.(false);
      clearPickingAttachmentTimer();
      if (shortcutRetryTimerRef.current != null) {
        window.clearTimeout(shortcutRetryTimerRef.current);
        shortcutRetryTimerRef.current = null;
      }
    },
    [clearPickingAttachmentTimer, onInputPinnedChange],
  );

  useEffect(() => {
    if (
      inputPinned &&
      !inputDisabled &&
      !locked &&
      inputRef.current &&
      document.activeElement === inputBarRef.current
    ) {
      inputRef.current.focus();
    }
  }, [inputDisabled, inputPinned, locked]);

  useEffect(() => {
    if (attachmentCount > prevAttachmentCountRef.current) {
      setInputPinned(true);
      focusInputSoon();
    }
    prevAttachmentCountRef.current = attachmentCount;
  }, [attachmentCount, focusInputSoon]);

  useEffect(() => {
    if (!inputPinned) {
      return;
    }
    focusInputImmediately();
    const handlePointerDownOutside = (event: globalThis.PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (inputBarRef.current?.contains(target) || chatButtonRef.current?.contains(target))) {
        return;
      }
      setInputPinned(false);
    };
    const handleWindowBlur = () => {
      if (pickingAttachmentRef.current || performance.now() < shortcutActivatingUntilRef.current) {
        return;
      }
      setInputPinned(false);
    };
    const handleWindowFocus = () => {
      if (performance.now() < shortcutActivatingUntilRef.current) {
        focusInputSoon();
      }
    };
    document.addEventListener("pointerdown", handlePointerDownOutside, true);
    window.addEventListener("blur", handleWindowBlur);
    window.addEventListener("focus", handleWindowFocus);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDownOutside, true);
      window.removeEventListener("blur", handleWindowBlur);
      window.removeEventListener("focus", handleWindowFocus);
    };
  }, [focusInputImmediately, focusInputSoon, inputPinned]);

  const markPickingAttachment = useCallback(() => {
    pickingAttachmentRef.current = true;
    clearPickingAttachmentTimer();
    const handleWindowFocus = () => {
      clearPickingAttachmentTimer();
      pickingAttachmentRef.current = false;
      focusInputSoon();
    };
    window.addEventListener("focus", handleWindowFocus);
    windowFocusCleanupRef.current = () => window.removeEventListener("focus", handleWindowFocus);
    pickingAttachmentTimerRef.current = window.setTimeout(() => {
      pickingAttachmentTimerRef.current = null;
      pickingAttachmentRef.current = false;
    }, 500);
  }, [clearPickingAttachmentTimer, focusInputSoon]);

  const pinAndFocusInput = useCallback(() => {
    setInputPinned(true);
    focusInputSoon();
  }, [focusInputSoon]);

  const unpinInput = useCallback(() => {
    setInputPinned(false);
  }, []);

  const toggleInputPinned = useCallback(() => {
    onClosePlusMenu();
    setInputPinned((current) => !current);
  }, [onClosePlusMenu]);

  const triggerFromShortcut = useCallback(
    (fromGlobalDesktopEvent: boolean) => {
      if (locked || shortcutDisabled || !hasActiveShortcut) {
        return;
      }
      const now = performance.now();
      if (now - lastShortcutHandledAtRef.current < 150) {
        return;
      }
      lastShortcutHandledAtRef.current = now;

      const activeElement = document.activeElement;
      if (inputPinned && document.hasFocus() && activeElement && inputBarRef.current?.contains(activeElement)) {
        shortcutActivatingUntilRef.current = -Infinity;
        setInputPinned(false);
        return;
      }

      shortcutActivatingUntilRef.current = now + (fromGlobalDesktopEvent ? 400 : 120);
      onClosePlusMenu();
      setInputPinned(true);
      focusInputImmediately();
      focusInputSoon();
      if (fromGlobalDesktopEvent) {
        if (shortcutRetryTimerRef.current != null) {
          window.clearTimeout(shortcutRetryTimerRef.current);
        }
        shortcutRetryTimerRef.current = window.setTimeout(() => {
          shortcutRetryTimerRef.current = null;
          focusInputImmediately();
        }, 48);
      }
    },
    [focusInputImmediately, focusInputSoon, hasActiveShortcut, inputPinned, locked, onClosePlusMenu, shortcutDisabled],
  );

  const handleInputBarBlur = useCallback(
    (event: FocusEvent<HTMLDivElement>) => {
      const nextFocused = event.relatedTarget as Node | null;
      if (nextFocused && (event.currentTarget.contains(nextFocused) || chatButtonRef.current?.contains(nextFocused))) {
        return;
      }
      if (pickingAttachmentRef.current && nextFocused === null) {
        return;
      }
      if (
        performance.now() < shortcutActivatingUntilRef.current &&
        (nextFocused === null || nextFocused === document.body)
      ) {
        focusInputSoon();
        return;
      }
      setInputPinned(false);
    },
    [focusInputSoon],
  );

  return {
    chatButtonRef,
    focusInputSoon,
    handleInputBarBlur,
    historyIndexRef,
    inputActivityRef,
    inputBarRef,
    inputPinned,
    inputRef,
    markPickingAttachment,
    pinAndFocusInput,
    toggleInputPinned,
    triggerFromShortcut,
    unpinInput,
  };
}
