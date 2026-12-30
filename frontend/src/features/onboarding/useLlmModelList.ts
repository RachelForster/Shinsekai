import { useCallback, useEffect, useRef, useState } from "react";

import { fetchLlmModels } from "../../entities/config/repository";
import type { ApiConfig } from "../../entities/config/types";
import type { LlmModelOption } from "../../shared/platform/types";
import {
  activeProviderValue,
  llmAutoFetchKey,
  providerRequiresApiKey,
  updateProviderValue,
  type ModelFetchStatus,
} from "./onboardingUtils";

interface ModelList {
  /** The connection it was asked for with. It is not shown with any other. */
  key: string;
  options: LlmModelOption[];
  status: ModelFetchStatus;
}

const NO_LIST: ModelList = { key: "", options: [], status: { kind: "idle" } };

interface UseLlmModelListOptions {
  /** As it is shown. Null while the stored one is loading. */
  draft: ApiConfig | null;
  /** As of now. */
  getDraft: () => ApiConfig | null;
  /** Nothing is filled in by itself then. */
  isOvertaken: boolean;
  stored: ApiConfig | null;
  updateDraft: (updater: (current: ApiConfig) => ApiConfig) => unknown;
}

/** The models the service offers. The first one is taken when none is set yet. */
export function useLlmModelList({ draft, getDraft, isOvertaken, stored, updateDraft }: UseLlmModelListOptions) {
  const [list, setList] = useState(NO_LIST);
  const askedKeyRef = useRef<string | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const request = useCallback(async (target: ApiConfig | null) => {
    const provider = (target?.llm_provider || "").trim();
    const baseUrl = (target?.llm_base_url ?? "").trim();
    const apiKey = activeProviderValue(target?.llm_api_key, provider);
    const key = llmAutoFetchKey(target);
    if (!provider || !baseUrl || (providerRequiresApiKey(provider) && !apiKey.trim()) || key === askedKeyRef.current) {
      return;
    }
    askedKeyRef.current = key;
    setList({ key, options: [], status: { kind: "loading" } });
    const isWanted = () => mountedRef.current && askedKeyRef.current === key;
    try {
      const options = await fetchLlmModels({ apiKey, baseUrl, provider });
      if (!isWanted()) {
        return;
      }
      setList({
        key,
        options,
        status: options.length ? { count: options.length, kind: "fetched" } : { kind: "empty" },
      });
    } catch (error) {
      if (isWanted()) {
        askedKeyRef.current = null;
        setList({ key, options: [], status: { detail: error instanceof Error ? error.message : "", kind: "error" } });
      }
    }
  }, []);

  const isLoaded = Boolean(stored);
  useEffect(() => {
    if (isLoaded) {
      // A stored connection works as it is, so its models are not asked for before something is typed.
      askedKeyRef.current ??= llmAutoFetchKey(stored);
      void request(getDraft());
    }
  }, [getDraft, isLoaded, request]);

  const shown = list.key === llmAutoFetchKey(draft) ? list : NO_LIST;
  // Also when the list came while another service was looked at.
  useEffect(() => {
    const first = shown.options[0]?.id?.trim();
    const current = getDraft();
    const provider = (current?.llm_provider || "").trim();
    if (
      first &&
      !isOvertaken &&
      llmAutoFetchKey(current) === shown.key &&
      !activeProviderValue(current?.llm_model, provider).trim()
    ) {
      updateDraft((config) => ({ ...config, llm_model: updateProviderValue(config.llm_model, provider, first) }));
    }
  }, [getDraft, isOvertaken, shown, updateDraft]);

  return { modelOptions: shown.options, modelStatus: shown.status, requestModelList: request };
}
