import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { fetchLlmModels } from "../../../entities/config/repository";
import type { LlmSecondaryModel } from "../../../shared/config/generatedConfigTypes";
import { useI18n } from "../../../shared/i18n";
import { formatPlatformError } from "../../../shared/platform/errors";
import type { LlmModelOption } from "../../../shared/platform/types";
import { useToast } from "../../../shared/ui";
import { llmDefaultBaseUrls } from "../apiSettingsUtils";
import { llmProviderRequiresApiKey } from "./apiSettingsValidation";

export interface SecondaryModelCredentials {
  apiKey: string;
  baseUrl: string;
  provider: string;
}

/** How long the credentials must stay unchanged before the model list is fetched on its own. */
export const SECONDARY_MODEL_AUTO_FETCH_DELAY_MS = 800;

/** A secondary model's own provider / endpoint / key; never the main chat key. No provider: reuses main, no fetch. */
export function secondaryModelCredentials(model: LlmSecondaryModel): SecondaryModelCredentials | null {
  const provider = String(model.provider ?? "").trim();
  if (!provider) {
    return null;
  }
  return {
    apiKey: String(model.api_key ?? "").trim(),
    baseUrl: String(model.base_url ?? "").trim() || llmDefaultBaseUrls[provider] || "",
    provider,
  };
}

function credentialKey(credentials: SecondaryModelCredentials): string {
  return `${credentials.provider}\n${credentials.baseUrl}\n${credentials.apiKey}`;
}

function isComplete(credentials: SecondaryModelCredentials): boolean {
  return (
    Boolean(credentials.baseUrl) && (!llmProviderRequiresApiKey(credentials.provider) || Boolean(credentials.apiKey))
  );
}

/**
 * Fetch each secondary model's model list with its own credentials, through the same backend path as
 * the main chat "fetch models" button. A list is fetched on its own shortly after the credentials are
 * complete, and dropped as soon as the provider, endpoint or key changes.
 */
export function useSecondaryModelFetch(models: readonly LlmSecondaryModel[]) {
  const { showToast } = useToast();
  const { t } = useI18n();
  const [results, setResults] = useState<Record<string, LlmModelOption[]>>({});
  const [pending, setPending] = useState<Record<string, true>>({});
  const attempted = useRef(new Set<string>());

  const run = useCallback(
    async (credentials: SecondaryModelCredentials, announce: boolean) => {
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
        // A list fetched on its own fails quietly; the button reports the error when pressed.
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

  const autoKeys = models
    .map(secondaryModelCredentials)
    .filter((credentials): credentials is SecondaryModelCredentials => credentials !== null && isComplete(credentials))
    .map(credentialKey)
    .join("\u0000");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      for (const model of models) {
        const credentials = secondaryModelCredentials(model);
        if (credentials && isComplete(credentials) && !attempted.current.has(credentialKey(credentials))) {
          void run(credentials, false);
        }
      }
    }, SECONDARY_MODEL_AUTO_FETCH_DELAY_MS);
    return () => window.clearTimeout(timer);
    // Re-armed only when some model's complete credentials change, not on every keystroke elsewhere.
  }, [autoKeys, run]);

  const modelOptions = useCallback(
    (model: LlmSecondaryModel): LlmModelOption[] => {
      const credentials = secondaryModelCredentials(model);
      return (credentials && results[credentialKey(credentials)]) || [];
    },
    [results],
  );

  const isPending = useCallback(
    (model: LlmSecondaryModel) => {
      const credentials = secondaryModelCredentials(model);
      return Boolean(credentials && pending[credentialKey(credentials)]);
    },
    [pending],
  );

  const fetchModels = useCallback(
    async (model: LlmSecondaryModel) => {
      const credentials = secondaryModelCredentials(model);
      if (!credentials) {
        return;
      }
      if (!isComplete(credentials)) {
        showToast({ kind: "error", message: t("api.schema.llmRouting.fetchMissing"), title: t("api.llm.fetchTitle") });
        return;
      }
      await run(credentials, true);
    },
    [run, showToast, t],
  );

  return useMemo(() => ({ fetchModels, isPending, modelOptions }), [fetchModels, isPending, modelOptions]);
}
