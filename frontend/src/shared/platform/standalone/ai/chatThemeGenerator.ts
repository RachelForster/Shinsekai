import { PlatformRequestError } from "../../errors";
import { translateRuntimeMessage } from "../../../i18n/runtimeLanguage";
import type { GenerateChatThemeInput, GenerateChatThemeResult } from "../../../theme/chatTheme";
import {
  buildAiManifestFromPayload,
  extractJsonObjectFromReply,
  synthesizePreviewChatTheme,
} from "../../slices/chatPreviewThemeSynth";
import { LLM_PROVIDER_SILICONFLOW } from "../../../constants";
import type { ApiConfig, SystemConfig } from "../../slices/configTypes";
import { getLlmProviderPreset } from "./adapters/llm/presets";
import { resolveLlmAdapter } from "./adapters/registry";
import { standaloneHttpRequest } from "./httpClient";
import { createStandaloneTemplateTranslator } from "./standaloneTemplateLocales";

export async function generateStandaloneChatTheme(
  input: GenerateChatThemeInput,
  config: { api_config: ApiConfig; system_config: SystemConfig },
): Promise<GenerateChatThemeResult> {
  const cleanPrompt = (input.prompt ?? "").trim();
  if (!cleanPrompt) {
    throw new PlatformRequestError(
      translateRuntimeMessage("error.chat_theme_ai_prompt_required"),
      400,
      "chat_theme_ai_prompt_required",
    );
  }
  const provider = config.api_config.llm_provider || LLM_PROVIDER_SILICONFLOW;
  const apiKey = (config.api_config.llm_api_key?.[provider] ?? "").trim();
  if (!apiKey && provider.toLowerCase() !== "ollama") {
    return synthesizePreviewChatTheme(input);
  }

  const preset = getLlmProviderPreset(provider);
  const adapter = resolveLlmAdapter(provider);
  const tpl = createStandaloneTemplateTranslator(config.system_config.ui_language);
  const mode = input.mode === "fresh" ? "fresh" : "refine";

  const userParts: string[] = [
    tpl(mode === "refine" && input.currentManifest ? "chat_theme_design_user_refine" : "chat_theme_design_user_fresh"),
  ];
  if (mode === "refine" && input.currentManifest?.tokens) {
    const filteredTokens = { ...input.currentManifest.tokens } as Record<string, unknown>;
    delete filteredTokens.logs;
    userParts.push(JSON.stringify(filteredTokens));
  }
  userParts.push(cleanPrompt);

  const response = await adapter.complete(
    {
      provider,
      apiKey,
      baseUrl: config.api_config.llm_base_urls?.[provider] || preset.defaultBaseUrl,
      model: config.api_config.llm_model?.[provider] || preset.defaultModel,
      messages: [
        { role: "system", content: tpl("chat_theme_design_system") },
        { role: "user", content: userParts.join("\n\n") },
      ],
      maxTokens: 1800,
    },
    standaloneHttpRequest,
  );

  const parsed = extractJsonObjectFromReply(response.content);
  if (!parsed) {
    throw new PlatformRequestError(
      translateRuntimeMessage("error.chat_theme_ai_invalid_output"),
      422,
      "chat_theme_ai_invalid_output",
    );
  }
  return buildAiManifestFromPayload(parsed, mode, input.currentManifest, cleanPrompt.slice(0, 80));
}
