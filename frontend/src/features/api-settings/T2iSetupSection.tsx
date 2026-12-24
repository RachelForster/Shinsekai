import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Cloud, Monitor, Settings2, Sparkles, Wand2, Wifi, type LucideIcon } from "lucide-react";

import { testComfyuiConnection } from "../../entities/config/repository";
import type { AdapterExtraFieldSchema, ApiConfig } from "../../entities/config/types";
import type { SchemaErrorMap } from "../../entities/config/schema";
import { formatLlmProviderLabel, useI18n } from "../../shared/i18n";
import type { ComfyUIConnectionTestResult } from "../../shared/platform/types";
import {
  AsyncButton,
  Button,
  ComfyUIConnectionGuide,
  FieldHelpTooltip,
  FilePicker,
  Select,
  Switch,
  TextInput,
} from "../../shared/ui";
import { AdapterExtraForm } from "./AdapterExtraForm";
import {
  applyT2iSetupMode,
  effectiveCloudT2iApiKey,
  hasAdapterSchema,
  inferT2iSetupMode,
  isCloudT2iProvider,
  splitCloudT2iSchema,
  t2iInheritedLlmProvider,
  type T2iSetupMode,
} from "./apiSettingsUtils";
import "./T2iSetupSection.css";

interface T2iSetupSectionProps {
  disabled: boolean;
  draft: ApiConfig;
  errors: SchemaErrorMap<ApiConfig>;
  extraSchema: Record<string, AdapterExtraFieldSchema>;
  extraValues: Record<string, unknown>;
  id?: string;
  onAdapterExtraChange: (key: string, value: unknown) => void;
  onChange: (draft: ApiConfig) => void;
  providerOptions: Array<{ label: string; value: string }>;
}

const modeIcons = {
  cloud: Cloud,
  custom: Settings2,
  local: Monitor,
  skip: CheckCircle2,
} satisfies Record<T2iSetupMode, LucideIcon>;

function patchT2i(draft: ApiConfig, patch: Partial<ApiConfig>): ApiConfig {
  return { ...draft, ...patch };
}

