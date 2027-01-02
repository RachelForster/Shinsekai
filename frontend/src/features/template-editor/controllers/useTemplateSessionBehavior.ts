import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { listPluginSessionBehaviors, pluginSessionBehaviorsQueryKey } from "../../../entities/plugin/repository";
import { useI18n } from "../../../shared/i18n";
import type { PluginSessionBehaviorContribution } from "../../../shared/platform/types";
import { pluginConfigInitialValues } from "../../../shared/plugin/pluginConfigSchema";
import { localizeSessionBehavior } from "../../../shared/plugin/pluginI18n";
import { resolveTemplateSetup } from "../setupSpec";

function seedBehaviorConfig(match?: PluginSessionBehaviorContribution): Record<string, unknown> {
  if (!match) {
    return {};
  }
  const rawDefaults = pluginConfigInitialValues({
    schema: match.setup?.configSchema,
    values: match.defaultConfig,
  });
  const merged: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawDefaults)) {
    if (value !== undefined) {
      merged[key] = value;
    }
  }
  for (const [key, value] of Object.entries(match.defaultConfig ?? {})) {
    merged[key] = value;
  }
  return merged;
}

export function useTemplateSessionBehavior(initialBehaviorId = "") {
  const { language } = useI18n();
  const normalizedInitialId = initialBehaviorId.trim();
  const sessionBehaviorsQuery = useQuery({
    queryFn: listPluginSessionBehaviors,
    queryKey: pluginSessionBehaviorsQueryKey,
    retry: false,
  });
  const rawBehaviors = sessionBehaviorsQuery.data ?? [];
  const sessionBehaviors = useMemo(
    () => rawBehaviors.map((item) => localizeSessionBehavior(item, language)),
    [language, rawBehaviors],
  );
  const [behaviorId, setBehaviorId] = useState(normalizedInitialId);
  const [behaviorConfig, setBehaviorConfig] = useState<Record<string, unknown>>({});
  const seededRef = useRef("");
  const sessionBehaviorsRef = useRef(sessionBehaviors);
  sessionBehaviorsRef.current = sessionBehaviors;

  const activeBehavior = useMemo(
    () => (behaviorId ? sessionBehaviors.find((item) => item.behaviorId === behaviorId) : undefined),
    [behaviorId, sessionBehaviors],
  );
  const setup = useMemo(() => resolveTemplateSetup(activeBehavior), [activeBehavior]);

  useEffect(() => {
    if (!behaviorId) {
      seededRef.current = "";
      return;
    }
    if (seededRef.current === behaviorId) {
      return;
    }
    const match = activeBehavior;
    if (!match) {
      return;
    }
    seededRef.current = behaviorId;
    const defaults = seedBehaviorConfig(match);
    setBehaviorConfig((current) => (Object.keys(current).length > 0 ? { ...defaults, ...current } : defaults));
  }, [activeBehavior, behaviorId]);

  const selectBehaviorId = useCallback(
    (nextId: string) => {
      const normalizedId = nextId.trim();
      setBehaviorId(normalizedId);
      if (!normalizedId) {
        seededRef.current = "";
        setBehaviorConfig({});
        return;
      }
      const match = sessionBehaviors.find((item) => item.behaviorId === normalizedId);
      seededRef.current = normalizedId;
      setBehaviorConfig(seedBehaviorConfig(match));
    },
    [sessionBehaviors],
  );

  const restoreBehavior = useCallback((nextId: string, nextConfig: Record<string, unknown>) => {
    const normalizedId = nextId.trim();
    const sameSeededBehavior = Boolean(normalizedId) && seededRef.current === normalizedId;
    setBehaviorId(normalizedId);
    if (!normalizedId) {
      seededRef.current = "";
      setBehaviorConfig({});
      return;
    }
    const match = sessionBehaviorsRef.current.find((item) => item.behaviorId === normalizedId);
    if (!match) {
      seededRef.current = "";
      setBehaviorConfig((current) =>
        Object.keys(nextConfig).length > 0 ? { ...nextConfig } : sameSeededBehavior ? current : {},
      );
      return;
    }
    const defaults = seedBehaviorConfig(match);
    seededRef.current = normalizedId;
    setBehaviorConfig((current) => {
      if (Object.keys(nextConfig).length > 0) {
        return { ...defaults, ...nextConfig };
      }
      if (sameSeededBehavior && Object.keys(current).length > 0) {
        return { ...defaults, ...current };
      }
      return defaults;
    });
  }, []);

  return {
    activeBehavior,
    behaviorConfig,
    behaviorId,
    restoreBehavior,
    selectBehaviorId,
    sessionBehaviors,
    setBehaviorConfig,
    setBehaviorId,
    setup,
  };
}
