import {
  buildPayloadFromSchema,
  hasSchemaErrors,
  type SchemaErrorMap,
  validatePayloadFromSchema,
} from "../../../entities/config/schema";
import type { ApiConfig, SystemConfig } from "../../../entities/config/types";
import { llmProviderRequiresApiKeyFromSpec } from "../../../shared/config/providerSpecs";
import type { FormGroupSchema } from "../../../shared/form-schema";
import type { useI18n } from "../../../shared/i18n";
import { getRuntimeTarget } from "../../../shared/platform/runtimeTarget";
import {
  activeMapValue,
  containsPathQuotes,
  effectiveVisionApiKey,
  effectiveVisionBaseUrl,
  effectiveVisionModel,
  normalizeApiAsrForSave,
  normalizeSystemAsrForSave,
  requiresTtsServerConfig,
  requiresTtsWorkPath,
  thinkingUnsupported,
  visionProviderLlmProviders,
  visionProviderRequiresApiKey,
} from "../apiSettingsUtils";
import { effectiveCloudT2iApiKey, isCloudT2iProvider, resolveT2iExtraConfig } from "../t2iSetupUtils";
import { supportsTtsWorkPath } from "../ttsProviderUtils";
import {
  cloudTtsRequiresApiKey,
  effectiveCloudTtsApiKey,
  isAllowedTtsProviderOnRestrictedRuntime,
  isManagedCloudTtsProvider,
  resolveTtsExtraConfig,
} from "../ttsSetupUtils";

export type ApiSettingsTranslate = ReturnType<typeof useI18n>["t"];

export function formatTtsBundleFailure(error: unknown, t: ApiSettingsTranslate) {
  const raw = error instanceof Error ? error.message : "";
  if (!raw.trim()) {
    return t("api.tts.bundleErrorUnknown");
  }
  const archiveMatch = raw.match(/archive saved at (.+)$/);
  const archive = archiveMatch?.[1]?.trim() ?? "";
  const clean = raw.replace(/; archive saved at .+$/, "").trim();
  let message: string;
  if (clean.startsWith("download:")) {
    message = t("api.tts.bundleErrorDownload", { detail: clean.slice("download:".length).trim() || clean });
  } else if (clean.startsWith("extract:")) {
    message = t("api.tts.bundleErrorExtract", { detail: clean.slice("extract:".length).trim() || clean });
  } else {
    message = clean;
  }
  return archive ? `${message}\n${t("api.tts.bundleErrorManual", { path: archive })}` : message;
}

export function llmProviderRequiresApiKey(provider: string) {
  return llmProviderRequiresApiKeyFromSpec(provider);
}

export interface ApiSettingsValidationResult {
  errors: SchemaErrorMap<ApiConfig>;
  errorMessage?: string;
  payload?: { api: ApiConfig; system: SystemConfig };
}

type SectionValidator = (
  draft: ApiConfig,
  nextErrors: SchemaErrorMap<ApiConfig>,
  t: ApiSettingsTranslate,
  desktopOnlyHidden?: boolean,
) => ApiSettingsValidationResult | null;

function isValidOptionalHttpUrl(rawUrl: string): boolean {
  return !rawUrl || (!containsPathQuotes(rawUrl) && /^https?:\/\/\S+$/i.test(rawUrl));
}

function validateLlmSection(
  draft: ApiConfig,
  nextErrors: SchemaErrorMap<ApiConfig>,
  t: ApiSettingsTranslate,
): ApiSettingsValidationResult | null {
  const activeApiKey = activeMapValue(draft.llm_api_key, draft.llm_provider);
  const activeModel = activeMapValue(draft.llm_model, draft.llm_provider);
  if (
    !draft.llm_provider.trim() ||
    !draft.llm_base_url.trim() ||
    (llmProviderRequiresApiKey(draft.llm_provider) && !activeApiKey.trim()) ||
    !activeModel.trim()
  ) {
    return { errors: nextErrors, errorMessage: t("api.llm.required") };
  }
  if (containsPathQuotes(draft.llm_base_url)) {
    return { errors: nextErrors, errorMessage: t("ops.api.llm.baseUrlNoQuotes") };
  }
  return null;
}

function validateVisionAndPerceptionSection(
  draft: ApiConfig,
  nextErrors: SchemaErrorMap<ApiConfig>,
  t: ApiSettingsTranslate,
): ApiSettingsValidationResult | null {
  const activeVisionBaseUrl = effectiveVisionBaseUrl(draft);
  const activeVisionApiKey = effectiveVisionApiKey(draft);
  const activeVisionModel = effectiveVisionModel(draft);
  if (
    !["auto", "moondream"].includes(draft.vision_provider.toLowerCase()) &&
    visionProviderLlmProviders[draft.vision_provider] &&
    (!activeVisionBaseUrl.trim() ||
      (visionProviderRequiresApiKey(draft.vision_provider) && !activeVisionApiKey.trim()) ||
      !activeVisionModel.trim())
  ) {
    return { errors: nextErrors, errorMessage: t("api.vision.required") };
  }
  if (containsPathQuotes(activeVisionBaseUrl)) {
    return { errors: nextErrors, errorMessage: t("api.vision.invalidBaseUrl") };
  }
  if (
    (draft.perception_enabled && !draft.perception_base_url.trim()) ||
    containsPathQuotes(draft.perception_base_url)
  ) {
    return { errors: nextErrors, errorMessage: t("api.perception.invalidBaseUrl") };
  }
  return null;
}

