import { Plus, Trash2 } from "lucide-react";

import {
  featureOwner,
  LLM_ROUTED_FEATURES,
  newSecondaryModel,
  secondaryModelEffectiveProvider,
  secondaryModelsOf,
  toggleSecondaryModelFeature,
} from "../../entities/config/llmRoutingSchema";
import type { ApiConfig } from "../../entities/config/types";
import type { LlmSecondaryModel } from "../../shared/config/generatedConfigTypes";
import { llmProviderSupportsFlexFromSpec } from "../../shared/config/providerSpecs";
import type { FormOption } from "../../shared/form-schema";
import { resolveFormOptionLabel } from "../../shared/form-schema";
import { useI18n } from "../../shared/i18n";
import { Button, FieldHelpTooltip, IconButton, Select, Switch, TextInput } from "../../shared/ui";
import { LlmRouteModelControl } from "./LlmRouteModelControl";
import { useSecondaryModelFetch } from "./controllers/useSecondaryModelFetch";
import "./LlmSecondaryModelsEditor.css";

/**
 * The list of secondary models: each is filled in once and ticks the features it serves.
 * A feature ticked on one model is unavailable on the others; an unticked feature uses the main chat model.
 */
export function LlmSecondaryModelsEditor({
  disabled,
  draft,
  onChange,
  providerOptions,
}: {
  disabled: boolean;
  draft: ApiConfig;
  onChange: (models: LlmSecondaryModel[]) => void;
  /** The same providers as the main LLM selector (built-in and plugin LLMs). */
  providerOptions: ReadonlyArray<FormOption>;
}) {
  const { t } = useI18n();
  const models = secondaryModelsOf(draft);
  const fetcher = useSecondaryModelFetch(models);
  const patch = (index: number, change: Partial<LlmSecondaryModel>) =>
    onChange(models.map((model, current) => (current === index ? { ...model, ...change } : model)));
  const displayName = (model: LlmSecondaryModel, index: number) =>
    model.name.trim() || t("api.schema.llmRouting.secondaryDefaultName", { index: index + 1 });

  return (
    <div className="llm-secondary-models">
      {models.length === 0 ? (
        <p className="llm-secondary-models__empty">{t("api.schema.llmRouting.secondaryEmpty")}</p>
      ) : null}
      {models.map((model, index) => {
        const key = model.id || `index-${index}`;
        const fieldId = (name: string) => `llm-secondary-${key}-${name}`;
        const ownProvider = model.provider.trim() !== "";
        const knownProvider = !ownProvider || providerOptions.some((option) => option.value === model.provider);
        const flexSupported = llmProviderSupportsFlexFromSpec(secondaryModelEffectiveProvider(draft, model));
        return (
          <fieldset className="llm-secondary-models__card" data-secondary-model={key} disabled={disabled} key={key}>
            <legend className="llm-secondary-models__legend">{displayName(model, index)}</legend>
            <div className="llm-secondary-models__header">
              <TextInput
                aria-label={t("api.schema.llmRouting.secondaryName")}
                id={fieldId("name")}
                onChange={(event) => patch(index, { name: event.target.value })}
                placeholder={t("api.schema.llmRouting.secondaryDefaultName", { index: index + 1 })}
                value={model.name}
              />
              <IconButton
                label={t("api.schema.llmRouting.secondaryRemove", { name: displayName(model, index) })}
                onClick={() => onChange(models.filter((_, current) => current !== index))}
              >
                <Trash2 aria-hidden />
              </IconButton>
            </div>
            <div className="field-row">
              <span className="field-row__label">
                <label className="field-row__label-text" htmlFor={fieldId("provider")}>
                  {t("api.schema.llmRouting.provider")}
                </label>
                <FieldHelpTooltip id={fieldId("provider-help")} text={t("api.schema.llmRouting.providerDesc")} />
              </span>
              <span className="field-row__control">
                <Select
                  id={fieldId("provider")}
                  onChange={(event) => patch(index, { provider: event.target.value })}
                  value={model.provider}
                >
                  <option value="">{t("api.schema.llmRouting.followMain")}</option>
                  {providerOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {resolveFormOptionLabel(option, t)}
                    </option>
                  ))}
                  {knownProvider ? null : <option value={model.provider}>{model.provider}</option>}
                </Select>
              </span>
            </div>
            {ownProvider ? (
              <>
                <div className="field-row">
                  <label className="field-row__label field-row__label-text" htmlFor={fieldId("api-key")}>
                    {t("api.schema.llmRouting.apiKey")}
                  </label>
                  <span className="field-row__control">
                    <TextInput
                      autoComplete="off"
                      id={fieldId("api-key")}
                      onChange={(event) => patch(index, { api_key: event.target.value })}
                      placeholder={t("api.schema.llmRouting.apiKeyPlaceholder")}
                      type="password"
                      value={model.api_key}
                    />
                  </span>
                </div>
                <div className="field-row">
                  <label className="field-row__label field-row__label-text" htmlFor={fieldId("base-url")}>
                    {t("api.schema.llmRouting.baseUrl")}
                  </label>
                  <span className="field-row__control">
                    <TextInput
                      id={fieldId("base-url")}
                      onChange={(event) => patch(index, { base_url: event.target.value })}
                      placeholder={t("api.schema.llmRouting.baseUrlPlaceholder")}
                      type="url"
                      value={model.base_url}
                    />
                  </span>
                </div>
                <div className="field-row">
                  <label className="field-row__label field-row__label-text" htmlFor={fieldId("model")}>
                    {t("api.schema.llmRouting.model")}
                  </label>
                  <span className="field-row__control">
                    <LlmRouteModelControl
                      disabled={disabled}
                      fetchPending={fetcher.isPending(model)}
                      id={fieldId("model")}
                      onChange={(value) => patch(index, { model: value })}
                      onFetch={() => void fetcher.fetchModels(model)}
                      options={fetcher.modelOptions(model)}
                      placeholder={t("api.schema.llmRouting.modelPlaceholder")}
                      value={model.model}
                    />
                  </span>
                </div>
              </>
            ) : null}
            <div className="field-row">
              <span className="field-row__label">
                <label className="field-row__label-text" htmlFor={fieldId("flex")}>
                  {t("api.schema.llmRouting.flex")}
                </label>
                <FieldHelpTooltip id={fieldId("flex-help")} text={t("api.schema.llmRouting.flexDesc")} />
              </span>
              <span className="field-row__control">
                <Switch
                  checked={model.flex && flexSupported}
                  disabled={disabled || !flexSupported}
                  id={fieldId("flex")}
                  onChange={(event) => patch(index, { flex: event.target.checked })}
                />
                {flexSupported ? null : (
                  <span className="field-row__help">{t("api.schema.llmRouting.flexUnsupported")}</span>
                )}
              </span>
            </div>
            {model.flex && flexSupported ? (
              <div className="field-row">
                <span className="field-row__label">
                  <label className="field-row__label-text" htmlFor={fieldId("flex-fallback")}>
                    {t("api.schema.llmRouting.flexStandardFallback")}
                  </label>
                  <FieldHelpTooltip
                    id={fieldId("flex-fallback-help")}
                    text={t("api.schema.llmRouting.flexStandardFallbackDesc")}
                  />
                </span>
                <span className="field-row__control">
                  <Switch
                    checked={model.flex_standard_fallback}
                    disabled={disabled}
                    id={fieldId("flex-fallback")}
                    onChange={(event) => patch(index, { flex_standard_fallback: event.target.checked })}
                  />
                </span>
              </div>
            ) : null}
            <div
              aria-label={t("api.schema.llmRouting.secondaryFeatures")}
              className="llm-secondary-models__features"
              role="group"
            >
              <span className="llm-secondary-models__features-title">
                {t("api.schema.llmRouting.secondaryFeatures")}
              </span>
              {LLM_ROUTED_FEATURES.map((feature) => {
                const owner = featureOwner(models, feature.id, index);
                const ownerName = owner ? displayName(owner, models.indexOf(owner)) : "";
                return (
                  <label
                    className="llm-secondary-models__feature"
                    data-taken={owner ? "true" : "false"}
                    key={feature.id}
                    title={t(feature.description)}
                  >
                    <input
                      checked={(model.features ?? []).includes(feature.id)}
                      disabled={disabled || Boolean(owner)}
                      onChange={(event) =>
                        onChange(toggleSecondaryModelFeature(models, index, feature.id, event.target.checked))
                      }
                      type="checkbox"
                    />
                    <span>{t(feature.title)}</span>
                    {owner ? (
                      <span className="llm-secondary-models__feature-owner">
                        {t("api.schema.llmRouting.secondaryFeatureTaken", { name: ownerName })}
                      </span>
                    ) : null}
                  </label>
                );
              })}
            </div>
          </fieldset>
        );
      })}
      <Button
        disabled={disabled}
        icon={<Plus aria-hidden className="button__icon" />}
        onClick={() => onChange([...models, newSecondaryModel(models, "")])}
      >
        {t("api.schema.llmRouting.secondaryAdd")}
      </Button>
    </div>
  );
}
