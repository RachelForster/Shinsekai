import { MOBILE_CHARACTER_PARAM } from "../../features/character-editor/mobileCharacterRoute";
import { MOBILE_DETAIL_PARAM } from "../../shared/hooks/useMobileDetailRoute";
import type { MessageKey } from "../../shared/i18n";
import type { MobileAddKind } from "../../shared/ui/MobileAddButton";

export type MobilePrimaryActionKind = "add" | "customize" | "play" | "refresh" | "save" | "send";

/** What the phone shell draws around one screen: its title, its way back and its bottom action. */
export interface MobileRouteChrome {
  actionKind: MobilePrimaryActionKind;
  /** Draws the bottom action as a round picture button for this kind of thing, without its label. */
  addKind?: MobileAddKind;
  backLabel?: string;
  /** Where the back arrow leads. A screen with a back arrow is a detail screen. */
  backTo?: string;
  conciseLabel?: string;
  /**
   * The page's own button that the shell's bottom action stands in for.
   * Leave it out when the screen has no single main action or draws its own bottom bar.
   */
  primarySelector?: string;
  title: string;
}

type Translate = (key: MessageKey) => string;

/** The hub that the phone's Settings tab opens; every settings page leads back to it. */
export const MOBILE_SETTINGS_HUB_PATH = "/settings/more";

const SETTINGS_DETAIL_PREFIXES = [
  "/settings/api",
  "/settings/system",
  "/settings/plugins",
  "/settings/logs",
  "/settings/tools",
  "/settings/music-cover",
  "/settings/onboarding",
];

/** Whether the path belongs to the phone's Settings tab (the hub or a page reached from it). */
export function isMobileSettingsPath(pathname: string): boolean {
  if (pathname.startsWith("/settings/system/chat-themes")) {
    return false;
  }
  return (
    pathname.startsWith(MOBILE_SETTINGS_HUB_PATH) ||
    SETTINGS_DETAIL_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

/** Whether the path belongs to the phone's Assets tab: backgrounds, effects and chat themes. */
export function isMobileAssetsPath(pathname: string): boolean {
  return (
    pathname.startsWith("/settings/backgrounds") ||
    pathname.startsWith("/settings/effects") ||
    pathname.startsWith("/settings/system/chat-themes")
  );
}

function settingsDetail(t: Translate, chrome: Omit<MobileRouteChrome, "backLabel" | "backTo">): MobileRouteChrome {
  return { ...chrome, backLabel: t("nav.mobile.settings"), backTo: MOBILE_SETTINGS_HUB_PATH };
}

export function resolveMobileRouteChrome(pathname: string, params: URLSearchParams, t: Translate): MobileRouteChrome {
  if (pathname.startsWith("/settings/templates")) {
    const conversationId = params.get("conversation");
    const configuring =
      params.get("tab") === "new" || Boolean(conversationId) || (!params.has("tab") && params.has("mode"));
    if (configuring) {
      // The page draws its own bottom bar here (back / next, or save), so the shell adds no action.
      return {
        actionKind: "play",
        backLabel: t("conversation.workspace"),
        backTo: "/settings/templates?tab=recent",
        title: conversationId ? t("conversation.settings") : t("conversation.new"),
      };
    }
    return {
      actionKind: "add",
      addKind: "chat",
      conciseLabel: t("conversation.new"),
      primarySelector: ".conversation-library__header .button--primary, .conversation-library__empty .button--primary",
      title: t("nav.mobile.chats"),
    };
  }

  if (pathname.startsWith("/settings/characters")) {
    // The character page draws its own add button on the list and its own bottom bar on a character.
    if (params.has(MOBILE_CHARACTER_PARAM)) {
      return {
        actionKind: "save",
        backLabel: t("nav.mobile.characters"),
        backTo: "/settings/characters",
        title: t("nav.mobile.characters"),
      };
    }
    return { actionKind: "add", title: t("nav.mobile.characters") };
  }

  if (pathname.startsWith("/settings/backgrounds")) {
    if (params.has(MOBILE_DETAIL_PARAM)) {
      // One group: its "create" button while it is new, then "upload" as the everyday action.
      return {
        actionKind: "add",
        backLabel: t("nav.subnav.backgrounds"),
        backTo: "/settings/backgrounds",
        primarySelector:
          ".background-page__package-actions > .button--primary, .background-images-section .section__header .button--primary",
        title: t("nav.subnav.backgrounds"),
      };
    }
    return { actionKind: "add", title: t("nav.mobile.assets") };
  }

  if (pathname.startsWith("/settings/effects")) {
    if (params.has(MOBILE_DETAIL_PARAM)) {
      return {
        actionKind: "add",
        backLabel: t("nav.subnav.effects"),
        backTo: "/settings/effects",
        primarySelector: ".effect-page__package-actions > .button--primary",
        title: t("nav.subnav.effects"),
      };
    }
    return { actionKind: "add", title: t("nav.mobile.assets") };
  }

  if (pathname.startsWith("/settings/system/chat-themes/customize")) {
    return {
      actionKind: "save",
      backLabel: t("chat.theme.customizer.back"),
      backTo: "/settings/system/chat-themes",
      conciseLabel: t("common.save"),
      primarySelector: ".chat-theme-customizer-page__header .button--primary",
      title: t("chat.theme.customizer.title"),
    };
  }

  if (pathname.startsWith("/settings/system/chat-themes")) {
    // Importing a theme is the main action; the page keeps its own button into the editor.
    return {
      actionKind: "add",
      addKind: "theme",
      conciseLabel: t("nav.mobile.importTheme"),
      primarySelector: ".chat-theme-manager__toolbar .button--primary",
      title: t("nav.mobile.assets"),
    };
  }

  if (pathname.startsWith(MOBILE_SETTINGS_HUB_PATH)) {
    return { actionKind: "save", title: t("nav.mobile.settings") };
  }

  if (pathname.startsWith("/settings/api")) {
    return settingsDetail(t, {
      actionKind: "save",
      conciseLabel: t("common.save"),
      primarySelector: ".api-page__header .button--primary",
      title: t("nav.mobile.aiServices"),
    });
  }

  if (pathname.startsWith("/settings/system")) {
    return settingsDetail(t, {
      actionKind: "save",
      conciseLabel: t("common.save"),
      primarySelector: ".system-page > .page__header .button--primary",
      title: t("system.title"),
    });
  }

  if (pathname.startsWith("/settings/plugins")) {
    return settingsDetail(t, {
      actionKind: "send",
      primarySelector: ".page__header .button--primary",
      title: t("nav.plugins"),
    });
  }

  if (pathname.startsWith("/settings/onboarding")) {
    return settingsDetail(t, {
      actionKind: "save",
      primarySelector: ".page__header .button--primary",
      title: t("nav.onboarding"),
    });
  }

  if (pathname.startsWith("/settings/tools") || pathname.startsWith("/settings/music-cover")) {
    return settingsDetail(t, {
      actionKind: "save",
      primarySelector: ".page__header .button--primary",
      title: t(pathname.startsWith("/settings/tools") ? "nav.tools" : "nav.musicCover"),
    });
  }

  if (pathname.startsWith("/settings/logs")) {
    return settingsDetail(t, {
      actionKind: "refresh",
      primarySelector: ".logs-header__actions .button--primary",
      title: t("nav.logs"),
    });
  }

  return {
    actionKind: "save",
    primarySelector: ".page__header .button--primary",
    title: t("app.title"),
  };
}

/** Detail screens hide the tab bar. */
export function hidesMobileTabBar(chrome: MobileRouteChrome): boolean {
  return Boolean(chrome.backTo);
}
