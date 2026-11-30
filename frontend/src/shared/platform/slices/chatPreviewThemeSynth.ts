import { PlatformRequestError } from "../errors";
import { getActiveFrontendLanguage, translateRuntimeMessage } from "../../i18n/runtimeLanguage";
import {
  CHAT_THEME_SCHEMA,
  type ChatThemeAiMode,
  type ChatThemeManifest,
  type ChatThemeTokens,
  type GenerateChatThemeInput,
  type GenerateChatThemeResult,
} from "../../theme/chatTheme";
import { clampNumber, isSafeCssValue } from "../../theme/chat-theme/sanitize";
import { AI_PRESET_PATTERNS, AI_THEME_PRESETS } from "./chatThemeAiPresets";

function mergeTokens(base: ChatThemeTokens, patch: ChatThemeTokens): ChatThemeTokens {
  const next: ChatThemeTokens = { ...structuredClone(base) };
  delete (next as Record<string, unknown>).logs;
  const blocks: Array<keyof ChatThemeTokens> = [
    "global",
    "dialog",
    "name",
    "options",
    "input",
    "send",
    "toolbar",
    "typewriter",
  ];
  for (const block of blocks) {
    const patchVal = patch[block];
    if (!patchVal || typeof patchVal !== "object") {
      continue;
    }
    const baseVal = next[block];
    if (block === "options") {
      const baseOpt = (baseVal as ChatThemeTokens["options"]) ?? {};
      const patchOpt = patchVal as NonNullable<ChatThemeTokens["options"]>;
      next.options = {
        ...baseOpt,
        ...patchOpt,
        ...(baseOpt.hover || patchOpt.hover ? { hover: { ...baseOpt.hover, ...patchOpt.hover } } : {}),
        ...(baseOpt.active || patchOpt.active ? { active: { ...baseOpt.active, ...patchOpt.active } } : {}),
      };
    } else if (baseVal && typeof baseVal === "object") {
      (next as Record<string, unknown>)[block] = { ...(baseVal as object), ...(patchVal as object) };
    } else {
      (next as Record<string, unknown>)[block] = structuredClone(patchVal);
    }
  }
  return next;
}

const DISALLOWED_AI_KEYS = new Set([
  "backgroundImage",
  "backgroundSlice",
  "frameImage",
  "frameOutsetPx",
  "frameSlice",
  "frameWidthPx",
  "microphoneImage",
  "sound",
  "src",
]);

function cleanAiBlock(raw: Record<string, unknown>, isOptions = false): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (DISALLOWED_AI_KEYS.has(key)) {
      continue;
    }
    if (isOptions && (key === "hover" || key === "active") && val && typeof val === "object") {
      const nested = cleanAiBlock(val as Record<string, unknown>, false);
      if (Object.keys(nested).length) {
        out[key] = nested;
      }
      continue;
    }
    if (typeof val === "string") {
      if (isSafeCssValue(val)) {
        out[key] = val.trim();
      }
      continue;
    }
    if (typeof val === "boolean" || typeof val === "number") {
      out[key] = key === "backdropBlurPx" ? Math.round(clampNumber(val, 14, 0, 32)) : val;
    }
  }
  return out;
}

export function extractJsonObjectFromReply(text: string): Record<string, unknown> | null {
  const clean = text.trim();
  const candidates = [clean];
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(clean);
  if (fenceMatch?.[1]) {
    candidates.push(fenceMatch[1].trim());
  }
  const first = clean.indexOf("{");
  const last = clean.lastIndexOf("}");
  if (first !== -1 && last > first) {
    candidates.push(clean.slice(first, last + 1));
  }
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try next candidate.
    }
  }
  return null;
}