function validateT2iSection(
  draft: ApiConfig,
  nextErrors: SchemaErrorMap<ApiConfig>,
  t: ApiSettingsTranslate,
): ApiSettingsValidationResult | null {
  const t2iProvider = String(draft.t2i_provider || "")
    .trim()
    .toLowerCase();
  if (!isCloudT2iProvider(t2iProvider)) {
    return null;
  }
  if (!effectiveCloudT2iApiKey(draft, t2iProvider)) {
    return { errors: nextErrors, errorMessage: t("api.t2i.cloud.required") };
  }
  const cloudExtra = resolveT2iExtraConfig(draft, t2iProvider);
  const rawCloudBaseUrl = typeof cloudExtra.base_url === "string" ? cloudExtra.base_url.trim() : "";
  if (!isValidOptionalHttpUrl(rawCloudBaseUrl)) {
    return { errors: nextErrors, errorMessage: t("api.t2i.cloud.invalidBaseUrl") };
  }
  return null;
}

function validateTtsSection(
  draft: ApiConfig,
  nextErrors: SchemaErrorMap<ApiConfig>,
  t: ApiSettingsTranslate,
  desktopOnlyHidden = false,
): ApiSettingsValidationResult | null {
  if (
    desktopOnlyHidden &&
    !isAllowedTtsProviderOnRestrictedRuntime(draft.tts_provider, {
      allowBrowserSpeech: getRuntimeTarget() === "toy",
    })
  ) {
    return { errors: nextErrors, errorMessage: t("api.tts.localUnavailableOnMobile") };
  }

  if (isManagedCloudTtsProvider(draft.tts_provider)) {
    if (cloudTtsRequiresApiKey(draft, draft.tts_provider) && !effectiveCloudTtsApiKey(draft, draft.tts_provider)) {
      return { errors: nextErrors, errorMessage: t("api.tts.cloud.required") };
    }
    const ttsExtra = resolveTtsExtraConfig(draft, draft.tts_provider);
    const rawTtsBaseUrl =
      typeof ttsExtra.base_url === "string"
        ? ttsExtra.base_url.trim()
        : typeof ttsExtra.base_api_url === "string"
          ? ttsExtra.base_api_url.trim()
          : "";
    if (!isValidOptionalHttpUrl(rawTtsBaseUrl)) {
      return { errors: nextErrors, errorMessage: t("api.tts.cloud.invalidBaseUrl") };
    }
  }

  if (!requiresTtsServerConfig(draft.tts_provider)) {
    return null;
  }
  if (!draft.gpt_sovits_url.trim()) {
    return { errors: nextErrors, errorMessage: t("ops.api.tts.urlRequired") };
  }
  if (requiresTtsWorkPath(draft.tts_provider) && !draft.gpt_sovits_api_path.trim()) {
    const message = t("ops.api.tts.pathRequired");
    return { errors: { ...nextErrors, gpt_sovits_api_path: message }, errorMessage: message };
  }
  const workPathSupported = supportsTtsWorkPath(draft.tts_provider);
  if (
    containsPathQuotes(draft.gpt_sovits_url) ||
    (workPathSupported && containsPathQuotes(draft.gpt_sovits_api_path))
  ) {
    return { errors: nextErrors, errorMessage: t("ops.api.tts.noQuotes") };
  }
  return null;
}

const SECTION_VALIDATORS: readonly SectionValidator[] = [
  validateLlmSection,
  validateVisionAndPerceptionSection,
  validateT2iSection,
  validateTtsSection,
];

export function validateAndBuildApiSettingsPayload({
  apiSchema,
  desktopOnlyHidden = false,
  draft,
  systemDraft,
  t,
}: {
  apiSchema: Array<FormGroupSchema<ApiConfig>>;
  desktopOnlyHidden?: boolean;
  draft: ApiConfig;
  systemDraft: SystemConfig;
  t: ApiSettingsTranslate;
}): ApiSettingsValidationResult {
  const nextErrors = validatePayloadFromSchema(apiSchema, draft, t);
  if (hasSchemaErrors(nextErrors)) {
    return { errors: nextErrors, errorMessage: t("common.fixInvalidFields") };
  }

  for (const validateSection of SECTION_VALIDATORS) {
    const failure = validateSection(draft, nextErrors, t, desktopOnlyHidden);
    if (failure) {
      return failure;
    }
  }

  let nextConfig: ApiConfig = {
    ...draft,
    ...buildPayloadFromSchema(apiSchema, draft),
  };
  if (requiresTtsServerConfig(nextConfig.tts_provider) && !supportsTtsWorkPath(nextConfig.tts_provider)) {
    nextConfig = {
      ...nextConfig,
      gpt_sovits_api_path: "",
    };
  }
  const nextSystem = normalizeSystemAsrForSave(systemDraft);
  nextConfig = normalizeApiAsrForSave(nextConfig, nextSystem);
  const activeModel = activeMapValue(draft.llm_model, draft.llm_provider);
  if (thinkingUnsupported(activeModel)) {
    nextConfig.llm_extra_configs = {
      ...nextConfig.llm_extra_configs,
      [nextConfig.llm_provider]: {
        ...(nextConfig.llm_extra_configs?.[nextConfig.llm_provider] ?? {}),
        thinking_enabled: false,
      },
    };
  }
  return { errors: nextErrors, payload: { api: nextConfig, system: nextSystem } };
}
