import { QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, type ReactNode } from "react";

import { useCharacterCatalogSync } from "../../entities/character/useCharacterCatalogSync";
import { configQueryKey, getAppConfig } from "../../entities/config/repository";
import type { AppConfig } from "../../entities/config/types";
import { usePluginLoadSync } from "../../entities/plugin/usePluginLoadSync";
import { ChatThemeProvider } from "../../features/chat-stage/theme/ChatThemeProvider";
import { queryClient } from "../../shared/async/queryClient";
import { AppStateProvider, useAppState, useOptionalAppState } from "../../shared/app-state/AppState";
import { I18nProvider, normalizeFrontendLanguage } from "../../shared/i18n";
import { onPlatformModeChange } from "../../shared/platform/platform";
import { p2pConnectionManager } from "../../shared/platform/p2pConnectionManager";
import { applyThemeColor } from "../../shared/theme/appTheme";
import { ToastProvider } from "../../shared/ui";

function AppI18nProvider({ children }: { children: ReactNode }) {
  const { state } = useAppState();

  return <I18nProvider language={state.language}>{children}</I18nProvider>;
}

export function AppRuntimeProviders({ children }: { children: ReactNode }) {
  const activeQueryClient = useQueryClient();
  const mountedRef = useRef(true);
  const platformModeGenerationRef = useRef(0);
  const configRefreshSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshPluginConfigCapabilities = useCallback(() => {
    const cached = activeQueryClient.getQueryData<AppConfig>(configQueryKey);
    const generation = platformModeGenerationRef.current;
    if (!cached) {
      void activeQueryClient.cancelQueries({ exact: true, queryKey: configQueryKey }).then(() => {
        if (!mountedRef.current || platformModeGenerationRef.current !== generation) {
          return;
        }
        void activeQueryClient.invalidateQueries({ exact: true, queryKey: configQueryKey });
      });
      return;
    }
    const seq = ++configRefreshSeqRef.current;
    void getAppConfig()
      .then((latest) => {
        if (
          !mountedRef.current ||
          platformModeGenerationRef.current !== generation ||
          configRefreshSeqRef.current !== seq
        ) {
          return;
        }
        activeQueryClient.setQueryData<AppConfig>(configQueryKey, (current) => {
          if (!current) {
            return latest;
          }
          return {
            ...current,
            ...(latest.adapter_catalog !== undefined ? { adapter_catalog: latest.adapter_catalog } : {}),
            ...(latest.vision_available !== undefined ? { vision_available: latest.vision_available } : {}),
          };
        });
      })
      .catch(() => undefined);
  }, [activeQueryClient]);

  useCharacterCatalogSync();
  usePluginLoadSync({
    onPluginsReady: refreshPluginConfigCapabilities,
  });
  const configQuery = useQuery({ queryFn: getAppConfig, queryKey: configQueryKey });

  const appState = useOptionalAppState();
  const currentLanguage = appState?.state.language;
  const dispatchLanguage = appState?.dispatch;

  useEffect(() => {
    const uiLanguage = configQuery.data?.system_config?.ui_language;
    if (!uiLanguage || !dispatchLanguage) {
      return;
    }
    const normalized = normalizeFrontendLanguage(uiLanguage);
    if (currentLanguage === normalized) {
      return;
    }
    dispatchLanguage({ language: normalized, type: "setLanguage" });
  }, [configQuery.data?.system_config?.ui_language, currentLanguage, dispatchLanguage]);

  useEffect(() => {
    applyThemeColor(configQuery.data?.system_config?.theme_color);
  }, [configQuery.data?.system_config?.theme_color]);

  useEffect(() => {
    return onPlatformModeChange(() => {
      platformModeGenerationRef.current += 1;
      // Reset, not clear(): clear() cuts the open page off from the cache, and it would keep showing the
      // previous backend's sessions until the user leaves the page and comes back.
      activeQueryClient.getMutationCache().clear();
      void activeQueryClient.resetQueries();
    });
  }, [activeQueryClient]);

  useEffect(() => {
    void p2pConnectionManager.initAutoConnect();
  }, []);

  return (
    <ToastProvider>
      <ChatThemeProvider>{children}</ChatThemeProvider>
    </ToastProvider>
  );
}

export function AppRootProviders({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <AppStateProvider>
        <AppI18nProvider>{children}</AppI18nProvider>
      </AppStateProvider>
    </QueryClientProvider>
  );
}

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <AppRootProviders>
      <AppRuntimeProviders>{children}</AppRuntimeProviders>
    </AppRootProviders>
  );
}
