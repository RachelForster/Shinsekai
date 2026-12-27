import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useMatch, useNavigate, useSearchParams } from "react-router-dom";

import { FeatureHighlightsPrompt } from "../../features/release-highlights/FeatureHighlightsPrompt";
import { CHAT_SETUP_STEP_PARAM } from "../../features/chat-workspace/useChatSetupSteps";
import { CharacterTalkLauncher } from "../../features/character-talk/CharacterTalkLauncher";
import { P2pConnectionBanner } from "../../features/runtime-mode/P2pConnectionBanner";
import { useI18n, type MessageKey } from "../../shared/i18n";
import { PluginStandaloneKeepAliveHost } from "../../features/plugin-manager/PluginStandaloneKeepAliveHost";
import {
  isDesktopOnlyFeaturesHidden,
  isStandaloneRuntimeActive,
  RUNTIME_MODE_CHANGE_EVENT,
} from "../../shared/platform/runtimeTarget";
import type { AppShellOutletContext } from "../../shared/hooks/useAppShellOutletContext";
import { useIsPhoneViewport } from "../../shared/hooks/useIsPhoneViewport";
import { MobileBottomNav } from "./MobileBottomNav";
import { hidesMobileTabBar, isMobileAssetsPath, resolveMobileRouteChrome } from "./mobileRouteChrome";
import { MobileTopAppBar } from "./MobileTopAppBar";
import { SidebarNav } from "./SidebarNav";
import { StartupUpdatePrompt, type StartupUpdatePromptState } from "./StartupUpdatePrompt";
import { useRoutedPageScroll } from "./useRoutedPageScroll";
import { PAGE_SECTION_PARAM, useSectionParamScroll } from "./useSectionParamScroll";

const AgentDrawer = lazy(() =>
  import("../../features/agent/AgentDrawer").then(({ AgentDrawer }) => ({
    default: AgentDrawer,
  })),
);

interface MobileSubnavSchema {
  ariaLabelKey: MessageKey;
  items: ReadonlyArray<{
    end: boolean;
    labelKey: MessageKey;
    to: string;
  }>;
}

interface AssistantLocationState {
  /** The assistant is a step of its own in the history: going back closes it and stays on the page below. */
  assistantOpen?: boolean;
}

/** The three kinds of asset behind the phone's Assets tab. */
const ASSETS_SUBNAV: MobileSubnavSchema = {
  ariaLabelKey: "nav.subnav.assetsAria",
  items: [
    { end: false, labelKey: "nav.subnav.backgrounds", to: "/settings/backgrounds" },
    { end: false, labelKey: "nav.subnav.effects", to: "/settings/effects" },
    { end: true, labelKey: "nav.subnav.chatThemes", to: "/settings/system/chat-themes" },
  ],
};

/** The segment shows on the first screen of each asset kind, not once an item or the customizer is open. */
function resolveMobileSubnav(pathname: string, detailScreen: boolean) {
  if (isMobileAssetsPath(pathname) && !detailScreen) {
    return ASSETS_SUBNAV;
  }
  return null;
}

function DrawerFallback() {
  return <div aria-hidden className="agent-drawer-fallback" />;
}

