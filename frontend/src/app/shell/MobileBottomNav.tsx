import { Image, MessageCircle, SlidersHorizontal, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";

import { useI18n, type MessageKey } from "../../shared/i18n";
import { isMobileAssetsPath, isMobileSettingsPath, MOBILE_SETTINGS_HUB_PATH } from "./mobileRouteChrome";

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

/** Return true only when focusing `el` is expected to open an on-screen virtual keyboard. */
function opensVirtualKeyboard(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) {
    return false;
  }
  if (el.getAttribute("inputmode") === "none") {
    return false;
  }
  if (el instanceof HTMLInputElement) {
    if (el.readOnly || el.disabled) {
      return false;
    }
    const inputType = (el.getAttribute("type") || el.type || "text").toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(inputType);
  }
  if (el instanceof HTMLTextAreaElement) {
    return !el.readOnly && !el.disabled;
  }
  return Boolean(el.isContentEditable || el.getAttribute("contenteditable") === "true");
}

function useVirtualKeyboardOpen(): boolean {
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") {
      return;
    }
    const handleFocusIn = (event: FocusEvent) => {
      if (window.innerWidth > 760) {
        setKeyboardOpen(false);
        return;
      }
      const target = (event.target as Element | null) ?? document.activeElement;
      setKeyboardOpen(opensVirtualKeyboard(target));
    };

    const handleFocusOut = (event: FocusEvent) => {
      if (window.innerWidth > 760) {
        setKeyboardOpen(false);
        return;
      }
      const nextTarget =
        (event.relatedTarget as Element | null) ??
        (document.activeElement !== event.target ? document.activeElement : null);
      setKeyboardOpen(opensVirtualKeyboard(nextTarget));
    };

    const handleResize = () => {
      setKeyboardOpen(window.innerWidth <= 760 && opensVirtualKeyboard(document.activeElement));
    };

    document.addEventListener("focusin", handleFocusIn);
    document.addEventListener("focusout", handleFocusOut);
    window.addEventListener("resize", handleResize);
    return () => {
      document.removeEventListener("focusin", handleFocusIn);
      document.removeEventListener("focusout", handleFocusOut);
      window.removeEventListener("resize", handleResize);
    };
  }, []);

  return keyboardOpen;
}

interface MobileTab {
  icon: typeof MessageCircle;
  isActive: (pathname: string) => boolean;
  labelKey: MessageKey;
  to: string;
}

const MOBILE_TABS: readonly MobileTab[] = [
  {
    icon: MessageCircle,
    isActive: (pathname) =>
      pathname.startsWith("/settings/templates") ||
      pathname.startsWith("/settings/launch") ||
      pathname.startsWith("/settings/stories"),
    labelKey: "nav.mobile.chats",
    to: "/settings/templates",
  },
  {
    icon: UserRound,
    isActive: (pathname) => pathname.startsWith("/settings/characters"),
    labelKey: "nav.mobile.characters",
    to: "/settings/characters",
  },
  {
    icon: Image,
    isActive: isMobileAssetsPath,
    labelKey: "nav.mobile.assets",
    to: "/settings/backgrounds",
  },
  {
    icon: SlidersHorizontal,
    isActive: isMobileSettingsPath,
    labelKey: "nav.mobile.settings",
    to: MOBILE_SETTINGS_HUB_PATH,
  },
];

/** The phone's four tabs. It hides itself while the on-screen keyboard is up. */
export function MobileBottomNav() {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const keyboardOpen = useVirtualKeyboardOpen();

  return (
    <nav
      aria-label={t("nav.mobileBottom")}
      className="mobile-bottom-nav"
      data-keyboard-open={keyboardOpen ? "true" : "false"}
    >
      {MOBILE_TABS.map((tab) => {
        const Icon = tab.icon;
        const active = tab.isActive(pathname);
        return (
          <Link
            aria-current={active ? "page" : undefined}
            className={active ? "mobile-bottom-nav__item active" : "mobile-bottom-nav__item"}
            key={tab.to}
            to={tab.to}
          >
            <span aria-hidden className="mobile-bottom-nav__indicator">
              <Icon aria-hidden className="mobile-bottom-nav__icon" />
            </span>
            <span>{t(tab.labelKey)}</span>
          </Link>
        );
      })}
    </nav>
  );
}
