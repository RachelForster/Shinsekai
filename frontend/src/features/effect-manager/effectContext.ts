import type { Effect } from "../../entities/config/types";
import type { AutoSavePhase } from "../../shared/hooks/useDebouncedAutoSave";
import type { BatchRunner, SectionBusyLease } from "../../shared/ui";

export interface EnsureSavedOptions {
  requireNonEmptyNameWhenSaved?: boolean;
  toastTitle?: string;
}

/** Taken when the button is tapped: a running automatic save may delay the work until another scheme is open. */
export interface EffectJob {
  draft: Effect;
  key: string;
  name: string;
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
  captureJob: () => EffectJob;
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
  /** The name that the scheme of a job has now: it may have been renamed while the job waited for its turn. */
  nameNow: (job: Pick<EffectJob, "key" | "name">) => string;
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
  /** Like `beginSectionBusy`, for work that adds or removes files: one after the other for each scheme and section. */
  beginSectionTurn: (sectionId: string) => SectionBusyLease;
  startCreatingEffect: () => void;
  syncSavedEffect: (
    effect: Effect,
    patchDraftFromEffect: (current: Effect, saved: Effect) => Effect,
    options?: { invalidate?: boolean },
  ) => void;
  updateField: <K extends keyof Effect>(name: K, value: Effect[K]) => void;
  /** What the list has when a job is sent and, together with the draft, what tells later which text was edited. */
  versionsBefore: (job: Pick<EffectJob, "draft" | "key">) => { former: Effect[]; listed: Effect };
}
