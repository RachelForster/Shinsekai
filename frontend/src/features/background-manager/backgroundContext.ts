import type { Background } from "../../entities/config/types";
import type { AutoSavePhase } from "../../shared/hooks/useDebouncedAutoSave";
import type { BatchRunner, SectionBusyLease } from "../../shared/ui";

export const BACKGROUND_RESOURCES_URL = "https://shinsekai.end0rph1n.icu/resources";

export interface BackgroundSyncOptions {
  invalidate?: boolean;
  mode?: "none" | "replace" | "upsert";
}

/** What was open when slow work was started, for telling later whether it still is. */
export interface OpenBackground {
  /** The saved group as it was then; none for a New form. */
  group: Background | undefined;
  openCount: number;
}

export interface BackgroundPageContext {
  autoSaveError: string;
  autoSavePhase: AutoSavePhase;
  autoSaveRetry: () => void;
  batchDeleteBackgrounds?: BatchRunner<Background>;
  batchExportBackgrounds?: BatchRunner<Background>;
  cancelCreatingBackground: () => void;
  cancelDeleteBackground: () => void;
  cancelIdentityField: (field: "name" | "sprite_prefix") => void;
  captureOpenBackground: () => OpenBackground;
  confirmDeleteBackground: () => void;
  confirmIdentityField: (field: "name" | "sprite_prefix") => void;
  currentBackgroundName: string;
  currentDraft: Background;
  data: Background[];
  /** The groups whose delete still runs; `data` keeps them until it is done. */
  deletingNames: readonly string[];
  draftMatchesSelection: boolean;
  exportCurrentBackground: () => void;
  exportingName: string | null;
  exportPending: boolean;
  identityPending?: boolean;
  identitySavingField: "name" | "sprite_prefix" | null;
  /** Opens the imported group when it is done, unless `keepSelection` then says that something else is being edited. */
  importBackgrounds: (paths: string[], keepSelection?: () => boolean) => void;
  importPending: boolean;
  inCreateMode: boolean;
  invalidateBackgrounds: () => void;
  /** Whether the same group, or the same New form, is open as when `captureOpenBackground` was called. */
  isBackgroundOpen: (started: OpenBackground) => boolean;
  isCreating: boolean;
  isError: boolean;
  isLoading: boolean;
  isSavedBackground: boolean;
  /** The group with the text that was typed in it before it was closed, also when that is not saved yet. */
  latestBackground: (group: Background) => Background;
  liveNameError: string;
  liveSpritePrefixError: string;
  nameDirty: boolean;
  patchActiveDraft: (updater: (baseDraft: Background) => Background) => void;
  patchDraft: (updater: (current: Background) => Background) => void;
  pendingBackgroundDelete: string | null;
  queryError: unknown;
  refetchBackgrounds: () => void;
  requestDeleteBackground: () => void;
  saveBulkTags: (field: "bg_tags" | "bgm_tags", nextTags: string) => void;
  saveDraft: () => void;
  savePending: boolean;
  selected: Background | undefined;
  selectedBackgroundKey: string;
  selectedName: string;
  selectBackground: (name: string) => void;
  beginSectionBusy: (sectionId: string) => SectionBusyLease;
  setNameError: (message: string) => void;
  setSectionBusy: (sectionId: string, busy: boolean) => void;
  spritePrefixDirty: boolean;
  startCreatingBackground: () => void;
  syncSavedBackground: (
    background: Background,
    patchDraftFromBackground: (current: Background, saved: Background) => Background,
    options?: BackgroundSyncOptions,
  ) => void;
  updateField: <K extends keyof Background>(name: K, value: Background[K]) => void;
  visionAvailable: boolean;
}
