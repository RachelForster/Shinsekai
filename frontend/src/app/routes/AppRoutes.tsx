import { lazy, Suspense, useEffect } from "react";
import type { ReactNode } from "react";
import { Navigate, Route, Routes, useNavigate } from "react-router-dom";

import { isTauriDesktop, takeDesktopPluginChatWake } from "../../shared/desktop/desktopApi";
import { AppShell } from "../shell/AppShell";
import { getInitialSettingsPath } from "../../features/onboarding/onboardingState";

const MobileSettingsHub = lazy(() =>
  import("../shell/MobileSettingsHub").then(({ MobileSettingsHub }) => ({
    default: MobileSettingsHub,
  })),
);
const ApiSettingsPage = lazy(() =>
  import("../../features/api-settings/ApiSettingsPage").then(({ ApiSettingsPage }) => ({
    default: ApiSettingsPage,
  })),
);
const BackgroundManagerPage = lazy(() =>
  import("../../features/background-manager/BackgroundManagerPage").then(({ BackgroundManagerPage }) => ({
    default: BackgroundManagerPage,
  })),
);
const EffectManagerPage = lazy(() =>
  import("../../features/effect-manager/EffectManagerPage").then(({ EffectManagerPage }) => ({
    default: EffectManagerPage,
  })),
);
const CharacterEditorPage = lazy(() =>
  import("../../features/character-editor/CharacterEditorPage").then(({ CharacterEditorPage }) => ({
    default: CharacterEditorPage,
  })),
);
const ChatStagePage = lazy(() =>
  import("../../features/chat-stage/ChatStagePage").then(({ ChatStagePage }) => ({
    default: ChatStagePage,
  })),
);
const ChatThemeManagementPage = lazy(() =>
  import("../../features/chat-stage/theme/ChatThemeManagementPage").then(({ ChatThemeManagementPage }) => ({
    default: ChatThemeManagementPage,
  })),
);
const ChatThemeCustomizerPage = lazy(() =>
  import("../../features/chat-stage/theme/ChatThemeCustomizerPage").then(({ ChatThemeCustomizerPage }) => ({
    default: ChatThemeCustomizerPage,
  })),
);
const LogsPage = lazy(() =>
  import("../../features/logs/LogsPage").then(({ LogsPage }) => ({
    default: LogsPage,
  })),
);
const MusicCoverPage = lazy(() =>
  import("../../features/music-cover/MusicCoverPage").then(({ MusicCoverPage }) => ({
    default: MusicCoverPage,
  })),
);
const OnboardingPage = lazy(() =>
  import("../../features/onboarding/OnboardingPage").then(({ OnboardingPage }) => ({
    default: OnboardingPage,
  })),
);
const PluginManagerPage = lazy(() =>
  import("../../features/plugin-manager/PluginManagerPage").then(({ PluginManagerPage }) => ({
    default: PluginManagerPage,
  })),
);

const SystemSettingsPage = lazy(() =>
  import("../../features/system-settings/SystemSettingsPage").then(({ SystemSettingsPage }) => ({
    default: SystemSettingsPage,
  })),
);
const ChatWorkspacePage = lazy(() =>
  import("../../features/chat-workspace/ChatWorkspacePage").then(({ ChatWorkspacePage }) => ({
    default: ChatWorkspacePage,
  })),
);
const ToolsPage = lazy(() =>
  import("../../features/tools/ToolsPage").then(({ ToolsPage }) => ({
    default: ToolsPage,
  })),
);

function RouteLoader() {
  return <div aria-hidden className="route-loading" />;
}

function LazyRoute({ children }: { children: ReactNode }) {
  return <Suspense fallback={<RouteLoader />}>{children}</Suspense>;
}

function lazyRouteElement(children: ReactNode) {
  return <LazyRoute>{children}</LazyRoute>;
}

function chatStageRouteElement() {
  return lazyRouteElement(<ChatStagePage />);
}

function InitialSettingsRedirect() {
  return <Navigate replace to={getInitialSettingsPath()} />;
}

export function AppRoutes() {
  const navigate = useNavigate();
  useEffect(() => {
    if (!isTauriDesktop() || window.location.hash.startsWith("#/chat-stage")) return;
    let active = true;
    const check = async () => {
      const request = await takeDesktopPluginChatWake().catch(() => null);
      if (request && active) navigate("/settings/templates?pluginChat=" + encodeURIComponent(request));
    };
    const timer = window.setInterval(() => void check(), 500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [navigate]);
  return (
    <Routes>
      <Route element={<AppShell />} path="/settings">
        <Route element={<InitialSettingsRedirect />} index />
        <Route element={lazyRouteElement(<OnboardingPage />)} path="onboarding" />
        <Route element={lazyRouteElement(<ApiSettingsPage />)} path="api" />
        <Route element={lazyRouteElement(<MobileSettingsHub />)} path="more" />
        <Route element={lazyRouteElement(<CharacterEditorPage />)} path="characters" />
        <Route element={lazyRouteElement(<BackgroundManagerPage />)} path="backgrounds" />
        <Route element={lazyRouteElement(<EffectManagerPage />)} path="effects" />
        <Route element={lazyRouteElement(<ChatWorkspacePage />)} path="templates" />
        <Route element={lazyRouteElement(<PluginManagerPage />)} path="plugins" />
        <Route element={null} path="plugins/:pluginId/:pageId" />
        <Route element={lazyRouteElement(<LogsPage />)} path="logs" />
        <Route element={lazyRouteElement(<ToolsPage />)} path="tools" />
        <Route element={lazyRouteElement(<MusicCoverPage />)} path="music-cover" />
        <Route element={<Navigate replace to="/settings/templates" />} path="launch" />
        <Route element={lazyRouteElement(<SystemSettingsPage />)} path="system" />
        <Route element={<Navigate replace to="/settings/templates?mode=story" />} path="stories/new" />
        <Route element={lazyRouteElement(<ChatThemeManagementPage />)} path="system/chat-themes" />
        <Route element={lazyRouteElement(<ChatThemeCustomizerPage />)} path="system/chat-themes/customize" />
      </Route>
      <Route element={chatStageRouteElement()} path="/chat" />
      <Route element={chatStageRouteElement()} path="/chat-stage" />
      <Route element={<InitialSettingsRedirect />} path="*" />
    </Routes>
  );
}
