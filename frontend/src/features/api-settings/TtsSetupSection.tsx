import { useEffect, useMemo, useRef, useState } from "react";
import { Cloud, DownloadCloud, Monitor, Sparkles, VolumeX, type LucideIcon } from "lucide-react";

import { defaultAdapterExtraValue, type SchemaErrorMap } from "../../entities/config/schema";
import type { AdapterCatalog, AdapterExtraFieldSchema, ApiConfig } from "../../entities/config/types";
import { getTtsProviderSpec } from "../../shared/config/providerSpecs";
import { formatLlmProviderLabel, isMessageKey, useI18n } from "../../shared/i18n";
import type { Character } from "../../shared/platform/types";
import { Button, FieldHelpTooltip, FilePicker, Select, Switch, TextInput } from "../../shared/ui";
import { AdapterExtraForm } from "./AdapterExtraForm";
import { hasAdapterSchema } from "./apiSettingsUtils";
import { TtsCharacterVoiceMapField } from "./TtsCharacterVoiceMapField";
import { hasTtsModelList, TtsModelField } from "./TtsModelField";
import { buildCharacterVoiceOptions, splitCharacterVoiceMapSchema } from "./ttsCharacterVoiceMap";
import {
  normalizeTtsProvider,
  requiresTtsServerConfig,
  supportsTtsWorkPath,
  switchTtsProvider,
  ttsSharedServerFieldCopy,
  updateLocalTtsUrl,
  updateLocalTtsWorkPath,
} from "./ttsProviderUtils";
import {
  applyTtsSetupMode,
  cloudTtsRequiresApiKey,
  effectiveCloudTtsApiKey,
  inferTtsSetupMode,
  isManagedCloudTtsProvider,
  splitCloudTtsSchema,
  splitLocalTtsSchema,
  ttsInheritedLlmProvider,
  ttsProviderSelectOptionsForMode,
  type TtsSetupMode,
} from "./ttsSetupUtils";
import "./TtsSetupSection.css";

interface TtsSetupSectionProps {
  bundleDownloadPending?: boolean;
  catalog: AdapterCatalog | undefined;
  characters?: Character[];
  desktopOnlyHidden: boolean;
  disabled: boolean;
  draft: ApiConfig;
  errors: SchemaErrorMap<ApiConfig>;
  extraSchema: Record<string, AdapterExtraFieldSchema>;
  extraValues: Record<string, unknown>;
  id?: string;
  installedTtsBundlePath?: string;
  onAdapterExtraChange: (key: string, value: unknown) => void;
  onChange: (draft: ApiConfig) => void;
  onOpenBundleDialog?: () => void;
}

const modeIcons = {
  cloud: Cloud,
  local: Monitor,
  off: VolumeX,
} satisfies Record<TtsSetupMode, LucideIcon>;

function patchTts(draft: ApiConfig, patch: Partial<ApiConfig>): ApiConfig {
  return { ...draft, ...patch };
}