export function buildAiManifestFromPayload(
  payload: Record<string, unknown>,
  mode: ChatThemeAiMode,
  currentManifest?: ChatThemeManifest,
  fallbackSummary = "",
): GenerateChatThemeResult {
  const rawTokens =
    payload.tokens && typeof payload.tokens === "object" ? (payload.tokens as Record<string, unknown>) : {};
  const cleanTokens: ChatThemeTokens = {};
  for (const block of ["global", "dialog", "name", "options", "input", "send", "toolbar", "typewriter"] as const) {
    const val = rawTokens[block];
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const sanitized = cleanAiBlock(val as Record<string, unknown>, block === "options");
      if (Object.keys(sanitized).length) {
        (cleanTokens as Record<string, unknown>)[block] = sanitized;
      }
    }
  }

  const aiName =
    payload.name && typeof payload.name === "object" ? (payload.name as Record<string, string>) : undefined;
  const aiDesc =
    payload.description && typeof payload.description === "object"
      ? (payload.description as Record<string, string>)
      : undefined;

  let manifest: ChatThemeManifest;
  if (mode === "refine" && currentManifest) {
    manifest = {
      ...structuredClone(currentManifest),
      schema: CHAT_THEME_SCHEMA,
      name: { ...currentManifest.name, ...(aiName ?? {}) },
      description: aiDesc ? { ...(currentManifest.description ?? {}), ...aiDesc } : currentManifest.description,
      tokens: mergeTokens(currentManifest.tokens, cleanTokens),
    };
  } else {
    manifest = {
      schema: CHAT_THEME_SCHEMA,
      id: currentManifest?.id || "ai-studio-theme",
      name: aiName && Object.keys(aiName).length ? aiName : { zh_CN: "AI Theme", en: "AI Theme", ja: "AI Theme" },
      author: currentManifest?.author || "Shinsekai AI",
      version: currentManifest?.version || "1.0.0",
      ...(aiDesc ? { description: aiDesc } : {}),
      tokens: cleanTokens,
    };
  }
  const summary =
    typeof payload.summary === "string" && payload.summary.trim() ? payload.summary.trim() : fallbackSummary;
  return { manifest, summary };
}

export function synthesizePreviewChatTheme(input: GenerateChatThemeInput): GenerateChatThemeResult {
  const cleanPrompt = (input.prompt ?? "").trim();
  if (!cleanPrompt) {
    throw new PlatformRequestError(
      translateRuntimeMessage("error.chat_theme_ai_prompt_required"),
      400,
      "chat_theme_ai_prompt_required",
    );
  }
  const matched = AI_PRESET_PATTERNS.find((entry) => entry.pattern.test(cleanPrompt));
  const preset = AI_THEME_PRESETS[matched?.id ?? "hoshina"];
  const patchTokens = structuredClone(preset.tokens);

  if (/\u80f6\u56ca|\bpill\b/i.test(cleanPrompt) && patchTokens.input) {
    patchTokens.input.layout = "pill";
    patchTokens.input.borderRadius = "999px";
  }
  if (/\u5c45\u4e2d|\bcenter\b/i.test(cleanPrompt) && patchTokens.dialog) {
    patchTokens.dialog.textAlign = "center";
  }
  if (/\u65e0\u6846|\u5b57\u5e55|\bframeless\b|\bcinema\b/i.test(cleanPrompt) && patchTokens.dialog) {
    patchTokens.dialog.chrome = "none";
  }

  const localeNames: Record<string, string> = {
    zh_CN: translateRuntimeMessage(preset.nameKey, undefined, "zh_CN"),
    en: translateRuntimeMessage(preset.nameKey, undefined, "en"),
    ja: translateRuntimeMessage(preset.nameKey, undefined, "ja"),
  };
  const lang = getActiveFrontendLanguage();
  const summary = translateRuntimeMessage(preset.summaryKey, undefined, lang);

  if (input.mode === "refine" && input.currentManifest) {
    const manifest: ChatThemeManifest = {
      ...structuredClone(input.currentManifest),
      schema: CHAT_THEME_SCHEMA,
      tokens: mergeTokens(input.currentManifest.tokens, patchTokens),
    };
    return { manifest, summary };
  }

  return {
    manifest: {
      schema: CHAT_THEME_SCHEMA,
      id: input.currentManifest?.id || preset.slug,
      name: localeNames,
      author: input.currentManifest?.author || "Shinsekai AI",
      version: input.currentManifest?.version || "1.0.0",
      description: {
        zh_CN: translateRuntimeMessage(preset.summaryKey, undefined, "zh_CN"),
        en: translateRuntimeMessage(preset.summaryKey, undefined, "en"),
        ja: translateRuntimeMessage(preset.summaryKey, undefined, "ja"),
      },
      tokens: patchTokens,
    },
    summary,
  };
}