export function AppShell() {
  const { t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const isPluginStandaloneRoute = Boolean(useMatch("/settings/plugins/:pluginId/:pageId"));
  const isSettingsHub = Boolean(useMatch("/settings/more"));
  const outletRef = useRef<HTMLElement | null>(null);
  const mobileChrome = useMemo(
    () => resolveMobileRouteChrome(location.pathname, params, t),
    [location.pathname, params, t],
  );
  const mobileSubnav = resolveMobileSubnav(location.pathname, Boolean(mobileChrome.backTo));
  const [standalone, setStandalone] = useState(() => isDesktopOnlyFeaturesHidden());
  /** Without a host nobody is there to answer in the small window. */
  const [hasHost, setHasHost] = useState(() => !isStandaloneRuntimeActive());
  const assistantOpen = Boolean((location.state as AssistantLocationState | null)?.assistantOpen);
  /** Once opened it stays, out of sight, with its drafts. */
  const [assistantMounted, setAssistantMounted] = useState(false);
  const [startupUpdateState, setStartupUpdateState] = useState<StartupUpdatePromptState>({
    checkComplete: false,
    open: false,
  });

  useEffect(() => {
    const updateStandalone = () => {
      setStandalone(isDesktopOnlyFeaturesHidden());
      setHasHost(!isStandaloneRuntimeActive());
    };
    window.addEventListener(RUNTIME_MODE_CHANGE_EVENT, updateStandalone);
    window.addEventListener("storage", updateStandalone);
    return () => {
      window.removeEventListener(RUNTIME_MODE_CHANGE_EVENT, updateStandalone);
      window.removeEventListener("storage", updateStandalone);
    };
  }, []);

  const parentPathname = mobileChrome.backTo?.split("?")[0];
  useRoutedPageScroll(
    outletRef,
    {
      key: parentPathname
        ? `${location.pathname}?${CHAT_SETUP_STEP_PARAM}=${params.get(CHAT_SETUP_STEP_PARAM) ?? ""}`
        : location.pathname,
      parentPathname,
      pathname: location.pathname,
    },
    useIsPhoneViewport(),
  );
  useSectionParamScroll(outletRef, params.get(PAGE_SECTION_PARAM), `${location.pathname}${location.search}`);

  /** Set until the step to or from the assistant is on the screen: a double tap takes one step, not two. */
  const assistantStepRef = useRef(false);
  useEffect(() => {
    assistantStepRef.current = false;
    if (assistantOpen) {
      setAssistantMounted(true);
    }
  }, [assistantOpen, location]);
  const { pathname, search } = location;
  const openAssistant = useCallback(() => {
    if (!assistantStepRef.current) {
      assistantStepRef.current = true;
      navigate({ pathname, search }, { state: { assistantOpen: true } satisfies AssistantLocationState });
    }
  }, [navigate, pathname, search]);
  const closeAssistant = useCallback(() => {
    if (!assistantStepRef.current) {
      assistantStepRef.current = true;
      navigate(-1);
    }
  }, [navigate]);
  const outletContext = useMemo<AppShellOutletContext>(() => ({ openAssistant }), [openAssistant]);

  return (
    <div
      className="app-shell"
      data-mobile-tab-bar={hidesMobileTabBar(mobileChrome) ? "hidden" : "shown"}
      data-standalone={standalone ? "true" : "false"}
    >
      <SidebarNav>{hasHost ? <CharacterTalkLauncher /> : null}</SidebarNav>
      <MobileTopAppBar
        chrome={mobileChrome}
        outletRef={outletRef}
        routeKey={`${location.pathname}${location.search}`}
      />
      <main
        className={isPluginStandaloneRoute ? "content-outlet content-outlet--fullbleed" : "content-outlet"}
        ref={outletRef}
      >
        {mobileSubnav ? (
          <nav aria-label={t(mobileSubnav.ariaLabelKey)} className="mobile-subnav">
            {mobileSubnav.items.map((item) => (
              <NavLink className="mobile-subnav__item" end={item.end} key={item.to} to={item.to}>
                {t(item.labelKey)}
              </NavLink>
            ))}
          </nav>
        ) : null}
        {/* The Settings tab starts with the same news on its own card. */}
        {isSettingsHub ? null : <P2pConnectionBanner />}
        <Outlet context={outletContext} />
        <PluginStandaloneKeepAliveHost />
      </main>
      <MobileBottomNav />
      {assistantMounted ? (
        <Suspense fallback={<DrawerFallback />}>
          <AgentDrawer onClose={closeAssistant} open={assistantOpen} />
        </Suspense>
      ) : null}
      <StartupUpdatePrompt onStateChange={setStartupUpdateState} />
      <FeatureHighlightsPrompt enabled={startupUpdateState.checkComplete && !startupUpdateState.open} />
    </div>
  );
}
