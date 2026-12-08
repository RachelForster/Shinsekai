import { QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, type ReactNode } from "react";

import { useCharacterCatalogSync } from "../../entities/character/useCharacterCatalogSync";
import { configQueryKey, getAppConfig } from "../../entities/config/repository";
import { usePluginLoadSync } from "../../entities/plugin/usePluginLoadSync";
import { ChatThemeProvider } from "../../features/chat-stage/theme/ChatThemeProvider";
import { queryClient } from "../../shared/async/queryClient";
import { AppStateProvider, useAppState } from "../../shared/app-state/AppState";
import { I18nProvider } from "../../shared/i18n";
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
  useCharacterCatalogSync();
  usePluginLoadSync({
    onPluginsReady: () => {
      void activeQueryClient.invalidateQueries({ exact: true, queryKey: configQueryKey });
    },
  });
  const configQuery = useQuery({ queryFn: getAppConfig, queryKey: configQueryKey });

  useEffect(() => {
    applyThemeColor(configQuery.data?.system_config?.theme_color);
  }, [configQuery.data?.system_config?.theme_color]);

  useEffect(() => {
    return onPlatformModeChange(() => {
      queryClient.clear();
      void queryClient.invalidateQueries();
    });
  }, []);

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
