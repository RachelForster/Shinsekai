import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { configQueryKey, getAppConfig, saveApiConfig } from "../../entities/config/repository";
import type { ApiConfig } from "../../entities/config/types";
import { useDebouncedAutoSave } from "../../shared/hooks/useDebouncedAutoSave";
import { useI18n } from "../../shared/i18n";
import { getPlatformDevice } from "../../shared/platform/platform";
import { useToast } from "../../shared/ui";
import { normalizeProviderBaseUrls } from "../api-settings/apiSettingsUtils";
import { overtakenLlmEdit, savedLlmEdit, typedLlmEdit, unstoredLlmEdit, withLlmEdit, type LlmEdit } from "./llmEdit";
import { isLlmDraftComplete, isPersistedLlmConfigured, llmConfigKey } from "./onboardingUtils";

/** Every service's connection, not only that of the one in use. */
const llmRecordsKey = (config: ApiConfig) =>
  JSON.stringify([config.llm_provider, config.llm_base_urls, config.llm_api_key, config.llm_model]);

type AppConfigResult = Awaited<ReturnType<typeof getAppConfig>>;

/** What was typed and not stored yet, with the saves on their way. It outlives the step, but never its device. */
export interface LlmDraftStore {
  /** The device it is typed for. Another one has a connection of its own. */
  readonly device: string;
  readonly getEdit: () => LlmEdit | null;
  queue: Promise<unknown>;
  saving: number;
  /** The stored connection as the edit knows it. When another one is stored, that was not done here. */
  seen: ApiConfig | null;
  readonly setEdit: (edit: LlmEdit | null) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createLlmDraftStore(device = getPlatformDevice()): LlmDraftStore {
  let current: LlmEdit | null = null;
  const listeners = new Set<() => void>();
  return {
    device,
    getEdit: () => current,
    queue: Promise.resolve(),
    saving: 0,
    seen: null,
    setEdit(edit) {
      current = edit;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** The AI connection of the guide: shown as it is stored, with what is typed on top, which is saved by itself. */
export function useLlmConnectionDraft(keptStore?: LlmDraftStore) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [ownStore] = useState(() => createLlmDraftStore());
  const store = keptStore ?? ownStore;
  const configQuery = useQuery({ queryFn: getAppConfig, queryKey: configQueryKey });

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const edit = useSyncExternalStore(store.subscribe, store.getEdit);
  const storedConfig = configQuery.data?.api_config;
  const stored = useMemo(() => (storedConfig ? normalizeProviderBaseUrls(storedConfig) : null), [storedConfig]);
  const draft = useMemo(() => (stored ? withLlmEdit(stored, edit) : null), [edit, stored]);
  const storedKey = useMemo(() => llmConfigKey(stored), [stored]);
  const draftKey = useMemo(() => llmConfigKey(draft), [draft]);

  /** As of now, not as of the last time the page was drawn. */
  const getStored = useCallback((): ApiConfig | null => {
    const config = queryClient.getQueryData<AppConfigResult>(configQueryKey)?.api_config;
    return config ? normalizeProviderBaseUrls(config) : null;
  }, [queryClient]);
  const getDraft = useCallback((): ApiConfig | null => {
    const latest = getStored();
    return latest ? withLlmEdit(latest, store.getEdit()) : null;
  }, [getStored, store]);

  useLayoutEffect(() => {
    const before = store.seen;
    if (!stored || store.saving) {
      return;
    }
    store.seen = stored;
    if (before && llmRecordsKey(before) !== llmRecordsKey(stored)) {
      store.setEdit(overtakenLlmEdit(store.getEdit(), before, stored));
    }
  }, [store, stored]);

  const updateDraft = useCallback(
    (updater: (current: ApiConfig) => ApiConfig): ApiConfig | null => {
      const latest = getStored();
      if (!latest) {
        return null;
      }
      const shown = withLlmEdit(latest, store.getEdit());
      const next = typedLlmEdit(store.getEdit(), shown, updater(shown));
      // This may take back what a save on its way will store, so nothing is let go before that has answered.
      store.setEdit(store.saving ? next : unstoredLlmEdit(next, latest));
      return withLlmEdit(latest, next);
    },
    [getStored, store],
  );

  /** Changes what is stored by then, one save after the other. */
  const saveConfig = useCallback(
    (patch: (latest: ApiConfig) => ApiConfig): Promise<ApiConfig> => {
      const isOtherDevice = () => store.device !== getPlatformDevice();
      const run = async (): Promise<ApiConfig> => {
        try {
          const latest = await queryClient.ensureQueryData({ queryFn: getAppConfig, queryKey: configQueryKey });
          if (isOtherDevice()) {
            throw new Error(t("onboarding.toastFailed"));
          }
          const saved = await saveApiConfig(patch(normalizeProviderBaseUrls(latest.api_config)));
          if (queryClient.isFetching({ exact: true, queryKey: configQueryKey })) {
            // An answer that is on its way since before the save would bring back what was stored then.
            await queryClient
              .fetchQuery({ queryFn: getAppConfig, queryKey: configQueryKey, staleTime: 0 })
              .catch(() => undefined);
          }
          if (!isOtherDevice()) {
            queryClient.setQueryData<AppConfigResult>(configQueryKey, (current) =>
              current ? { ...current, api_config: saved } : current,
            );
          }
          return saved;
        } finally {
          store.saving -= 1;
          const latest = getStored();
          if (!store.saving && latest && !isOtherDevice()) {
            store.seen = latest;
            store.setEdit(unstoredLlmEdit(store.getEdit(), latest));
          }
        }
      };
      store.saving += 1;
      const chained = store.queue.then(run, run);
      store.queue = chained.catch(() => undefined);
      return chained;
    },
    [getStored, queryClient, store, t],
  );

  const showFailure = useCallback(
    (error: unknown) => {
      if (mountedRef.current) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : "",
          title: t("onboarding.toastFailed"),
        });
      }
    },
    [showToast, t],
  );