export function T2iSetupSection({
  disabled,
  draft,
  errors,
  extraSchema,
  extraValues,
  id,
  onAdapterExtraChange,
  onChange,
  providerOptions,
}: T2iSetupSectionProps) {
  const { t } = useI18n();
  const inferredMode = inferT2iSetupMode(draft);
  const [mode, setSelectedMode] = useState<T2iSetupMode>(inferredMode);
  const prevInferredModeRef = useRef<T2iSetupMode>(inferredMode);
  const active = mode !== "skip";
  const isCloud = isCloudT2iProvider(draft.t2i_provider);
  const isComfy = draft.t2i_provider.trim().toLowerCase() === "comfyui";
  const [checking, setChecking] = useState(false);
  const [connection, setConnection] = useState<ComfyUIConnectionTestResult | null>(null);
  const [connectionError, setConnectionError] = useState(false);
  const connectionRequest = useRef(0);
  const autoStart =
    typeof extraValues.auto_start === "boolean" ? extraValues.auto_start : Boolean(draft.t2i_work_path.trim());
  const localAdvancedSchema = Object.fromEntries(
    Object.entries(extraSchema).filter(
      ([key]) => !isComfy || (key !== "auto_start" && (autoStart || key !== "startup_args")),
    ),
  );
  const { primarySchema: cloudPrimarySchema, advancedSchema: cloudAdvancedSchema } = splitCloudT2iSchema(extraSchema);
  const showAdvanced = isCloud
    ? active && hasAdapterSchema(cloudAdvancedSchema)
    : (active && isComfy) || hasAdapterSchema(localAdvancedSchema);

  const cloudProviderOptions = providerOptions.filter((option) => isCloudT2iProvider(option.value));
  const visibleProviderOptions =
    mode === "cloud" && cloudProviderOptions.length > 0 ? cloudProviderOptions : providerOptions;

  const inheritedLlmProvider = t2iInheritedLlmProvider(draft.t2i_provider);
  const inheritedLlmDisplay = inheritedLlmProvider ? formatLlmProviderLabel(inheritedLlmProvider, t) : "";
  const explicitCloudKey = typeof extraValues.api_key === "string" ? extraValues.api_key.trim() : "";
  const reuseLlmKey = extraValues.reuse_llm_key !== false;
  const effectiveCloudKey = isCloud
    ? effectiveCloudT2iApiKey(
        {
          llm_api_key: draft.llm_api_key,
          t2i_extra_configs: {
            ...(draft.t2i_extra_configs ?? {}),
            [draft.t2i_provider]: extraValues,
          },
        },
        draft.t2i_provider,
      )
    : "";
  const reusingLlm = Boolean(isCloud && !explicitCloudKey && reuseLlmKey && inheritedLlmProvider && effectiveCloudKey);
  const missingCloudKey = Boolean(isCloud && !effectiveCloudKey);

  useEffect(() => {
    connectionRequest.current += 1;
    setChecking(false);
    setConnection(null);
    setConnectionError(false);
    return () => {
      connectionRequest.current += 1;
    };
  }, [active, isComfy, draft.t2i_api_url]);

  useEffect(() => {
    if (prevInferredModeRef.current !== inferredMode) {
      prevInferredModeRef.current = inferredMode;
      setSelectedMode(inferredMode);
    }
  }, [inferredMode]);

  const checkConnection = async () => {
    const requestId = ++connectionRequest.current;
    setChecking(true);
    setConnection(null);
    setConnectionError(false);
    try {
      const result = await testComfyuiConnection({ baseUrl: draft.t2i_api_url.trim() });
      if (requestId === connectionRequest.current) setConnection(result);
    } catch {
      if (requestId === connectionRequest.current) setConnectionError(true);
    } finally {
      if (requestId === connectionRequest.current) setChecking(false);
    }
  };

  const setMode = (nextMode: T2iSetupMode) => {
    setSelectedMode(nextMode);
    onChange(applyT2iSetupMode(draft, nextMode));
  };

  const modeChoices: Array<{ description: string; label: string; mode: T2iSetupMode }> = [
    { description: t("api.t2i.modeSkipHint"), label: t("api.t2i.modeSkip"), mode: "skip" },
    { description: t("api.t2i.modeCloudHint"), label: t("api.t2i.modeCloud"), mode: "cloud" },
    { description: t("api.t2i.modeLocalHint"), label: t("api.t2i.modeLocal"), mode: "local" },
    { description: t("api.t2i.modeCustomHint"), label: t("api.t2i.modeCustom"), mode: "custom" },
  ];

  return (
    <section className="section t2i-setup page-section-anchor" id={id}>
      <div className="section__header">
        <div>
          <h2 className="section__title">{t("api.t2i.title")}</h2>
          <p className="section__description">{t("api.t2i.description")}</p>
        </div>
      </div>
      <div className="t2i-setup__modes" role="radiogroup">
        {modeChoices.map((choice) => {
          const Icon = modeIcons[choice.mode];
          const selected = mode === choice.mode;
          return (
            <button
              aria-checked={selected}
              className="t2i-mode"
              data-selected={selected || undefined}
              disabled={disabled}
              key={choice.mode}
              onClick={() => setMode(choice.mode)}
              role="radio"
              type="button"
            >
              <Icon aria-hidden className="t2i-mode__icon" />
              <span className="t2i-mode__copy">
                <span className="t2i-mode__label">{choice.label}</span>
                <span className="t2i-mode__description">{choice.description}</span>
              </span>
            </button>
          );
        })}
      </div>
      {active ? (
        <>
          {isCloud ? (
            <div className="t2i-setup__connection" role="status">
              {reusingLlm ? (
                <p className="t2i-setup__cloud-status" data-status="ok">
                  {t("api.t2i.cloud.reusingLlmKey", { provider: inheritedLlmDisplay })}
                </p>
              ) : null}
              {missingCloudKey ? (
                <p className="t2i-setup__cloud-status" data-status="warn">
                  {inheritedLlmProvider
                    ? t("api.t2i.cloud.needApiKeyWithLlm", { provider: inheritedLlmDisplay })
                    : t("api.t2i.cloud.needApiKey")}
                </p>
              ) : null}
              <p className="t2i-setup__hint">{t("api.t2i.cloud.staticOnlyHint")}</p>
            </div>
          ) : null}
          {isComfy ? (
            <div className="t2i-setup__connection">
              <div className="field-inline-help">
                <Switch
                  aria-describedby="t2i-autostart-help"
                  checked={autoStart}
                  disabled={disabled}
                  onChange={(event) => onAdapterExtraChange("auto_start", event.target.checked)}
                >
                  {t("api.t2i.autoStart")}
                </Switch>
                <FieldHelpTooltip
                  id="t2i-autostart-help"
                  text={t(autoStart ? "api.t2i.autoStartHint" : "api.t2i.manualStartHint")}
                />
              </div>
              <details className="t2i-setup__guide">
                <summary>{t("comfyGuide.title")}</summary>
                <ComfyUIConnectionGuide />
              </details>
            </div>
          ) : null}
          <div className="form-grid form-grid--two">
            <label className="field-row">
              <span className="field-row__label">{t("api.t2i.provider")}</span>
              <span className="field-row__control">
                <Select
                  aria-label={t("api.t2i.provider")}
                  disabled={disabled}
                  onChange={(event) => onChange(patchT2i(draft, { t2i_provider: event.target.value }))}
                  value={draft.t2i_provider}
                >
                  {visibleProviderOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </span>
            </label>
            {!isCloud ? (
              <div className="field-row">
                <span className="field-row__label">
                  <label className="field-row__label-text" htmlFor="t2i-api-url">
                    {t(isComfy ? "api.t2i.apiUrl" : "api.t2i.genericApiUrl")}
                  </label>
                  {isComfy ? <FieldHelpTooltip id="t2i-api-url-help" text={t("api.t2i.apiUrlHint")} /> : null}
                </span>
                <span className="field-row__control">
                  <div className="t2i-setup__url-control">
                    <TextInput
                      aria-describedby={isComfy ? "t2i-api-url-help" : undefined}
                      aria-label={t(isComfy ? "api.t2i.apiUrl" : "api.t2i.genericApiUrl")}
                      disabled={disabled}
                      id="t2i-api-url"
                      onChange={(event) => onChange(patchT2i(draft, { t2i_api_url: event.target.value }))}
                      placeholder={isComfy ? "http://127.0.0.1:8188" : "http://127.0.0.1:7860/sdapi/v1/txt2img"}
                      type="url"
                      value={draft.t2i_api_url}
                    />
                    {isComfy ? (
                      <AsyncButton
                        disabled={disabled || !draft.t2i_api_url.trim()}
                        icon={<Wifi aria-hidden className="button__icon" />}
                        loading={checking}
                        onClick={() => void checkConnection()}
                        tooltip={t("api.t2i.connectionHint")}
                      >
                        {t(checking ? "api.t2i.testingConnection" : "api.t2i.testConnection")}
                      </AsyncButton>
                    ) : null}
                  </div>
                  {errors.t2i_api_url ? <span className="field-error">{errors.t2i_api_url}</span> : null}
                  {connection && isComfy ? (
                    <div className="t2i-setup__connection-result" data-ok={connection.ok} role="status">
                      <p>
                        {t(`api.t2i.connection.${connection.code}`)}
                        {connection.httpStatus ? ` (HTTP ${connection.httpStatus})` : ""}
                        {connection.ok && connection.serverVersion ? ` (ComfyUI ${connection.serverVersion})` : ""}
                      </p>
                      {connection.ok ? <p className="t2i-setup__hint">{t("api.t2i.connectionScope")}</p> : null}
                    </div>
                  ) : null}
                  {connectionError && isComfy ? (
                    <p className="field-error" role="alert">
                      {t("api.t2i.connectionRequestFailed")}
                    </p>
                  ) : null}
                </span>
              </div>
            ) : null}
            {isComfy ? (
              <div className="field-row">
                <span className="field-row__label">
                  <label className="field-row__label-text" htmlFor="t2i-default-workflow">
                    {t("api.t2i.workflow")}
                  </label>
                  <FieldHelpTooltip id="t2i-default-workflow-help" text={t("api.t2i.workflowHint")} />
                </span>
                <span className="field-row__control">
                  <FilePicker
                    aria-describedby="t2i-default-workflow-help"
                    aria-label={t("api.t2i.workflow")}
                    acceptedExtensions={[".json"]}
                    disabled={disabled}
                    id="t2i-default-workflow"
                    onChange={(event) => onChange(patchT2i(draft, { t2i_default_workflow_path: event.target.value }))}
                    onPathChange={(path) => onChange(patchT2i(draft, { t2i_default_workflow_path: path }))}
                    pickLabel={t("common.chooseFile")}
                    pickerTitle={t("api.t2i.workflowPick")}
                    value={draft.t2i_default_workflow_path}
                  />
                </span>
              </div>
            ) : null}
            {isComfy && autoStart ? (
              <label className="field-row">
                <span className="field-row__label">{t("api.t2i.comfyDir")}</span>
                <span className="field-row__control">
                  <FilePicker
                    aria-label={t("api.t2i.comfyDir")}
                    disabled={disabled}
                    onChange={(event) => onChange(patchT2i(draft, { t2i_work_path: event.target.value }))}
                    onPathChange={(path) => onChange(patchT2i(draft, { t2i_work_path: path }))}
                    pickLabel={t("common.chooseFolder")}
                    pickerMode="directory"
                    pickerTitle={t("api.t2i.comfyDir")}
                    value={draft.t2i_work_path}
                  />
                </span>
              </label>
            ) : null}
          </div>
          {isCloud && hasAdapterSchema(cloudPrimarySchema) ? (
            <AdapterExtraForm
              disabled={disabled}
              onChange={onAdapterExtraChange}
              schema={cloudPrimarySchema}
              values={extraValues}
            />
          ) : null}
          {isComfy ? (
            <div className="t2i-setup__actions">
              <Button
                disabled={disabled}
                icon={<Wand2 aria-hidden className="button__icon" />}
                onClick={() => onChange(applyT2iSetupMode(draft, mode))}
                variant="ghost"
              >
                {t("api.t2i.quickDefaults")}
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
      {showAdvanced ? (
        <details className="t2i-setup__advanced">
          <summary className="t2i-setup__advanced-summary">
            <Sparkles aria-hidden className="t2i-setup__advanced-icon" />
            {t(isCloud ? "api.t2i.cloudAdvanced" : "api.t2i.advanced")}
          </summary>
          {active && isComfy ? (
            <div className="form-grid form-grid--two api-extra-grid">
              <label className="field-row">
                <span className="field-row__label">{t("api.t2i.promptNode")}</span>
                <span className="field-row__control">
                  <TextInput
                    disabled={disabled}
                    onChange={(event) => onChange(patchT2i(draft, { t2i_prompt_node_id: event.target.value }))}
                    value={draft.t2i_prompt_node_id}
                  />
                </span>
              </label>
              <label className="field-row">
                <span className="field-row__label">{t("api.t2i.outputNode")}</span>
                <span className="field-row__control">
                  <TextInput
                    disabled={disabled}
                    onChange={(event) => onChange(patchT2i(draft, { t2i_output_node_id: event.target.value }))}
                    value={draft.t2i_output_node_id}
                  />
                </span>
              </label>
            </div>
          ) : null}
          {hasAdapterSchema(isCloud ? cloudAdvancedSchema : localAdvancedSchema) ? (
            <AdapterExtraForm
              disabled={disabled}
              onChange={onAdapterExtraChange}
              schema={isCloud ? cloudAdvancedSchema : localAdvancedSchema}
              values={extraValues}
            />
          ) : null}
        </details>
      ) : null}
    </section>
  );
}
