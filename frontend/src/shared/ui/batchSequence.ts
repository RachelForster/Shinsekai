export interface BatchRunControl {
  /** Called after each item with the number of items tried so far. */
  onProgress: (done: number) => void;
  /** Once aborted, the run ends after the item it is on. */
  signal: AbortSignal;
}

export interface BatchSequenceResult<T> {
  succeeded: T[];
  failed: Array<{ item: T; error: unknown }>;
}

/** Runs a task for several items, one after the other. A failed item does not stop the rest. */
export async function runBatchSequence<T>(
  items: readonly T[],
  task: (item: T, index: number) => Promise<unknown>,
  control?: BatchRunControl,
): Promise<BatchSequenceResult<T>> {
  const succeeded: T[] = [];
  const failed: Array<{ item: T; error: unknown }> = [];
  for (const [index, item] of items.entries()) {
    if (control?.signal.aborted) {
      break;
    }
    try {
      await task(item, index);
      succeeded.push(item);
    } catch (error) {
      failed.push({ item, error });
    }
    control?.onProgress(succeeded.length + failed.length);
  }
  return { failed, succeeded };
}
