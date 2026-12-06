import {
  DEFAULT_SPRITE_GROUP,
  LLM_PROVIDER_DOUBAO,
  LLM_PROVIDER_GROQ,
  LLM_PROVIDER_MODELSCOPE,
  LLM_PROVIDER_QWEN,
  LLM_PROVIDER_SILICONFLOW,
  LLM_PROVIDER_ZHIPU,
  TRANSPARENT_BACKGROUND_NAME,
} from "../constants";
import type { Character } from "../platform/types";
import { isSelfPersonaCharacter, isSelfPersonaName } from "../playerCharacterOptions";
import type { TranslateFn } from "./I18nProvider";

export function formatLlmProviderLabel(value: string, t: TranslateFn, fallbackLabel?: string): string {
  const clean = (value ?? "").trim();
  switch (clean) {
    case LLM_PROVIDER_DOUBAO:
      return t("domain.llmProvider.doubao");
    case LLM_PROVIDER_QWEN:
      return t("domain.llmProvider.qwen");
    case LLM_PROVIDER_SILICONFLOW:
      return t("domain.llmProvider.siliconflow");
    case LLM_PROVIDER_ZHIPU:
      return t("domain.llmProvider.zhipu");
    case LLM_PROVIDER_MODELSCOPE:
      return t("domain.llmProvider.modelscope");
    case LLM_PROVIDER_GROQ:
      return t("domain.llmProvider.groq");
    default:
      return fallbackLabel?.trim() || clean;
  }
}

export function formatT2iProviderLabel(value: string, t: TranslateFn, fallbackLabel?: string): string {
  const clean = (value ?? "").trim();
  switch (clean.toLowerCase()) {
    case "openai":
      return t("domain.t2iProvider.openai");
    case "gemini":
      return t("domain.t2iProvider.gemini");
    case "siliconflow":
      return t("domain.t2iProvider.siliconflow");
    case "doubao":
      return t("domain.t2iProvider.doubao");
    case "minimax":
      return t("domain.t2iProvider.minimax");
    default:
      return fallbackLabel?.trim() || clean;
  }
}

export function formatTtsProviderLabel(value: string, t: TranslateFn, fallbackLabel?: string): string {
  const clean = (value ?? "").trim();
  switch (clean.toLowerCase()) {
    case "openai-tts":
      return t("domain.ttsProvider.openai-tts");
    case "siliconflow-tts":
      return t("domain.ttsProvider.siliconflow-tts");
    case "qwen-tts":
      return t("domain.ttsProvider.qwen-tts");
    case "minimax-tts":
      return t("domain.ttsProvider.minimax-tts");
    case "fish-audio-cloud":
      return t("domain.ttsProvider.fish-audio-cloud");
    case "elevenlabs-tts":
      return t("domain.ttsProvider.elevenlabs-tts");
    case "cosyvoice":
      return t("domain.ttsProvider.cosyvoice");
    case "qwen3-tts-gguf":
      return t("domain.ttsProvider.qwen3-tts-gguf");
    case "genie-tts":
      return t("domain.ttsProvider.genie-tts");
    case "gpt-sovits":
      return t("domain.ttsProvider.gpt-sovits");
    case "fish-audio-gguf":
      return t("domain.ttsProvider.fish-audio-gguf");
    case "fish-audio-local":
      return t("domain.ttsProvider.fish-audio-local");
    case "index-tts":
      return t("domain.ttsProvider.index-tts");
    case "kaggle-gpt-sovits":
      return t("domain.ttsProvider.kaggle-gpt-sovits");
    case "gpt-sovits-api":
      return t("domain.ttsProvider.gpt-sovits-api");
    case "browser-speech":
      return t("domain.ttsProvider.browser-speech");
    default:
      return fallbackLabel?.trim() || clean;
  }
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
