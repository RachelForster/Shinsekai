import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { useMatch } from "react-router-dom";

import { subscribePluginServiceReload } from "./pluginReload";
import "./PluginStandalonePage.css";

const PluginStandalonePage = lazy(() =>
  import("./PluginStandalonePage").then(({ PluginStandalonePage }) => ({
    default: PluginStandalonePage,
  })),
);

const MAX_KEEP_ALIVE_PLUGIN_PAGES = 6;

interface VisitedPluginPage {
  key: string;
  pageId: string;
  pluginId: string;
}

interface KeepAliveState {
  mounted: VisitedPluginPage[];
  recency: string[];
}

function safeDecodeParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function PluginStandaloneKeepAliveHost() {
  const match = useMatch("/settings/plugins/:pluginId/:pageId");
  const activeRoute = useMemo(() => {
    const rawPluginId = match?.params.pluginId ?? "";
    const rawPageId = match?.params.pageId ?? "";
    if (!rawPluginId || !rawPageId) {
      return null;
    }
    const pluginId = safeDecodeParam(rawPluginId);
    const pageId = safeDecodeParam(rawPageId);
    return {
      key: JSON.stringify([pluginId, pageId]),
      pageId,
      pluginId,
    };
  }, [match?.params.pageId, match?.params.pluginId]);

  const [reloadRevision, setReloadRevision] = useState(0);
  const [state, setState] = useState<KeepAliveState>({ mounted: [], recency: [] });

  useEffect(
    () =>
      subscribePluginServiceReload(() => {
        setState({ mounted: [], recency: [] });
        setReloadRevision((rev) => rev + 1);
      }),
    [],
  );

  useEffect(() => {
    if (!activeRoute) {
      return;
    }
    setState((prev) => {
      const exists = prev.mounted.some((entry) => entry.key === activeRoute.key);
      if (exists && prev.recency[prev.recency.length - 1] === activeRoute.key) {
        return prev;
      }
      const nextRecency = [...prev.recency.filter((key) => key !== activeRoute.key), activeRoute.key];
      // Preserve insertion order of existing DOM nodes so revisiting a cached page
      // never moves its mounted <iframe> element (which would trigger a browser reload).
      let nextMounted = exists ? prev.mounted : [...prev.mounted, activeRoute];
      if (nextMounted.length > MAX_KEEP_ALIVE_PLUGIN_PAGES) {
        const overflow = nextMounted.length - MAX_KEEP_ALIVE_PLUGIN_PAGES;
        const evicted = new Set(nextRecency.slice(0, overflow));
        nextMounted = nextMounted.filter((entry) => !evicted.has(entry.key));
        nextRecency.splice(0, overflow);
      }
      return { mounted: nextMounted, recency: nextRecency };
    });
  }, [activeRoute]);

  const renderedEntries = useMemo(() => {
    if (!activeRoute) {
      return state.mounted;
    }
    const exists = state.mounted.some((entry) => entry.key === activeRoute.key);
    if (exists) {
      return state.mounted;
    }
    if (state.mounted.length < MAX_KEEP_ALIVE_PLUGIN_PAGES) {
      return [...state.mounted, activeRoute];
    }
    const evictedKey = state.recency[0];
    return [...state.mounted.filter((entry) => entry.key !== evictedKey), activeRoute];
  }, [activeRoute, state.mounted, state.recency]);

  if (renderedEntries.length === 0) {
    return null;
  }

  return (
    <Suspense fallback={null}>
      {renderedEntries.map((entry) => {
        const isActive = activeRoute?.key === entry.key;
        return (
          <div
            data-keepalive-active={isActive ? "true" : "false"}
            data-plugin-id={entry.pluginId}
            data-plugin-page={entry.pageId}
            hidden={!isActive}
            key={`${entry.key}:${reloadRevision}`}
            style={{ display: isActive ? "contents" : "none" }}
          >
            <PluginStandalonePage pageIdOverride={entry.pageId} pluginIdOverride={entry.pluginId} />
          </div>
        );
      })}
    </Suspense>
  );
}
