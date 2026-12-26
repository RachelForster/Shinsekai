import { useCallback, useMemo, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { QueryClient } from "@tanstack/react-query";

import type { Effect } from "../../../entities/config/types";
import { effectsQueryKey, saveEffect } from "../../../entities/effect/repository";
import { isValidEffectStorageName } from "../../../shared/assets/spritePrefix";
import type { ClosedDrafts } from "../../../shared/hooks/useClosedDrafts";
import { useDebouncedAutoSave } from "../../../shared/hooks/useDebouncedAutoSave";
import { useI18n } from "../../../shared/i18n";
import { useToast } from "../../../shared/ui";
import { effectKey, serializeEffectNonIdentity, upsertCatalogEffect } from "../effectDraft";

interface EffectRenameRequest {
  effect: Effect;
  originalName: string;
  sourceKey: string;
}

interface UseEffectAutoSaveControllerOptions {
  activeEffectKeyRef: MutableRefObject<string>;
  busyResumeRevision: number;
  cancelAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  closedDrafts: ClosedDrafts<Effect>;
  data: Effect[];
  deletedEffectKeysRef: MutableRefObject<Set<string>>;
  discardAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  draft: Effect;
  identityMutation: {
    isPending: boolean;
    mutate: (variables: EffectRenameRequest) => void;
  };
  inCreateMode: boolean;
  isCreatingRef: MutableRefObject<boolean>;
  isDraftSynced: boolean;
  /** Something that is still running changes the open scheme, so it must not be saved now. */
  isOpenSchemeBusy: boolean;
  nameDirty: boolean;
  nameError: string;
  pendingEffectDelete: string | null;
  queryClient: QueryClient;
  restoreAutoSaveRef: MutableRefObject<(targetKey?: string) => void>;
  selected: Effect | undefined;
  selectedEffectKey: string;
  setDraft: Dispatch<SetStateAction<Effect>>;
  setNameError: Dispatch<SetStateAction<string>>;
  setSyncedEffectKey: Dispatch<SetStateAction<string>>;
}

/** Saves the open scheme by itself; a new name is saved only once it is confirmed. */
export function useEffectAutoSaveController({
  activeEffectKeyRef,
  busyResumeRevision,
  cancelAutoSaveRef,
  closedDrafts,
  data,
  deletedEffectKeysRef,
  discardAutoSaveRef,
  draft,
  identityMutation,
  inCreateMode,
  isCreatingRef,
  isDraftSynced,
  isOpenSchemeBusy,
  nameDirty,
  nameError,
  pendingEffectDelete,
  queryClient,
  restoreAutoSaveRef,
  selected,
  selectedEffectKey,
  setDraft,
  setNameError,
  setSyncedEffectKey,
}: UseEffectAutoSaveControllerOptions) {
  const { showToast } = useToast();
  const { t } = useI18n();

  const liveNameError = useMemo(() => {
    if (!nameDirty || !selected) {
      return nameError;
    }
    const trimmed = draft.name.trim();
    if (!trimmed) {
      return t("effect.validation.nameRequired");
    }
    if (!isValidEffectStorageName(trimmed)) {
      return t("identity.error.invalidEffectName");
    }
    const duplicate = data.some(
      (item) =>
        item !== selected &&
        (selected.id ? item.id !== selected.id : item.name !== selected.name) &&
        item.name.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    return duplicate ? t("identity.error.duplicateName", { name: trimmed }) : "";
  }, [data, draft.name, nameDirty, nameError, selected, t]);

  const baselineAutoSaveKey = useMemo(() => (selected ? serializeEffectNonIdentity(selected) : ""), [selected]);
  const currentAutoSaveKey = useMemo(() => (selected ? serializeEffectNonIdentity(draft) : ""), [draft, selected]);

  const resolveLatestSelectedEffect = useCallback((): Effect | undefined => {
    if (!selected) {
      return undefined;
    }
    const catalog = queryClient.getQueryData<Effect[]>(effectsQueryKey) ?? data;
    return (
      (selected.id ? catalog.find((item) => item.id === selected.id) : undefined) ??
      catalog.find((item) => item.name === selected.name) ??
      selected
    );
  }, [data, queryClient, selected]);

  const autoSave = useDebouncedAutoSave<{ effect: Effect; originalName: string }>({
    baselineKey: baselineAutoSaveKey,
    buildPayload: () => {
      const latestSelected = resolveLatestSelectedEffect() ?? selected!;
      return {
        effect: {
          ...latestSelected,
          ...(latestSelected.id ? { id: latestSelected.id } : {}),
          ambient_layers: draft.ambient_layers,
          ambient_tags: draft.ambient_tags,
          audio_tags: draft.audio_tags,
          color: draft.color.trim() || "#5b8def",
          image_tags: draft.image_tags,
          name: latestSelected.name,
          prompt_text: draft.prompt_text,
        },
        originalName: latestSelected.name,
      };
    },
    currentKey: currentAutoSaveKey,
    enabled: Boolean(!inCreateMode && isDraftSynced && !isOpenSchemeBusy && !pendingEffectDelete),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("effect.error.saveFallback"),
        title: t("common.saveFailed"),
      });
    },
    onSave: ({ effect, originalName }, { resetKey }) =>
      closedDrafts.trackSave(resetKey, async () => {
        const listed = () =>
          queryClient.getQueryData<Effect[]>(effectsQueryKey)?.find((item) => effectKey(item) === resetKey);
        const before = listed();
        const saved = await saveEffect(effect, originalName);
        const row = listed();
        if (
          !row &&
          (deletedEffectKeysRef.current.has(resetKey) || deletedEffectKeysRef.current.has(`name:${originalName}`))
        ) {
          return;
        }
        // Also when a job has taken over from this save: what is typed next is compared with the list.
        const next = closedDrafts.rowAfterSave(saved, before, row);
        queryClient.setQueryData<Effect[]>(effectsQueryKey, (current = []) =>
          upsertCatalogEffect(current, next, originalName),
        );
        // A list that is still on its way may be from before this save.
        if (queryClient.isFetching({ queryKey: effectsQueryKey })) {
          void queryClient.invalidateQueries({ queryKey: effectsQueryKey });
        }
        if (saved.id && !isCreatingRef.current && activeEffectKeyRef.current === resetKey) {
          activeEffectKeyRef.current = saved.id;
          setSyncedEffectKey(saved.id);
          setDraft((current) => (current.id ? current : { ...current, id: saved.id }));
        }
      }),
    opensLatestDraft: true,
    rescheduleToken: busyResumeRevision,
    resetKey: selected ? selected.id || `name:${selected.name}` : "__creating__",
  });
  cancelAutoSaveRef.current = autoSave.cancel;
  discardAutoSaveRef.current = autoSave.discardPending;
  restoreAutoSaveRef.current = autoSave.restore;

  const confirmIdentityName = useCallback(() => {
    if (!selected || identityMutation.isPending) {
      return;
    }
    if (liveNameError) {
      showToast({
        kind: "error",
        message: liveNameError,
        title: t("common.validationFailed"),
      });
      return;
    }
    autoSave.discardPending();
    const latestSelected = resolveLatestSelectedEffect() ?? selected;
    identityMutation.mutate({
      effect: {
        ...latestSelected,
        ...(latestSelected.id ? { id: latestSelected.id } : {}),
        audio_tags: draft.audio_tags,
        color: draft.color.trim() || "#5b8def",
        image_tags: draft.image_tags,
        name: draft.name.trim(),
        prompt_text: draft.prompt_text,
      },
      originalName: latestSelected.name,
      sourceKey: selectedEffectKey,
    });
  }, [
    autoSave,
    draft.audio_tags,
    draft.color,
    draft.image_tags,
    draft.name,
    draft.prompt_text,
    identityMutation,
    liveNameError,
    resolveLatestSelectedEffect,
    selected,
    selectedEffectKey,
    showToast,
    t,
  ]);

  const cancelIdentityName = useCallback(() => {
    if (!selected) {
      return;
    }
    setDraft((current) => ({ ...current, name: selected.name }));
    setNameError("");
  }, [selected, setDraft, setNameError]);

  return { autoSave, cancelIdentityName, confirmIdentityName, liveNameError };
}
