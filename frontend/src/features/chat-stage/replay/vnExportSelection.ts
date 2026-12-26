import type { ChatHistoryEntry, ChatVnExportAnchor } from "../../../shared/platform/types";

export interface VnExportSelectionSnapshot {
  expectedSessionId?: string;
  selectedEntryIds: string[];
  selectedEntryAnchors: ChatVnExportAnchor[];
  startEntryId?: string;
  endEntryId?: string;
  rangeCount: number;
}

/** Freeze the selected history rows so the VN export keeps its range while the history updates. */
export function buildVnExportSelectionSnapshot(
  rows: ReadonlyArray<{ entry: ChatHistoryEntry }>,
  sessionId?: string,
): VnExportSelectionSnapshot | null {
  if (!rows.length) return null;
  return {
    expectedSessionId: sessionId,
    selectedEntryIds: rows.map(({ entry }) => entry.id),
    selectedEntryAnchors: rows.map(({ entry }) => ({
      id: entry.id,
      role: entry.role,
      dialogId: entry.dialogId ?? "",
      text: entry.text,
    })),
    startEntryId: rows[0]?.entry.id,
    endEntryId: rows.at(-1)?.entry.id,
    rangeCount: rows.length,
  };
}
