import { CheckCircle2, PlugZap } from "lucide-react";

import type { LlmQuickPreset } from "../../../entities/config/llmQuickPresets";
import type { AutoSavePhase } from "../../../shared/hooks/useDebouncedAutoSave";
import { formatLlmProviderLabel, useI18n } from "../../../shared/i18n";
import type { LlmModelOption } from "../../../shared/platform/types";
import { AsyncButton, AutoSaveStatus, Select, TextInput } from "../../../shared/ui";
import { LlmQuickPresets } from "../../api-settings/LlmQuickPresets";
import { llmDefaultBaseUrls } from "../../api-settings/apiSettingsUtils";
import { useLocalGgufLlmPreset } from "../../api-settings/hooks/useLocalGgufLlmPreset";
import { EditableModelSelect } from "../../api-settings/EditableModelSelect";
import { FieldBlock } from "../OnboardingPanelLayout";
import { defaultModelPlaceholder, type ModelFieldHelp } from "../onboardingUtils";

export type { ModelFieldHelp };

interface ProviderChoice {
  label: string;
  value: string;
}

interface LlmConnectionCardProps {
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
  onApplyQuickPreset?: (preset: LlmQuickPreset) => void;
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

export function LlmConnectionCard({
  apiKey,
  autoSaveErrorMessage,
  autoSavePhase,
  availableModelOptions,
  baseUrl,
  canSave,
  isConnectionVerified,
  isDirty,
  llmConfigured,
  llmSummary,
  model,
  modelFieldHelp,
  onApiKeyBlur,
  onApiKeyChange,
  onApplyQuickPreset,
  onAutoSaveRetry,
  onBaseUrlBlur,
  onBaseUrlChange,
  onModelBlur,
  onModelChange,
  onProviderChange,
  onTestConnection,
  provider,
  providerChoices,
  requiresApiKey,
  testing,
}: LlmConnectionCardProps) {
  const { t } = useI18n();
  const showAutoSaveBadge = autoSavePhase === "pending" || autoSavePhase === "saving" || autoSavePhase === "error";
  const localGguf = useLocalGgufLlmPreset({
    activeProvider: provider,
    onApplyPreset: onApplyQuickPreset,
  });
  const apiKeyHelp = !requiresApiKey
    ? t(
        provider.trim().toLowerCase() === "ollama"
          ? "onboarding.api.apiKeyOptionalOllama"
          : "onboarding.api.apiKeyOptionalLocal",
      )
    : undefined;

  return (
    <section className="onboarding-section-card">
      <div className="onboarding-section-card__header">
        <div>
          <h3>{t("onboarding.api.llmSectionTitle")}</h3>
          <p>{t("onboarding.api.llmSectionDesc")}</p>
        </div>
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
      </div>

      {onApplyQuickPreset ? (
        <LlmQuickPresets
          activeBaseUrl={baseUrl}
          activeModel={model}
          activeProvider={provider}
          disabled={testing}
          localGguf={localGguf}
          onApplyPreset={onApplyQuickPreset}
        />
      ) : null}

      <div className="onboarding-form-grid">
        <FieldBlock label={t("onboarding.api.provider")}>
          <Select disabled={testing} onChange={(event) => onProviderChange(event.target.value)} value={provider}>
            {providerChoices.map((option) => (
              <option key={option.value} value={option.value}>
                {formatLlmProviderLabel(option.value, t, option.label)}
              </option>
            ))}
          </Select>
        </FieldBlock>

        <FieldBlock label={t("onboarding.api.baseUrl")}>
          <TextInput
            disabled={testing}
            onBlur={onBaseUrlBlur}
            onChange={(event) => onBaseUrlChange(event.target.value)}
            placeholder={llmDefaultBaseUrls[provider] || "https://api.openai.com/v1"}
            value={baseUrl}
          />
        </FieldBlock>

        <FieldBlock help={apiKeyHelp} label={t("onboarding.api.apiKey")}>
          <TextInput
            disabled={testing}
            onBlur={onApiKeyBlur}
            onChange={(event) => onApiKeyChange(event.target.value)}
            type="password"
            value={apiKey}
          />
        </FieldBlock>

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
      </div>

      <div className="onboarding-section-card__footer">
        {!canSave ? (
          <p className="onboarding-field-hint">
            {t(requiresApiKey ? "onboarding.api.missingFieldsHint" : "onboarding.api.missingFieldsHintNoKey")}
          </p>
        ) : (
          <span />
        )}
        <div className="onboarding-panel-inline-actions">
          <AsyncButton
            disabled={!canSave || testing}
            icon={<PlugZap aria-hidden size={16} />}
            loading={testing}
            onClick={onTestConnection}
            variant="primary"
          >
            {t("onboarding.actions.testConnection")}
          </AsyncButton>
        </div>
      </div>
    </section>
  );
}