export function TtsSetupSection({
  bundleDownloadPending = false,
  catalog,
  characters = [],
  desktopOnlyHidden,
  disabled,
  draft,
  errors,
  extraSchema,
  extraValues,
  id,
  installedTtsBundlePath = "",
  onAdapterExtraChange,
  onChange,
  onOpenBundleDialog,
}: TtsSetupSectionProps) {
  const { t } = useI18n();
  const inferredMode = inferTtsSetupMode(draft);
  const [mode, setSelectedMode] = useState<TtsSetupMode>(inferredMode);
  const prevInferredModeRef = useRef<TtsSetupMode>(inferredMode);
  const lastLocalProviderRef = useRef<string>(inferredMode === "local" ? normalizeTtsProvider(draft.tts_provider) : "");

  useEffect(() => {
    if (inferredMode === "local") {
      lastLocalProviderRef.current = normalizeTtsProvider(draft.tts_provider);
    }
    if (prevInferredModeRef.current !== inferredMode) {
      prevInferredModeRef.current = inferredMode;
      setSelectedMode(inferredMode);
    }
  }, [draft.tts_provider, inferredMode]);

  const normalizedProvider = normalizeTtsProvider(draft.tts_provider);
  const isCloud = mode === "cloud";
  const isLocal = mode === "local";
  const providerSpec = getTtsProviderSpec(normalizedProvider);
  const isKaggle = normalizedProvider === "kaggle-gpt-sovits";
  const usesServerConfig = requiresTtsServerConfig(normalizedProvider);
  const workPathSupported = supportsTtsWorkPath(normalizedProvider);
  const showServerUrlControls = (isLocal && !desktopOnlyHidden) || (isCloud && usesServerConfig);

  const cloudProviderOptions = ttsProviderSelectOptionsForMode(catalog, "cloud", normalizedProvider, t);
  const localProviderOptions = ttsProviderSelectOptionsForMode(catalog, "local", normalizedProvider, t);
  const visibleProviderOptions = isCloud ? cloudProviderOptions : localProviderOptions;

  const { primarySchema: cloudPrimarySchema, advancedSchema: cloudAdvancedSchema } = splitCloudTtsSchema(extraSchema);
  const { primarySchema: localPrimarySchema, advancedSchema: localAdvancedSchema } = splitLocalTtsSchema(extraSchema);
  const primaryExtraSchema = isCloud && !usesServerConfig ? cloudPrimarySchema : localPrimarySchema;
  const advancedExtraSchema = isCloud && !usesServerConfig ? cloudAdvancedSchema : localAdvancedSchema;
  const voiceOptions = providerSpec?.voiceIds?.map((value) => {
    const key = extraSchema.voice?.choiceLabelKeys?.[value];
    return { value, label: key && isMessageKey(key) ? t(key) : value };
  });
  const characterOptions = useMemo(() => buildCharacterVoiceOptions(characters), [characters]);
  const { regularSchema: regularPrimarySchema, voiceMapFields: primaryVoiceMapFields } = useMemo(
    () => splitCharacterVoiceMapSchema(primaryExtraSchema),
    [primaryExtraSchema],
  );
  const { regularSchema: regularAdvancedSchema, voiceMapFields: advancedVoiceMapFields } = useMemo(
    () => splitCharacterVoiceMapSchema(advancedExtraSchema),
    [advancedExtraSchema],
  );

  // Each field's default under the saved values, so a condition on a field never saved (most often
  // the model) sees the value the adapter uses.
  const formValues = useMemo(() => {
    const defaults: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(extraSchema)) {
      defaults[key] = defaultAdapterExtraValue(field);
    }
    return { ...defaults, ...extraValues };
  }, [extraSchema, extraValues]);
  const modelListSchema = isCloud && hasTtsModelList(normalizedProvider) ? regularPrimarySchema.model : undefined;

  const isManagedCloud = isManagedCloudTtsProvider(normalizedProvider);
  const inheritedLlmProvider = ttsInheritedLlmProvider(normalizedProvider);
  const inheritedLlmDisplay = inheritedLlmProvider ? formatLlmProviderLabel(inheritedLlmProvider, t) : "";
  const explicitCloudKey = typeof extraValues.api_key === "string" ? extraValues.api_key.trim() : "";
  const reuseLlmKey = extraValues.reuse_llm_key !== false;
  const effectiveCloudConfig = {
    llm_api_key: draft.llm_api_key,
    llm_base_url: draft.llm_base_url,
    llm_base_urls: draft.llm_base_urls,
    llm_provider: draft.llm_provider,
    tts_extra_configs: {
      ...(draft.tts_extra_configs ?? {}),
      [normalizedProvider]: extraValues,
    },
  };
  const effectiveCloudKey = isCloud ? effectiveCloudTtsApiKey(effectiveCloudConfig, normalizedProvider) : "";
  const requiresCloudKey = isCloud && cloudTtsRequiresApiKey(effectiveCloudConfig, normalizedProvider);
  const reusingLlm = Boolean(isCloud && !explicitCloudKey && reuseLlmKey && inheritedLlmProvider && effectiveCloudKey);
  const missingCloudKey = Boolean(requiresCloudKey && isManagedCloud && !effectiveCloudKey);

  const serverFieldCopy = ttsSharedServerFieldCopy(normalizedProvider, t);

  const setMode = (nextMode: TtsSetupMode) => {
    setSelectedMode(nextMode);
    onChange(applyTtsSetupMode(draft, nextMode, installedTtsBundlePath, lastLocalProviderRef.current));
  };

  const modeChoices: Array<{ description: string; label: string; mode: TtsSetupMode }> = [
    { description: t("api.tts.modeOffHint"), label: t("api.tts.modeOff"), mode: "off" },
    { description: t("api.tts.modeCloudHint"), label: t("api.tts.modeCloud"), mode: "cloud" },
    ...(desktopOnlyHidden
      ? []
      : [{ description: t("api.tts.modeLocalHint"), label: t("api.tts.modeLocal"), mode: "local" as const }]),
  ];

  const showSentenceSplitControls = mode === "cloud" || (mode === "local" && !desktopOnlyHidden);

  return (
    <section className="section tts-setup page-section-anchor" id={id}>
      <div className="section__header">
        <div>
          <h2 className="section__title">{t("api.tts.title")}</h2>
          <p className="section__description">
            {t(desktopOnlyHidden ? "api.tts.mobileDescription" : "api.tts.description")}
          </p>
        </div>
      </div>

      <div className={`tts-setup__modes${desktopOnlyHidden ? " tts-setup__modes--compact" : ""}`} role="radiogroup">
        {modeChoices.map((choice) => {
          const Icon = modeIcons[choice.mode];
          const selected = mode === choice.mode;
          return (
            <button
              aria-checked={selected}
              className="tts-mode"
              data-selected={selected || undefined}
              disabled={disabled}
              key={choice.mode}
              onClick={() => setMode(choice.mode)}
              role="radio"
              type="button"
            >
              <Icon aria-hidden className="tts-mode__icon" />
              <span className="tts-mode__copy">
                <span className="tts-mode__label">{choice.label}</span>
                <span className="tts-mode__description">{choice.description}</span>
              </span>
            </button>
          );
        })}
      </div>

      {isLocal && desktopOnlyHidden ? (
        <div className="tts-setup__banner" role="status">
          <p className="tts-setup__status" data-status="warn">
            {t("api.tts.localUnavailableOnMobile")}
          </p>
        </div>
      ) : null}

      {isCloud ? (
        <div className="tts-setup__banner" role="status">
          {reusingLlm ? (
            <p className="tts-setup__status" data-status="ok">
              {t("api.tts.cloud.reusingLlmKey", { provider: inheritedLlmDisplay })}
            </p>
          ) : null}
          {missingCloudKey ? (
            <p className="tts-setup__status" data-status="warn">
              {inheritedLlmProvider
                ? t("api.tts.cloud.needApiKeyWithLlm", { provider: inheritedLlmDisplay })
                : t("api.tts.cloud.needApiKey")}
            </p>
          ) : null}
          <p className="tts-setup__hint">
            {t(
              providerSpec?.cloudNoticeKey ?? (isKaggle ? "api.tts.local.kaggleHint" : "api.tts.cloud.mobileReadyHint"),
            )}
          </p>
        </div>
      ) : null}

      {isLocal && !desktopOnlyHidden && onOpenBundleDialog ? (
        <div className="tts-setup__bundle-bar">
          <p className="tts-setup__hint">{t("api.tts.local.bundleSummary")}</p>
          <Button
            disabled={disabled}
            icon={<DownloadCloud aria-hidden className="button__icon" />}
            onClick={onOpenBundleDialog}
            variant={bundleDownloadPending ? "primary" : "default"}
          >
            {bundleDownloadPending ? t("api.tts.bundleOpenRunning") : t("api.tts.bundleOpenDialog")}
          </Button>
        </div>
      ) : null}

      {isCloud || (isLocal && !desktopOnlyHidden) ? (
        <div className="form-grid form-grid--two">
          <label className="field-row">
            <span className="field-row__label">{t("api.tts.provider")}</span>
            <span className="field-row__control">
              <Select
                aria-label={t("api.tts.provider")}
                disabled={disabled}
                onChange={(event) => onChange(switchTtsProvider(draft, event.target.value, installedTtsBundlePath))}
                value={normalizedProvider}
              >
                {visibleProviderOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </span>
          </label>

          {showServerUrlControls ? (
            <>
              <div className="field-row">
                <span className="field-row__label">
                  <label className="field-row__label-text" htmlFor="tts-server-url">
                    {serverFieldCopy.urlLabel}
                  </label>
                  <FieldHelpTooltip id="tts-server-url-help" text={serverFieldCopy.urlDescription} />
                </span>
                <span className="field-row__control">
                  <TextInput
                    aria-describedby={serverFieldCopy.urlDescription ? "tts-server-url-help" : undefined}
                    aria-label={serverFieldCopy.urlLabel}
                    disabled={disabled}
                    id="tts-server-url"
                    onChange={(event) => onChange(updateLocalTtsUrl(draft, event.target.value, normalizedProvider))}
                    placeholder={serverFieldCopy.urlPlaceholder}
                    type="url"
                    value={draft.gpt_sovits_url}
                  />
                  {errors.gpt_sovits_url ? <span className="field-error">{errors.gpt_sovits_url}</span> : null}
                </span>
              </div>

              {workPathSupported ? (
                <div className="field-row">
                  <span className="field-row__label">
                    <label className="field-row__label-text" htmlFor="tts-work-path">
                      {serverFieldCopy.pathLabel}
                    </label>
                    <FieldHelpTooltip id="tts-work-path-help" text={serverFieldCopy.pathDescription} />
                  </span>
                  <span className="field-row__control">
                    <FilePicker
                      aria-describedby={serverFieldCopy.pathDescription ? "tts-work-path-help" : undefined}
                      aria-label={serverFieldCopy.pathLabel}
                      disabled={disabled}
                      id="tts-work-path"
                      onChange={(event) =>
                        onChange(updateLocalTtsWorkPath(draft, event.target.value, normalizedProvider))
                      }
                      onPathChange={(path) => onChange(updateLocalTtsWorkPath(draft, path, normalizedProvider))}
                      pickLabel={t("common.chooseFolder")}
                      pickerMode="directory"
                      pickerTitle={serverFieldCopy.pathLabel}
                      placeholder={serverFieldCopy.pathPlaceholder}
                      value={draft.gpt_sovits_api_path}
                    />
                    {errors.gpt_sovits_api_path ? (
                      <span className="field-error">{errors.gpt_sovits_api_path}</span>
                    ) : null}
                  </span>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      {(isCloud || (isLocal && !desktopOnlyHidden)) && hasAdapterSchema(regularPrimarySchema) ? (
        <AdapterExtraForm
          disabled={disabled}
          hiddenKeys={modelListSchema ? ["model"] : undefined}
          onChange={onAdapterExtraChange}
          schema={regularPrimarySchema}
          values={formValues}
        />
      ) : null}

      {modelListSchema ? (
        <TtsModelField
          disabled={disabled}
          extraValues={extraValues}
          onChange={(next) => onAdapterExtraChange("model", next)}
          provider={normalizedProvider}
          schema={modelListSchema}
          value={String(extraValues.model ?? modelListSchema.default ?? "")}
        />
      ) : null}

      {(isCloud || (isLocal && !desktopOnlyHidden)) && primaryVoiceMapFields.length > 0 ? (
        <div className="form-grid form-grid--two">
          {primaryVoiceMapFields.map(({ key, schema: fieldSchema }) => (
            <TtsCharacterVoiceMapField
              characterOptions={characterOptions}
              voiceOptions={key === "character_voices" ? voiceOptions : undefined}
              disabled={disabled}
              fieldKey={key}
              key={`${normalizedProvider}-${key}`}
              onChange={(next) => onAdapterExtraChange(key, next)}
              schema={fieldSchema}
              value={extraValues[key] ?? fieldSchema.default}
            />
          ))}
        </div>
      ) : null}

      {showSentenceSplitControls ? (
        <details className="tts-setup__advanced" key={`tts-adv-${normalizedProvider}`}>
          <summary className="tts-setup__advanced-summary">
            <Sparkles aria-hidden className="tts-setup__advanced-icon" />
            {t(isCloud ? "api.tts.cloud.advanced" : "api.tts.local.advanced")}
          </summary>

          <div className="form-grid form-grid--two tts-setup__split-grid">
            <label className="field-row">
              <span className="field-row__label">{t("api.schema.tts.splitEnabled")}</span>
              <span className="field-row__control">
                <Switch
                  checked={Boolean(draft.tts_split_enabled)}
                  disabled={disabled}
                  onChange={(event) => onChange(patchTts(draft, { tts_split_enabled: event.target.checked }))}
                />
              </span>
            </label>

            {draft.tts_split_enabled ? (
              <label className="field-row">
                <span className="field-row__label">{t("api.schema.tts.maxSentenceLength")}</span>
                <span className="field-row__control">
                  <TextInput
                    aria-label={t("api.schema.tts.maxSentenceLength")}
                    disabled={disabled}
                    max={100}
                    min={5}
                    onChange={(event) => {
                      const raw = event.target.value;
                      onChange(
                        patchTts(draft, {
                          tts_max_sentence_length: raw === "" ? 15 : Number.parseInt(raw, 10) || 15,
                        }),
                      );
                    }}
                    type="number"
                    value={String(draft.tts_max_sentence_length ?? 15)}
                  />
                  {errors.tts_max_sentence_length ? (
                    <span className="field-error">{errors.tts_max_sentence_length}</span>
                  ) : null}
                </span>
              </label>
            ) : null}
          </div>

          {hasAdapterSchema(regularAdvancedSchema) ? (
            <AdapterExtraForm
              disabled={disabled}
              onChange={onAdapterExtraChange}
              schema={regularAdvancedSchema}
              values={formValues}
            />
          ) : null}

          {advancedVoiceMapFields.length > 0 ? (
            <div className="form-grid form-grid--two tts-setup__voice-map-grid">
              {advancedVoiceMapFields.map(({ key, schema: fieldSchema }) => (
                <TtsCharacterVoiceMapField
                  characterOptions={characterOptions}
                  voiceOptions={key === "character_voices" ? voiceOptions : undefined}
                  disabled={disabled}
                  fieldKey={key}
                  key={`${normalizedProvider}-${key}`}
                  onChange={(next) => onAdapterExtraChange(key, next)}
                  schema={fieldSchema}
                  value={extraValues[key] ?? fieldSchema.default}
                />
              ))}
            </div>
          ) : null}
        </details>
      ) : null}
    </section>
  );
}
