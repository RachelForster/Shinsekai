import {
  LLM_PROVIDER_SPECS,
  T2I_PROVIDER_SPECS,
  TTS_PROVIDER_SPECS,
  isCloudTtsSlug,
  isManagedCloudTtsSlug,
  isMobileAllowedTtsSlug,
  isServerConfigTtsSlug,
} from "../../shared/config/providerSpecs";
import type { FormOption } from "../../shared/form-schema";

export const llmProviderOptions: readonly FormOption[] = LLM_PROVIDER_SPECS.map((spec) =>
  spec.labelKey ? { labelKey: spec.labelKey, value: spec.id } : { label: spec.label ?? spec.id, value: spec.id },
);

export const llmDefaultBaseUrls: Record<string, string> = Object.fromEntries(
  LLM_PROVIDER_SPECS.map((spec) => [spec.id, spec.defaultBaseUrl]),
);

export const CLOUD_T2I_PROVIDERS: readonly string[] = T2I_PROVIDER_SPECS.filter((spec) => spec.kind === "cloud").map(
  (spec) => spec.id,
);

export const CLOUD_T2I_LLM_PROVIDER_MAP: Record<string, string> = Object.fromEntries(
  T2I_PROVIDER_SPECS.filter((spec) => spec.kind === "cloud" && spec.llmProvider).map((spec) => [
    spec.id,
    spec.llmProvider,
  ]),
);

export const t2iProviderOptions: readonly FormOption[] = T2I_PROVIDER_SPECS.map((spec) =>
  spec.labelKey ? { labelKey: spec.labelKey, value: spec.id } : { label: spec.label ?? spec.id, value: spec.id },
);

export const MANAGED_CLOUD_TTS_PROVIDERS: readonly string[] = TTS_PROVIDER_SPECS.filter(
  (spec) => spec.transportKind === "managed_cloud",
).map((spec) => spec.id);

export const CLOUD_TTS_PROVIDERS: readonly string[] = TTS_PROVIDER_SPECS.filter(
  (spec) =>
    spec.transportKind === "managed_cloud" ||
    spec.transportKind === "legacy_cloud" ||
    spec.transportKind === "browser_cloud",
).map((spec) => spec.id);

export const CLOUD_TTS_LLM_PROVIDER_MAP: Record<string, string> = Object.fromEntries(
  TTS_PROVIDER_SPECS.filter(
    (spec) =>
      (spec.transportKind === "managed_cloud" || spec.transportKind === "legacy_cloud") && Boolean(spec.llmProvider),
  ).map((spec) => [spec.id, spec.llmProvider]),
);

export const LOCAL_SERVER_TTS_PROVIDERS: readonly string[] = TTS_PROVIDER_SPECS.filter(
  (spec) => spec.transportKind === "local_server",
).map((spec) => spec.id);

export const REMOTE_SERVER_TTS_PROVIDERS: readonly string[] = TTS_PROVIDER_SPECS.filter(
  (spec) => spec.transportKind === "remote_server",
).map((spec) => spec.id);

export const OPTIONAL_PATH_TTS_PROVIDERS: readonly string[] = TTS_PROVIDER_SPECS.filter(
  (spec) => spec.transportKind === "optional_path_server",
).map((spec) => spec.id);

export const SERVER_CONFIG_TTS_PROVIDERS: readonly string[] = TTS_PROVIDER_SPECS.filter(
  (spec) =>
    spec.transportKind === "local_server" ||
    spec.transportKind === "remote_server" ||
    spec.transportKind === "optional_path_server",
).map((spec) => spec.id);

export const LOCAL_TTS_PROVIDERS: readonly string[] = [
  ...SERVER_CONFIG_TTS_PROVIDERS,
  ...TTS_PROVIDER_SPECS.filter((spec) => spec.transportKind === "local_legacy").map((spec) => spec.id),
];

export function isCloudTtsProviderSlug(provider: string | undefined | null): boolean {
  const clean = String(provider || "")
    .trim()
    .toLowerCase();
  return isCloudTtsSlug(clean);
}

export function isManagedCloudTtsProviderSlug(provider: string | undefined | null): boolean {
  const clean = String(provider || "")
    .trim()
    .toLowerCase();
  return isManagedCloudTtsSlug(clean);
}

export function isMobileAllowedTtsProviderSlug(provider: string | undefined | null): boolean {
  return isMobileAllowedTtsSlug(provider);
}

export function isServerConfigTtsProviderSlug(provider: string | undefined | null): boolean {
  const clean = String(provider || "")
    .trim()
    .toLowerCase();
  return isServerConfigTtsSlug(clean);
}

export const ttsProviderOptions: readonly FormOption[] = TTS_PROVIDER_SPECS.filter((spec) => spec.inSelectOptions).map(
  (spec) => ({
    labelKey: spec.labelKey,
    value: spec.id,
  }),
);

export function withCurrentOption(options: Array<{ label: string; value: string }>, currentValue: string) {
  const cleanValue = String(currentValue || "").trim();
  if (!cleanValue || options.some((option) => option.value === cleanValue)) {
    return options;
  }
  return [...options, { label: cleanValue, value: cleanValue }];
}
