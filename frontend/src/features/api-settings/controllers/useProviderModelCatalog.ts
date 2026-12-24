import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { fetchLlmModels } from "../../../entities/config/repository";
import type { ApiConfig } from "../../../entities/config/types";
import { getLlmProviderSpec } from "../../../shared/config/providerSpecs";
import { useI18n } from "../../../shared/i18n";
import { formatPlatformError } from "../../../shared/platform/errors";
import type { LlmModelOption } from "../../../shared/platform/types";
import { useToast } from "../../../shared/ui";
import { activeMapValue, mergeModelOptions, providerBaseUrl } from "../apiSettingsUtils";
import { llmProviderRequiresApiKey } from "./apiSettingsValidation";

export interface ProviderCredentials {
  apiKey: string;
  baseUrl: string;
  provider: string;
}

/** How long a selected provider's credentials stay unchanged before auto-fetching its models. */
export const PROVIDER_CATALOG_AUTO_FETCH_DELAY_MS = 600;

export function resolveProviderCredentials(draft: ApiConfig, provider: string): ProviderCredentials | null {
  const clean = String(provider ?? "").trim();
  if (!clean) {
    return null;
  }
  return {
    apiKey: activeMapValue(draft.llm_api_key, clean).trim(),
    baseUrl: providerBaseUrl(draft, clean).trim(),
    provider: clean,
  };
}

function credentialKey(credentials: ProviderCredentials): string {
  return `${credentials.provider}\n${credentials.baseUrl}\n${credentials.apiKey}`;
}

function isComplete(credentials: ProviderCredentials): boolean {
  return (
    Boolean(credentials.baseUrl) && (!llmProviderRequiresApiKey(credentials.provider) || Boolean(credentials.apiKey))
  );
}

/**
 * Fetches and caches available model options per configured provider using `draft`'s saved
 * credentials (`llm_api_key`, `llm_base_urls`), deduplicating across features that share a provider.
 */
export function useProviderModelCatalog(draft: ApiConfig, activeProviders: readonly string[]) {
  const { showToast } = useToast();
  const { t } = useI18n();
  const [results, setResults] = useState<Record<string, LlmModelOption[]>>({});
  const [pending, setPending] = useState<Record<string, true>>({});
  const attempted = useRef(new Set<string>());

  const run = useCallback(
    async (credentials: ProviderCredentials, announce: boolean) => {
      const key = credentialKey(credentials);
      attempted.current.add(key);
      setPending((current) => ({ ...current, [key]: true }));
      try {
        const options = await fetchLlmModels(credentials);
        setResults((current) => ({ ...current, [key]: options }));
        if (!announce) {
          return;
        }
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
        if (announce) {
          showToast({
            kind: "error",
            message: formatPlatformError(error, t) || t("api.llm.fetchFailed"),
            title: t("api.llm.fetchTitle"),
          });
        }
      } finally {
        setPending((current) => {
          const next = { ...current };
          delete next[key];
          return next;
        });
      }
    },
    [showToast, t],
  );

  const uniqueProviders = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const raw of activeProviders) {
      const clean = String(raw ?? "").trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        list.push(clean);
      }
    }
    return list;
  }, [activeProviders]);

  const autoKeys = uniqueProviders
    .map((provider) => resolveProviderCredentials(draft, provider))
    .filter((credentials): credentials is ProviderCredentials => credentials !== null && isComplete(credentials))
    .map(credentialKey)
    .join("\u0000");

  useEffect(() => {
    if (!autoKeys) {
      return;
    }
    const timer = window.setTimeout(() => {
      for (const provider of uniqueProviders) {
        const credentials = resolveProviderCredentials(draft, provider);
        if (credentials && isComplete(credentials) && !attempted.current.has(credentialKey(credentials))) {
          void run(credentials, false);
        }
      }
    }, PROVIDER_CATALOG_AUTO_FETCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [autoKeys, run]);

  const modelOptions = useCallback(
    (provider: string, currentValue = ""): LlmModelOption[] => {
      const credentials = resolveProviderCredentials(draft, provider);
      const fetched = (credentials && results[credentialKey(credentials)]) || [];
      const spec = getLlmProviderSpec(provider);
      const specDefaults: LlmModelOption[] = (spec?.defaultModels ?? []).map((id) => ({ id, tags: [] }));
      const savedModel = activeMapValue(draft.llm_model, provider).trim();
      const extra: LlmModelOption[] = [];
      if (savedModel) extra.push({ id: savedModel, tags: [] });
      if (currentValue.trim()) extra.push({ id: currentValue.trim(), tags: [] });
      return mergeModelOptions(fetched, specDefaults, extra);
    },
    [draft, results],
  );

  const isPending = useCallback(
    (provider: string) => {
      const credentials = resolveProviderCredentials(draft, provider);
      return Boolean(credentials && pending[credentialKey(credentials)]);
    },
    [draft, pending],
  );

  const fetchModels = useCallback(
    async (provider: string) => {
      const credentials = resolveProviderCredentials(draft, provider);
      if (!credentials) {
        return;
      }
      if (!isComplete(credentials)) {
        showToast({
          kind: "error",
          message: t("api.schema.llmRouting.fetchMissing"),
          title: t("api.llm.fetchTitle"),
        });
        return;
      }
      await run(credentials, true);
    },
    [draft, run, showToast, t],
  );

  return useMemo(() => ({ fetchModels, isPending, modelOptions }), [fetchModels, isPending, modelOptions]);
}
