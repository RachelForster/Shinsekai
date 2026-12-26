import type { ApiConfig, SystemConfig } from "../../entities/config/types";
import {
  activeProviderValue,
  formatConfiguredTtsProviderLabel,
  isPersistedLlmConfigured,
  providerRequiresApiKey,
} from "../../features/onboarding/onboardingUtils";
import { getAsrProviderSpec, getT2iProviderSpec } from "../../shared/config/providerSpecs";
import type { MessageKey } from "../../shared/i18n";
import { formatLlmProviderLabel, formatT2iProviderLabel } from "../../shared/i18n/domainLabels";

type Translate = (key: MessageKey) => string;

/** What one AI service row says at its right edge, and whether it needs the user's attention. */
export interface ServiceStatus {
  attention: boolean;
  text: string;
}

export interface MobileServiceStatuses {
  asr: ServiceStatus;
  llm: ServiceStatus;
  t2i: ServiceStatus;
  tts: ServiceStatus;
}

function named(text: string): ServiceStatus {
  return { attention: false, text };
}

/** One short status per AI service, read from the saved settings. */
export function resolveMobileServiceStatuses(
  api: ApiConfig | undefined,
  system: SystemConfig | undefined,
  t: Translate,
): MobileServiceStatuses {
  const unset: ServiceStatus = { attention: false, text: t("settingsHub.status.unset") };
  if (!api) {
    return { asr: unset, llm: unset, t2i: unset, tts: unset };
  }

  const llmProvider = (api.llm_provider || "").trim();
  let llm = unset;
  if (isPersistedLlmConfigured(api)) {
    llm = named(formatLlmProviderLabel(llmProvider, t));
  } else if (
    llmProvider &&
    providerRequiresApiKey(llmProvider) &&
    !activeProviderValue(api.llm_api_key, llmProvider).trim()
  ) {
    llm = { attention: true, text: t("settingsHub.status.missingKey") };
  }

  const ttsLabel = formatConfiguredTtsProviderLabel(api);
  const asrLabel = getAsrProviderSpec(system?.asr_provider)?.label;
  const t2iProvider = (api.t2i_provider || "").trim();

  return {
    asr: asrLabel ? named(asrLabel) : unset,
    llm,
    t2i: t2iProvider ? named(formatT2iProviderLabel(t2iProvider, t, getT2iProviderSpec(t2iProvider)?.label)) : unset,
    tts: ttsLabel ? named(ttsLabel) : unset,
  };
}
