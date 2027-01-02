import type { Character } from "../../../entities/config/types";

export interface ImportedLorebookSummary {
  status: "imported" | "skipped_unavailable" | "skipped_empty" | "error";
  knowledgeId: string | null;
  entryCount: number;
  savedCount: number;
  duplicateCount: number;
  bound: boolean;
  reason?: string;
  error?: string;
}

export interface CharacterImportMeta {
  sourceFormat: "character_card_v1" | "character_card_v2" | "character_card_v3" | "character_card_charx" | string;
  spriteCount: number;
  lorebook?: ImportedLorebookSummary | null;
}

export type ImportedCharacter = Character & {
  import_meta?: CharacterImportMeta;
};
