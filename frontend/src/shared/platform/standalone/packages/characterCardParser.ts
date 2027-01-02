import { PlatformRequestError } from "../../errors";
import {
  isLorebookPayload,
  parseLorebookPayload,
  substituteCardMacros,
  type ParsedLorebook,
} from "../../slices/lorebookParser";
import { isRecord } from "./pngChunkReader";

export interface CardAssetSpec {
  type: string;
  uri: string;
  name: string;
  ext: string;
}

export interface ParsedCard {
  sourceFormat: string;
  name: string;
  nickname: string;
  description: string;
  personality: string;
  scenario: string;
  firstMes: string;
  alternateGreetings: string[];
  mesExample: string;
  systemPrompt: string;
  postHistoryInstructions: string;
  assets: CardAssetSpec[];
  characterBook: ParsedLorebook | null;
}

export const SPRITE_ASSET_TYPES = new Set(["icon", "emotion", "expression", "sprite"]);

const CARD_SIGNAL_KEYS = new Set([
  "description",
  "personality",
  "first_mes",
  "scenario",
  "mes_example",
  "system_prompt",
  "post_history_instructions",
  "alternate_greetings",
  "group_only_greetings",
  "char_persona",
  "char_greeting",
  "world_scenario",
  "example_dialogue",
]);

export function parseCardDict(raw: unknown, fallbackName: string, sourceHint: string, filename: string): ParsedCard {
  if (!isRecord(raw)) {
    throw new PlatformRequestError(
      `Character card JSON must be an object: ${filename}`,
      400,
      "character_card_invalid_payload",
      { filename },
    );
  }
  const spec = String(raw.spec ?? "").trim();
  const specLower = spec.toLowerCase();
  if (isLorebookPayload(raw) && specLower !== "chara_card_v2" && specLower !== "chara_card_v3") {
    throw new PlatformRequestError(
      `Payload is a Lorebook, not a Character Card: ${filename}`,
      400,
      "character_card_invalid_payload",
      { filename },
    );
  }
  if (raw.data !== undefined && !isRecord(raw.data)) {
    throw new PlatformRequestError(
      `Character card 'data' must be an object: ${filename}`,
      400,
      "character_card_invalid_payload",
      { filename },
    );
  }
  const merged: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k !== "data" && k !== "spec" && k !== "spec_version") merged[k] = v;
  }
  if (isRecord(raw.data)) {
    for (const [k, v] of Object.entries(raw.data)) {
      if (v != null || !(k in merged)) merged[k] = v;
    }
  }
  const isExplicit = specLower === "chara_card_v2" || specLower === "chara_card_v3";
  const rawName = String(merged.name ?? merged.char_name ?? "").trim();
  if (!isExplicit && !(rawName && Object.keys(merged).some((k) => CARD_SIGNAL_KEYS.has(k)))) {
    throw new PlatformRequestError(
      `Unrecognized character card payload: ${filename}`,
      400,
      "character_card_invalid_payload",
      { filename },
    );
  }
  const name = rawName || fallbackName.trim() || "Character";
  const rawBook = merged.character_book;
  const characterBook =
    isRecord(rawBook) && isLorebookPayload(rawBook) ? parseLorebookPayload(rawBook, `${name} Lorebook`) : null;
  const assets: CardAssetSpec[] = Array.isArray(merged.assets)
    ? merged.assets
        .filter(isRecord)
        .map((a) => ({
          type: String(a.type ?? "")
            .trim()
            .toLowerCase(),
          uri: String(a.uri ?? "").trim(),
          name: String(a.name ?? "").trim(),
          ext: String(a.ext ?? "")
            .trim()
            .replace(/^\./, "")
            .toLowerCase(),
        }))
        .filter((a) => Boolean(a.uri))
    : [];
  const toStrings = (val: unknown) =>
    Array.isArray(val) ? val.map((x) => String(x ?? "").trim()).filter(Boolean) : [];
  const sourceFormat =
    sourceHint === "charx"
      ? "character_card_charx"
      : specLower === "chara_card_v3"
        ? "character_card_v3"
        : specLower === "chara_card_v2"
          ? "character_card_v2"
          : "character_card_v1";
  return {
    sourceFormat,
    name,
    nickname: String(merged.nickname ?? "").trim(),
    description: String(merged.description ?? "").trim(),
    personality: String(merged.personality ?? merged.char_persona ?? "").trim(),
    scenario: String(merged.scenario ?? merged.world_scenario ?? "").trim(),
    firstMes: String(merged.first_mes ?? merged.char_greeting ?? "").trim(),
    alternateGreetings: toStrings(merged.alternate_greetings),
    mesExample: String(merged.mes_example ?? merged.example_dialogue ?? "").trim(),
    systemPrompt: String(merged.system_prompt ?? "").trim(),
    postHistoryInstructions: String(merged.post_history_instructions ?? "").trim(),
    assets,
    characterBook,
  };
}

export function buildCardSetting(card: ParsedCard, charName: string): string {
  const s = (v: string) => substituteCardMacros(v, charName).trim();
  const blocks: string[] = [];
  if (card.nickname && card.nickname.toLowerCase() !== charName.toLowerCase()) {
    blocks.push(`## Nickname\n${s(card.nickname)}`);
  }
  if (card.description) blocks.push(`## Description\n${s(card.description)}`);
  if (card.personality) blocks.push(`## Personality\n${s(card.personality)}`);
  if (card.scenario) blocks.push(`## Scenario\n${s(card.scenario)}`);
  if (card.systemPrompt) blocks.push(`## System Prompt\n${s(card.systemPrompt)}`);
  if (card.mesExample) blocks.push(`## Example Dialogue\n${s(card.mesExample)}`);
  if (card.firstMes) blocks.push(`## Opening Message\n${s(card.firstMes)}`);
  if (card.alternateGreetings.length > 0) {
    blocks.push(`## Alternate Greetings\n${card.alternateGreetings.map((g, i) => `${i + 1}. ${s(g)}`).join("\n\n")}`);
  }
  if (card.postHistoryInstructions) blocks.push(`## Post-History Instructions\n${s(card.postHistoryInstructions)}`);
  return blocks.join("\n\n");
}

export function buildCardBrief(card: ParsedCard, charName: string): string {
  const source = card.personality || card.description || card.scenario || card.firstMes;
  if (!source) return "";
  const lines = substituteCardMacros(source, charName)
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const first = lines[0]?.replace(/\s+/g, " ") ?? "";
  return first.length <= 200 ? first : `${first.slice(0, 197).trimEnd()}...`;
}
