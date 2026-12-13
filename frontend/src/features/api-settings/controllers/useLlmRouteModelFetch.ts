import { useCallback, useMemo, useState } from "react";

import { LLM_ROUTED_FEATURES, type LlmRoutedFeature } from "../../../entities/config/llmRoutingSchema";
import { fetchLlmModels } from "../../../entities/config/repository";
import type { ApiConfig } from "../../../entities/config/types";
import { useI18n } from "../../../shared/i18n";
import { formatPlatformError } from "../../../shared/platform/errors";
import type { LlmModelOption } from "../../../shared/platform/types";
import { useToast } from "../../../shared/ui";
import { llmDefaultBaseUrls } from "../apiSettingsUtils";
import { llmProviderRequiresApiKey } from "./apiSettingsValidation";

export interface LlmRouteCredentials {
  apiKey: string;
  baseUrl: string;
  provider: string;
}

/** A slot's own provider / endpoint / key; never the main chat key. Empty provider: follows main, no fetch. */
export function llmRouteCredentials(draft: ApiConfig, feature: LlmRoutedFeature): LlmRouteCredentials | null {
  const field = (suffix: string) => String(draft[`llm_route_${feature}_${suffix}` as keyof ApiConfig] ?? "").trim();
  const provider = field("provider");
  if (!provider) {
    return null;
  }
  return { apiKey: field("api_key"), baseUrl: field("base_url") || llmDefaultBaseUrls[provider] || "", provider };
}

function credentialKey(credentials: LlmRouteCredentials): string {
  return `${credentials.provider}\n${credentials.baseUrl}\n${credentials.apiKey}`;
}

/** Return the routed feature whose model field is `name`, if any. */
export function llmRouteModelFeature(name: string): LlmRoutedFeature | undefined {
  return LLM_ROUTED_FEATURES.find((feature) => name === `llm_route_${feature}_model`);
}

/**
 * Fetch each model slot's model list with that slot's own credentials, through the same
 * backend path as the main chat "fetch models" button. Results are dropped as soon as the
 * slot's provider, endpoint or key changes.
 */
export function useLlmRouteModelFetch(draft: ApiConfig) {
  const { showToast } = useToast();
  const { t } = useI18n();
  const [results, setResults] = useState<Partial<Record<LlmRoutedFeature, { key: string; options: LlmModelOption[] }>>>(
    {},
  );
  const [pending, setPending] = useState<Partial<Record<LlmRoutedFeature, string>>>({});

  const modelOptions = useCallback(
    (feature: LlmRoutedFeature): LlmModelOption[] => {
      const credentials = llmRouteCredentials(draft, feature);
      const result = results[feature];
      return credentials && result?.key === credentialKey(credentials) ? result.options : [];
    },
    [draft, results],
  );

  const isPending = useCallback(
    (feature: LlmRoutedFeature) => {
      const credentials = llmRouteCredentials(draft, feature);
      return Boolean(credentials && pending[feature] === credentialKey(credentials));
    },
    [draft, pending],
  );

  const fetchModels = useCallback(
    async (feature: LlmRoutedFeature) => {
      const credentials = llmRouteCredentials(draft, feature);
      if (!credentials) {
        return;
      }
      if (!credentials.baseUrl || (llmProviderRequiresApiKey(credentials.provider) && !credentials.apiKey)) {
        showToast({ kind: "error", message: t("api.schema.llmRouting.fetchMissing"), title: t("api.llm.fetchTitle") });
        return;
      }
      const key = credentialKey(credentials);
      setPending((current) => ({ ...current, [feature]: key }));
      try {
        const options = await fetchLlmModels(credentials);
        setResults((current) => ({ ...current, [feature]: { key, options } }));
        if (!options.length) {
          showToast({ kind: "error", message: t("api.llm.fetchEmpty"), title: t("api.llm.fetchTitle") });
        } else {
          showToast({
            kind: "success",
            message: t("api.llm.fetchDone", { count: options.length }),
            title: t("api.llm.fetchTitle"),
          });
        }
      } catch (error) {
        showToast({
          kind: "error",
          message: formatPlatformError(error, t) || t("api.llm.fetchFailed"),
          title: t("api.llm.fetchTitle"),
        });
      } finally {
        setPending((current) => {
          const next = { ...current };
          if (next[feature] === key) {
            delete next[feature];
          }
          return next;
        });
      }
    },
    [draft, showToast, t],
  );

  return useMemo(() => ({ fetchModels, isPending, modelOptions }), [fetchModels, isPending, modelOptions]);
}
