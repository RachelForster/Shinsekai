import type { Effect } from "../../entities/config/types";
import type { AutoSavePhase } from "../../shared/hooks/useDebouncedAutoSave";
import type { BatchRunner, SectionBusyLease } from "../../shared/ui";

export interface EnsureSavedOptions {
  requireNonEmptyNameWhenSaved?: boolean;
  toastTitle?: string;
}

export interface EffectPageContext {
  autoSaveError: string;
  autoSavePhase: AutoSavePhase;
  autoSaveRetry: () => void;
  batchDeleteEffects?: BatchRunner<Effect>;
  batchExportEffects?: BatchRunner<Effect>;
  cancelCreatingEffect: () => void;
  cancelDeleteEffect: () => void;
  cancelIdentityName: () => void;
  confirmDeleteEffect: () => void;
  confirmIdentityName: () => void;
  currentEffectName: string;
  data: Effect[];
  /** The schemes whose delete still runs; `data` keeps them until it is done. */
  deletingNames: readonly string[];
  draft: Effect;
  ensureSavedForAction: (onReady: () => void, options?: EnsureSavedOptions) => void;
  exportCurrentEffect: () => void;
  exportingName: string | null;
  exportPending: boolean;
  identityPending: boolean;
  /** Opens the imported scheme when it is done, unless `keepSelection` then says that something else is being edited. */
  importEffects: (paths: string[], keepSelection?: () => boolean) => void;
  importPending: boolean;
  inCreateMode: boolean;
  invalidateEffects: () => void;
  isCreating: boolean;
  isError: boolean;
  isLoading: boolean;
  liveNameError: string;
  nameDirty: boolean;
  patchDraft: (updater: (current: Effect) => Effect) => void;
  pendingEffectDelete: string | null;
  queryError: unknown;
  refetchEffects: () => void;
  requestDeleteEffect: () => void;
  saveDraft: () => void;
  savePending: boolean;
  selectedEffectKey: string;
  selectedName: string;
  selectEffect: (name: string) => void;
  beginSectionBusy: (sectionId: string) => SectionBusyLease;
  startCreatingEffect: () => void;
  syncSavedEffect: (
    effect: Effect,
    patchDraftFromEffect: (current: Effect, saved: Effect) => Effect,
    options?: { invalidate?: boolean },
  ) => void;
  updateField: <K extends keyof Effect>(name: K, value: Effect[K]) => void;
}
