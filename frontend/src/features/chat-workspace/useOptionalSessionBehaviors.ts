import { useEffect, useMemo, useState } from "react";

import { listPluginSessionBehaviors } from "../../entities/plugin/repository";
import { useI18n } from "../../shared/i18n";
import type { PluginSessionBehaviorContribution } from "../../shared/platform/types";
import { localizeSessionBehavior } from "../../shared/plugin/pluginI18n";

export function useOptionalSessionBehaviors(): PluginSessionBehaviorContribution[] {
  const { language } = useI18n();
  const [behaviors, setBehaviors] = useState<PluginSessionBehaviorContribution[]>([]);

  useEffect(() => {
    if (typeof listPluginSessionBehaviors !== "function") {
      return;
    }
    let cancelled = false;
    void Promise.resolve(listPluginSessionBehaviors())
      .then((items) => {
        if (!cancelled && Array.isArray(items)) {
          setBehaviors(items);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setBehaviors([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return useMemo(() => behaviors.map((item) => localizeSessionBehavior(item, language)), [behaviors, language]);
}
