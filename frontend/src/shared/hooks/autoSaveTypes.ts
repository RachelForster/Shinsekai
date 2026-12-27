export type AutoSavePhase = "idle" | "pending" | "saving" | "saved" | "error";

export interface AutoSaveContext {
  isSuperseded: () => boolean;
  resetKey: string;
}

export interface UseDebouncedAutoSaveOptions<TPayload> {
  baselineKey: string;
  buildPayload: () => TPayload;
  currentKey: string;
  debounceMs?: number;
  enabled: boolean;
  onError?: (error: unknown, context: AutoSaveContext) => void;
  onSave: (payload: TPayload, context: AutoSaveContext) => Promise<unknown>;
  /** The page opens an item with what was typed in it last, also when the save of that is still on its way. */
  opensLatestDraft?: boolean;
  rescheduleToken?: number;
  resetKey: string;
  validate?: (payload: TPayload) => string | null;
}

/** A save that is running. It is superseded once its key has moved on to a newer generation. */
export interface RunningAutoSave {
  compositeKey: string;
  generation: number;
}

/** The draft of the open item as it was opened. */
export interface OpenedDraft {
  clean: boolean;
  currentKey: string;
  edited: boolean;
}

export interface PendingAutoSave<TPayload> {
  compositeKey: string;
  onError?: (error: unknown, context: AutoSaveContext) => void;
  onSave: (payload: TPayload, context: AutoSaveContext) => Promise<unknown>;
  payload: TPayload;
  resetKey: string;
  useCapturedPayload?: boolean;
}