  const isDirty = Boolean(draft && stored && draftKey !== storedKey);
  const canSave = Boolean(draft && isLlmDraftComplete(draft));
  const autoSave = useDebouncedAutoSave<LlmEdit | null>({
    baselineKey: storedKey,
    buildPayload: store.getEdit,
    currentKey: draftKey,
    debounceMs: 400,
    enabled: canSave && !edit?.isOvertaken,
    onError: showFailure,
    onSave: async (typed) => saveConfig((latest) => withLlmEdit(latest, savedLlmEdit(typed))),
    resetKey: "onboarding-llm",
  });
  const autoSaveRef = useRef(autoSave);
  autoSaveRef.current = autoSave;

  /** Saves what is still open at once. Resolves to whether there is a connection to go on with. */
  const flush = useCallback(async (): Promise<boolean> => {
    const isUnstored = () => {
      const current = store.getEdit()?.isOvertaken ? null : getDraft();
      return Boolean(current && isLlmDraftComplete(current) && llmConfigKey(current) !== llmConfigKey(getStored()));
    };
    if (isUnstored()) {
      if (autoSaveRef.current.phase === "error") {
        autoSaveRef.current.retry();
      } else {
        autoSaveRef.current.flush();
      }
    }
    await store.queue;
    if (isUnstored()) {
      const typed = savedLlmEdit(store.getEdit());
      await saveConfig((latest) => withLlmEdit(latest, typed)).catch(showFailure);
    }
    return isPersistedLlmConfigured(getStored() ?? undefined);
  }, [getDraft, getStored, saveConfig, showFailure, store]);

  const flushRef = useRef(flush);
  flushRef.current = flush;
  // However the step is left, what was typed is saved, also when that takes back a save that still runs.
  useEffect(() => () => void flushRef.current(), []);

  const isOvertaken = Boolean(edit?.isOvertaken);
  return {
    autoSave,
    canSave,
    configQuery,
    draft,
    draftKey,
    flush,
    getDraft,
    isDirty,
    isOvertaken,
    saveConfig,
    stored,
    updateDraft,
  };
}
