import {
  getLlmProviderSpec,
  getT2iProviderSpec,
  getTtsProviderSpec,
  normalizeTtsProviderSlug,
} from "../config/providerSpecs";
import { DEFAULT_SPRITE_GROUP, TRANSPARENT_BACKGROUND_NAME } from "../constants";
import type { Character } from "../platform/types";
import { isSelfPersonaCharacter, isSelfPersonaName } from "../playerCharacterOptions";
import type { TranslateFn } from "./I18nProvider";

export function formatLlmProviderLabel(value: string, t: TranslateFn, fallbackLabel?: string): string {
  const clean = (value ?? "").trim();
  const labelKey = getLlmProviderSpec(clean)?.labelKey;
  return labelKey ? t(labelKey) : fallbackLabel?.trim() || clean;
}

export function formatT2iProviderLabel(value: string, t: TranslateFn, fallbackLabel?: string): string {
  const clean = (value ?? "").trim();
  const labelKey = getT2iProviderSpec(clean)?.labelKey;
  return labelKey ? t(labelKey) : fallbackLabel?.trim() || clean;
}

export function formatTtsProviderLabel(value: string, t: TranslateFn, fallbackLabel?: string): string {
  const clean = (value ?? "").trim();
  if (normalizeTtsProviderSlug(clean, "") === "none") {
    return t("ops.api.tts.noneOption");
  }
  const labelKey = getTtsProviderSpec(clean)?.labelKey;
  return labelKey ? t(labelKey) : fallbackLabel?.trim() || clean;
}

export function formatBackgroundName(value: string, t: TranslateFn): string {
  const clean = (value ?? "").trim();
  if (clean === TRANSPARENT_BACKGROUND_NAME) {
    return t("domain.background.transparent");
  }
  return clean;
}

export function formatCharacterDisplayName(
  character:
    | (Pick<Character, "name" | "display_name"> & Partial<Pick<Character, "id" | "is_builtin" | "undeletable">>)
    | string,
  t: TranslateFn,
): string {
  if (typeof character === "string") {
    const clean = character.trim();
    return isSelfPersonaName(clean) ? t("domain.character.selfPersona") : clean;
  }
  const cleanName = character.name.trim();
  if (isSelfPersonaCharacter(character) && isSelfPersonaName(cleanName)) {
    return character.display_name?.trim() || t("domain.character.selfPersona");
  }
  return character.name;
}

export function formatSpriteGroupLabel(value: string | undefined | null, t: TranslateFn): string {
  const clean = (value ?? "").trim();
  if (!clean || clean === DEFAULT_SPRITE_GROUP) {
    return t("domain.spriteGroup.default");
  }
  return clean;
}
