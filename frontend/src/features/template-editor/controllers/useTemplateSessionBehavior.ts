import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { listPluginSessionBehaviors, pluginSessionBehaviorsQueryKey } from "../../../entities/plugin/repository";
import { useI18n } from "../../../shared/i18n";
import { localizeSessionBehavior } from "../../../shared/plugin/pluginI18n";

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

  useEffect(() => {
    if (!behaviorId) {
      seededRef.current = "";
      return;
    }
    if (seededRef.current === behaviorId || Object.keys(behaviorConfig).length > 0) {
      return;
    }
    const match = sessionBehaviors.find((item) => item.behaviorId === behaviorId);
    if (!match) {
      return;
    }
    seededRef.current = behaviorId;
    setBehaviorConfig({ ...match.defaultConfig });
  }, [behaviorConfig, behaviorId, sessionBehaviors]);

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
      setBehaviorConfig(match ? { ...match.defaultConfig } : {});
    },
    [sessionBehaviors],
  );

  return {
    behaviorConfig,
    behaviorId,
    selectBehaviorId,
    sessionBehaviors,
    setBehaviorConfig,
    setBehaviorId,
  };
}
