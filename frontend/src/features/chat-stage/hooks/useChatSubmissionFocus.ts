import { useCallback, useEffect, useReducer, useRef, type RefObject } from "react";

import { getRuntimeTarget } from "../../../shared/platform/runtimeTarget";
import type { ChatOption } from "../../../shared/platform/types";

type SubmissionTarget = { kind: "input" } | { kind: "options"; index: number };

function isTextInputElement(element: Element | null): element is HTMLInputElement | HTMLTextAreaElement {
  return element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;
}

/** Avoid auto-focusing text inputs on touch/mobile devices where the soft keyboard covers the stage. */
export function shouldAvoidSoftKeyboardFocus(): boolean {
  if (getRuntimeTarget() === "mobile") {
    return true;
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    try {
      if (window.matchMedia("(pointer: coarse)").matches) {
        return true;
      }
    } catch {
      // Ignore matchMedia errors in restricted or mocked environments.
    }
  }
  return typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent ?? "");
}

/** Restore an available composer immediately; choices wait for the reply to finish. */
export function useChatSubmissionFocus({
  avoidInputAutofocus,
  blocked,
  inputDisabled,
  options,
  replying,
  sessionId,
  stageRef: externalStageRef,
}: {
  avoidInputAutofocus?: boolean;
  blocked: boolean;
  inputDisabled: boolean;
  options: ChatOption[];
  replying: boolean;
  sessionId?: string;
  stageRef?: RefObject<HTMLElement>;
}) {
  const internalStageRef = useRef<HTMLElement>(null);
  const stageRef = externalStageRef ?? internalStageRef;
  const preferred = useRef<SubmissionTarget | null>(null);
  const pending = useRef(false);
  const initializedOptions = useRef(false);
  const fallbackInput = useRef<HTMLElement | null>(null);
  const windowActive = useRef(true);
  const [revision, retry] = useReducer((value: number) => value + 1, 0);

  const rememberSubmission = useCallback(
    (target: SubmissionTarget) => {
      const skipInputFocus = avoidInputAutofocus ?? shouldAvoidSoftKeyboardFocus();
      if (skipInputFocus) {
        const active = document.activeElement;
        if (isTextInputElement(active) && stageRef.current?.contains(active)) {
          active.blur();
        }
        if (target.kind === "input") {
          preferred.current = null;
          pending.current = false;
          fallbackInput.current = null;
          return;
        }
      }
      preferred.current = target;
      pending.current = true;
      fallbackInput.current = null;
      retry();
    },
    [avoidInputAutofocus],
  );

  useEffect(() => {
    preferred.current = null;
    pending.current = false;
    initializedOptions.current = false;
    fallbackInput.current = null;
  }, [sessionId]);

  useEffect(() => {
    const blur = () => {
      windowActive.current = false;
    };
    const focus = () => {
      windowActive.current = true;
      retry();
    };
    const visibility = () => {
      if (document.visibilityState !== "hidden") retry();
    };
    // Editing or clicking after a fallback is a deliberate choice to stay there.
    const interact = () => {
      fallbackInput.current = null;
    };
    const stage = stageRef.current;
    window.addEventListener("blur", blur);
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", visibility);
    stage?.addEventListener("pointerdown", interact, true);
    stage?.addEventListener("input", interact, true);
    return () => {
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", visibility);
      stage?.removeEventListener("pointerdown", interact, true);
      stage?.removeEventListener("input", interact, true);
    };
  }, [stageRef]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const skipInputFocus = avoidInputAutofocus ?? shouldAvoidSoftKeyboardFocus();
    const goal = preferred.current;
    if ((goal?.kind === "input" && inputDisabled) || (goal?.kind !== "input" && replying)) {
      if (preferred.current) pending.current = true;
      return;
    }
    if (blocked || !windowActive.current || document.visibilityState === "hidden") return;
    const buttons = [
      ...stage.querySelectorAll<HTMLButtonElement>(".options-layer__button, .mini-avatar__option-button"),
      // The assistant's question looks like the chat's choices, but Enter must not approve it by accident.
    ].filter((button) => !button.closest(".agent-question"));
    const firstEnabled = buttons.find((button) => !button.disabled);
    const initialOptions = !preferred.current && !initializedOptions.current && firstEnabled;
    if (!pending.current && !initialOptions) return;
    const input = skipInputFocus
      ? null
      : stage.querySelector<HTMLInputElement | HTMLTextAreaElement>(
          ".input-layer__input:not(:disabled), .mini-avatar__input:not(:disabled)",
        );
    const selected = goal?.kind === "options" ? buttons[goal.index] : undefined;
    const target =
      goal?.kind === "input"
        ? (input ?? firstEnabled)
        : ((selected && !selected.disabled ? selected : firstEnabled) ?? input);
    if (!target || target.closest('[hidden], [aria-hidden="true"]')) return;
    if (initialOptions) initializedOptions.current = true;
    const active = document.activeElement;
    const fallback = goal?.kind === "options" && !firstEnabled;
    if (isTextInputElement(active) && active.value) {
      fallbackInput.current = null;
    }
    if (active === target) {
      pending.current = Boolean(fallback && active === fallbackInput.current);
      return;
    }
    if (
      active instanceof HTMLElement &&
      active.isConnected &&
      active !== document.body &&
      active !== document.documentElement &&
      active !== stage &&
      active !== fallbackInput.current &&
      !active.matches(".input-layer__send, .input-layer__quick-submit, .mini-avatar__send-button")
    )
      return;
    target.focus({ preventScroll: true });
    if (target instanceof HTMLButtonElement) target.scrollIntoView?.({ block: "nearest" });
    fallbackInput.current = fallback ? target : null;
    pending.current = fallback || (goal?.kind === "input" && !input);
  }, [avoidInputAutofocus, blocked, inputDisabled, options, replying, revision, sessionId, stageRef]);

  return { stageRef, rememberSubmission };
}
