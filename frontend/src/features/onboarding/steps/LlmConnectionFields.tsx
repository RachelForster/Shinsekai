import { CheckCircle2, PlugZap } from "lucide-react";

import type { LlmQuickPreset } from "../../../entities/config/llmQuickPresets";
import type { AutoSavePhase } from "../../../shared/hooks/useDebouncedAutoSave";
import { formatLlmProviderLabel, useI18n } from "../../../shared/i18n";
import type { LlmModelOption } from "../../../shared/platform/types";
import { AsyncButton, AutoSaveStatus, Select, TextInput } from "../../../shared/ui";
import { llmDefaultBaseUrls } from "../../api-settings/apiSettingsUtils";
import { EditableModelSelect } from "../../api-settings/EditableModelSelect";
import { FieldBlock } from "../OnboardingPanelLayout";
import { defaultModelPlaceholder, type ModelFieldHelp } from "../onboardingUtils";

interface ProviderChoice {
  label: string;
  value: string;
}

/** The connection being edited and what can be done with it, whatever the layout. */
export interface LlmConnectionProps {
  apiKey: string;
  autoSaveErrorMessage: string;
  autoSavePhase: AutoSavePhase;
  availableModelOptions: LlmModelOption[];
  baseUrl: string;
  canSave: boolean;
  isConnectionVerified: boolean;
  isDirty: boolean;
  llmConfigured: boolean;
  llmSummary: string;
  model: string;
  modelFieldHelp: ModelFieldHelp | null;
  onApiKeyBlur: () => void;
  onApiKeyChange: (value: string) => void;
  onApplyQuickPreset: (preset: LlmQuickPreset) => void;
  onAutoSaveRetry: () => void;
  onBaseUrlBlur: () => void;
  onBaseUrlChange: (value: string) => void;
  onModelBlur: () => void;
  onModelChange: (value: string) => void;
  onProviderChange: (provider: string) => void;
  onTestConnection: () => void;
  provider: string;
  providerChoices: ProviderChoice[];
  requiresApiKey: boolean;
  testing: boolean;
}

export function LlmProviderField({
  onProviderChange,
  prompt,
  provider,
  providerChoices,
  testing,
}: LlmConnectionProps & {
  /** Shown instead of a provider until one is chosen. */
  prompt?: string;
}) {
  const { t } = useI18n();
  return (
    <FieldBlock label={t("onboarding.api.provider")}>
      <Select
        disabled={testing}
        onChange={(event) => onProviderChange(event.target.value)}
        value={prompt ? "" : provider}
      >
        {prompt ? (
          <option disabled value="">
            {prompt}
          </option>
        ) : null}
        {providerChoices.map((option) => (
          <option key={option.value} value={option.value}>
            {formatLlmProviderLabel(option.value, t, option.label)}
          </option>
        ))}
      </Select>
    </FieldBlock>
  );
}

export function LlmBaseUrlField({ baseUrl, onBaseUrlBlur, onBaseUrlChange, provider, testing }: LlmConnectionProps) {
  const { t } = useI18n();
  return (
    <FieldBlock label={t("onboarding.api.baseUrl")}>
      <TextInput
        disabled={testing}
        onBlur={onBaseUrlBlur}
        onChange={(event) => onBaseUrlChange(event.target.value)}
        placeholder={llmDefaultBaseUrls[provider] || "https://api.openai.com/v1"}
        value={baseUrl}
      />
    </FieldBlock>
  );
}

export function LlmApiKeyField({ apiKey, onApiKeyBlur, onApiKeyChange, requiresApiKey, testing }: LlmConnectionProps) {
  const { t } = useI18n();
  return (
    <FieldBlock
      help={!requiresApiKey ? t("onboarding.api.apiKeyOptionalOllama") : undefined}
      label={t("onboarding.api.apiKey")}
    >
      <TextInput
        disabled={testing}
        onBlur={onApiKeyBlur}
        onChange={(event) => onApiKeyChange(event.target.value)}
        type="password"
        value={apiKey}
      />
    </FieldBlock>
  );
}

export function LlmModelField({
  availableModelOptions,
  model,
  modelFieldHelp,
  onModelBlur,
  onModelChange,
  provider,
  testing,
}: LlmConnectionProps) {
  const { t } = useI18n();
  return (
    <FieldBlock help={modelFieldHelp?.text} helpTone={modelFieldHelp?.tone} label={t("onboarding.api.model")}>
      <EditableModelSelect
        disabled={testing}
        id="onboarding-llm-model-candidates"
        onBlur={onModelBlur}
        onChange={onModelChange}
        options={availableModelOptions}
        placeholder={defaultModelPlaceholder(provider)}
        value={model}
      />
    </FieldBlock>
  );
}

/**
 * Leaving a field can put new lines above this button. So it takes the focus when it is let go, not when it is
 * pressed: otherwise it would move away under the finger and miss the press.
 */
export function LlmTestButton({
  canSave,
  onTestConnection,
  testing,
  variant,
}: Pick<LlmConnectionProps, "canSave" | "onTestConnection" | "testing"> & { variant?: "primary" }) {
  const { t } = useI18n();
  return (
    <AsyncButton
      disabled={!canSave || testing}
      icon={<PlugZap aria-hidden size={16} />}
      loading={testing}
      onClick={(event) => {
        event.currentTarget.focus();
        onTestConnection();
      }}
      onMouseDown={(event) => event.preventDefault()}
      variant={variant}
    >
      {t("onboarding.actions.testConnection")}
    </AsyncButton>
  );
}

export function LlmConnectionStatus({
  autoSaveErrorMessage,
  autoSavePhase,
  isConnectionVerified,
  isDirty,
  llmConfigured,
  llmSummary,
  onAutoSaveRetry,
}: LlmConnectionProps) {
  const { t } = useI18n();
  const showAutoSaveBadge = autoSavePhase === "pending" || autoSavePhase === "saving" || autoSavePhase === "error";
  return (
    <div className="onboarding-llm-status-group">
      {showAutoSaveBadge ? (
        <AutoSaveStatus errorMessage={autoSaveErrorMessage} onRetry={onAutoSaveRetry} phase={autoSavePhase} />
      ) : llmConfigured && !isDirty && llmSummary ? (
        <span className="onboarding-inline-status">
          <CheckCircle2 aria-hidden size={15} />
          <span>{t("onboarding.api.llmReadyStatus", { summary: llmSummary })}</span>
        </span>
      ) : null}
      {isConnectionVerified ? (
        <span className="onboarding-status-chip">{t("onboarding.api.connectionPassed")}</span>
      ) : null}
    </div>
  );
}
