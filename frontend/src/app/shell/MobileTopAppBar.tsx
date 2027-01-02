import { ArrowLeft, LoaderCircle, Paintbrush, Play, Plus, RefreshCw, Save, Send } from "lucide-react";
import { useCallback, useEffect, useState, type RefObject } from "react";

import { useIsPhoneViewport } from "../../shared/hooks/useIsPhoneViewport";
import { useI18n } from "../../shared/i18n";
import { MobileAddButton } from "../../shared/ui/MobileAddButton";
import { MOBILE_TOP_BAR_END_SLOT_ID, MOBILE_TOP_BAR_TITLE_SLOT_ID } from "../../shared/ui/MobileTopBarSlot";
import type { MobilePrimaryActionKind, MobileRouteChrome } from "./mobileRouteChrome";
import { useMobileBackNavigation } from "./useMobileBackNavigation";

interface PrimaryActionState {
  disabled: boolean;
  label: string;
  loading: boolean;
  present: boolean;
}

const EMPTY_ACTION_STATE: PrimaryActionState = {
  disabled: false,
  label: "",
  loading: false,
  present: false,
};

function renderActionIcon(kind: MobilePrimaryActionKind) {
  switch (kind) {
    case "add":
      return <Plus aria-hidden className="button__icon" />;
    case "customize":
      return <Paintbrush aria-hidden className="button__icon" />;
    case "play":
      return <Play aria-hidden className="button__icon" />;
    case "refresh":
      return <RefreshCw aria-hidden className="button__icon" />;
    case "save":
      return <Save aria-hidden className="button__icon" />;
    case "send":
      return <Send aria-hidden className="button__icon" />;
  }
}

interface MobileTopAppBarProps {
  chrome: MobileRouteChrome;
  outletRef: RefObject<HTMLElement | null>;
  /** Changes whenever the screen does, so the bottom action looks for its button again. */
  routeKey: string;
}

/**
 * The phone's title bar, plus the screen's main action as a button above the bottom edge.
 * The action stands in for the page's own primary button, which the phone layout hides.
 */
export function MobileTopAppBar({ chrome, outletRef, routeKey }: MobileTopAppBarProps) {
  const isMobile = useIsPhoneViewport();
  const goBack = useMobileBackNavigation(chrome.backTo);
  const { t } = useI18n();
  const { conciseLabel, primarySelector } = chrome;

  const [actionState, setActionState] = useState<PrimaryActionState>(EMPTY_ACTION_STATE);

  const syncPrimaryAction = useCallback(() => {
    const outlet = outletRef.current;
    const target = outlet && primarySelector ? outlet.querySelector<HTMLButtonElement>(primarySelector) : null;
    if (!target) {
      setActionState((prev) => (prev.present ? EMPTY_ACTION_STATE : prev));
      return;
    }
    const rawLabel =
      conciseLabel ?? (target.querySelector(".button__label")?.textContent ?? target.textContent ?? "").trim();
    const loading = Boolean(target.querySelector(".button__spinner"));
    const disabled = target.disabled;

    setActionState((prev) => {
      if (prev.present && prev.disabled === disabled && prev.loading === loading && prev.label === rawLabel) {
        return prev;
      }
      return {
        disabled,
        label: rawLabel,
        loading,
        present: true,
      };
    });
  }, [conciseLabel, outletRef, primarySelector]);

  useEffect(() => {
    if (!isMobile) {
      return;
    }
    const outlet = outletRef.current;
    if (!outlet) {
      return;
    }

    syncPrimaryAction();
    const rafId = window.requestAnimationFrame(syncPrimaryAction);
    const observer = new MutationObserver(() => {
      syncPrimaryAction();
    });
    observer.observe(outlet, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [isMobile, outletRef, routeKey, syncPrimaryAction]);

  if (!isMobile) {
    return null;
  }

  const handlePrimaryClick = () => {
    if (primarySelector) {
      outletRef.current?.querySelector<HTMLButtonElement>(primarySelector)?.click();
    }
  };

  return (
    <>
      <header className={chrome.backTo ? "m3-top-app-bar m3-top-app-bar--detail" : "m3-top-app-bar"}>
        {chrome.backTo ? (
          <button
            aria-label={chrome.backLabel ?? t("common.close")}
            className="icon-button m3-top-app-bar__back"
            onClick={goBack}
            type="button"
          >
            <ArrowLeft aria-hidden className="icon-button__icon" />
          </button>
        ) : null}
        <div className="m3-top-app-bar__title-slot" id={MOBILE_TOP_BAR_TITLE_SLOT_ID} />
        <h1 className="m3-top-app-bar__title">{chrome.title}</h1>
        <div className="m3-top-app-bar__end" id={MOBILE_TOP_BAR_END_SLOT_ID} />
      </header>
      {actionState.present && chrome.addKind ? (
        <MobileAddButton
          busy={actionState.loading}
          disabled={actionState.disabled}
          kind={chrome.addKind}
          label={actionState.label}
          onClick={handlePrimaryClick}
        />
      ) : null}
      {actionState.present && !chrome.addKind ? (
        <button
          className="button button--primary mobile-primary-action"
          disabled={actionState.disabled}
          onClick={handlePrimaryClick}
          type="button"
        >
          {actionState.loading ? (
            <LoaderCircle aria-hidden className="button__spinner" />
          ) : (
            renderActionIcon(chrome.actionKind)
          )}
          <span className="button__label">{actionState.label}</span>
        </button>
      ) : null}
    </>
  );
}
