import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Plus, RotateCcw } from "lucide-react";

import {
  applyProviderToAllFeatures,
  buildFeatureRouteMap,
  buildSecondaryModelsFromFeatureRoutes,
  getConfiguredLlmProviders,
  inheritedFlex,
  LLM_ROUTED_FEATURES,
  providerSavedModel,
  secondaryModelsOf,
  type LlmFeatureRouteState,
  type LlmRoutedFeature,
} from "../../entities/config/llmRoutingSchema";
import type { ApiConfig } from "../../entities/config/types";
import { llmProviderRequiresApiKeyFromSpec, llmProviderSupportsFlexFromSpec } from "../../shared/config/providerSpecs";
import { formatLlmProviderLabel, useI18n } from "../../shared/i18n";
import { Button, Dialog, FieldHelpTooltip, Select, Switch } from "../../shared/ui";
import { LlmAddProviderDrawer, type AddProviderPayload } from "./LlmAddProviderDrawer";
import { LlmFeatureRouteCard } from "./LlmFeatureRouteCard";
import { StageDirectorSwitch } from "./StageDirectorSwitch";
import { activeMapValue } from "./apiSettingsUtils";
import { useProviderModelCatalog } from "./controllers/useProviderModelCatalog";
import "./LlmFeatureRoutingDialog.css";

interface LlmFeatureRoutingDialogProps {
  disabled: boolean;
  draft: ApiConfig;
  onApply: (patch: Partial<ApiConfig>) => void;
  onClose: () => void;
  open: boolean;
  providerOptions: Array<{ label: string; value: string }>;
}

export function LlmFeatureRoutingDialog({
  disabled,
  draft,
  onApply,
  onClose,
  open,
  providerOptions,
}: LlmFeatureRoutingDialogProps) {
  const { t } = useI18n();
  const wasOpenRef = useRef(false);

  const [mainFlex, setMainFlex] = useState(false);
  const [mainFlexFallback, setMainFlexFallback] = useState(false);
  const [stageDirector, setStageDirector] = useState(true);
  const [routes, setRoutes] = useState<Record<LlmRoutedFeature, LlmFeatureRouteState>>(() =>
    buildFeatureRouteMap(draft),
  );
  const [localApiKeys, setLocalApiKeys] = useState<Record<string, string>>({});
  const [localBaseUrls, setLocalBaseUrls] = useState<Record<string, string>>({});
  const [localModels, setLocalModels] = useState<Record<string, string>>({});
  const [batchTarget, setBatchTarget] = useState("");
  const [addDrawerOpen, setAddDrawerOpen] = useState(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setMainFlex(draft.llm_main_flex === true);
      setMainFlexFallback(draft.llm_main_flex_standard_fallback === true);
      setStageDirector(draft.stage_director_enabled !== false);
      setRoutes(buildFeatureRouteMap(draft));
      setLocalApiKeys({ ...(draft.llm_api_key ?? {}) });
      setLocalBaseUrls({ ...(draft.llm_base_urls ?? {}) });
      setLocalModels({ ...(draft.llm_model ?? {}) });
      setBatchTarget("");
      setAddDrawerOpen(false);
    }
    wasOpenRef.current = open;
  }, [draft, open]);

  const workingDraft = useMemo<ApiConfig>(
    () => ({
      ...draft,
      llm_api_key: localApiKeys,
      llm_base_urls: localBaseUrls,
      llm_main_flex: mainFlex,
      llm_main_flex_standard_fallback: mainFlexFallback,
      llm_model: localModels,
    }),
    [draft, localApiKeys, localBaseUrls, localModels, mainFlex, mainFlexFallback],
  );

  const mainProvider = String(draft.llm_provider ?? "").trim();
  const mainModel = activeMapValue(localModels, mainProvider) || providerSavedModel(workingDraft, mainProvider);
  const mainSupportsFlex = llmProviderSupportsFlexFromSpec(mainProvider);
  const mainProviderLabel = formatLlmProviderLabel(mainProvider, t) || mainProvider;

  const catalogIds = useMemo(() => providerOptions.map((option) => option.value), [providerOptions]);
  const configuredProviders = useMemo(
    () => getConfiguredLlmProviders(workingDraft, catalogIds),
    [catalogIds, workingDraft],
  );
  const configuredSet = useMemo(() => new Set(configuredProviders.map((item) => item.provider)), [configuredProviders]);

  const activeFeatureProviders = useMemo(
    () =>
      open
        ? LLM_ROUTED_FEATURES.map((spec) => routes[spec.id].provider).filter((provider) => Boolean(provider.trim()))
        : [],
    [open, routes],
  );
  const catalog = useProviderModelCatalog(workingDraft, activeFeatureProviders);

  const patchFeature = (featureId: LlmRoutedFeature, patch: Partial<LlmFeatureRouteState>) => {
    setRoutes((current) => ({
      ...current,
      [featureId]: { ...current[featureId], ...patch },
    }));
  };

  const handleMainFlexChange = (checked: boolean) => {
    setMainFlex(checked);
    setRoutes((current) => {
      const next = { ...current };
      for (const spec of LLM_ROUTED_FEATURES) {
        const route = current[spec.id];
        if (!route.provider && !route.isCustomFlex) {
          next[spec.id] = {
            ...route,
            ...inheritedFlex(spec.id, checked && mainSupportsFlex, mainFlexFallback),
          };
        }
      }
      return next;
    });
  };

  const handleMainFlexFallbackChange = (checked: boolean) => {
    setMainFlexFallback(checked);
    setRoutes((current) => {
      const next = { ...current };
      for (const spec of LLM_ROUTED_FEATURES) {
        const route = current[spec.id];
        if (!route.provider && !route.isCustomFlex) {
          next[spec.id] = { ...route, ...inheritedFlex(spec.id, mainFlex && mainSupportsFlex, checked) };
        }
      }
      return next;
    });
  };

  const handleFeatureProviderChange = (featureId: LlmRoutedFeature, nextProvider: string) => {
    const clean = nextProvider.trim();
    const currentRoute = routes[featureId];
    if (clean === currentRoute.provider.trim()) {
      return;
    }
    if (!clean) {
      patchFeature(featureId, {
        apiKey: "",
        baseUrl: "",
        ...inheritedFlex(featureId, mainSupportsFlex && mainFlex, mainFlexFallback),
        isCustomFlex: false,
        model: "",
        name: "",
        provider: "",
        sourceId: "",
      });
      return;
    }
    const supportsFlex = llmProviderSupportsFlexFromSpec(clean);
    patchFeature(featureId, {
      apiKey: "",
      baseUrl: "",
      flex: supportsFlex ? currentRoute.flex : false,
      flexStandardFallback: supportsFlex && currentRoute.flex ? currentRoute.flexStandardFallback : false,
      isCustomFlex: false,
      model: "",
      name: "",
      provider: clean,
      sourceId: "",
    });
  };

  const handleAddProvider = ({ apiKey, baseUrl, model, provider }: AddProviderPayload) => {
    if (apiKey) {
      setLocalApiKeys((current) => ({ ...current, [provider]: apiKey }));
    }
    if (baseUrl) {
      setLocalBaseUrls((current) => ({ ...current, [provider]: baseUrl }));
    }
    if (model) {
      setLocalModels((current) => ({ ...current, [provider]: model }));
    }
    setBatchTarget(provider);
    setAddDrawerOpen(false);
  };

  const handleBatchApply = () => {
    setRoutes((current) =>
      applyProviderToAllFeatures(current, batchTarget.trim(), "", mainProvider, mainFlex, mainFlexFallback),
    );
  };

  const handleResetAll = () => {
    setRoutes((current) => applyProviderToAllFeatures(current, "", "", mainProvider, mainFlex, mainFlexFallback));
    setBatchTarget("");
  };

  const hasAnyFeatureOverrides = LLM_ROUTED_FEATURES.some((spec) => {
    const route = routes[spec.id];
    return Boolean(route.provider) || route.isCustomFlex;
  });

  const handleApply = () => {
    onApply({
      llm_api_key: localApiKeys,
      llm_base_urls: localBaseUrls,
      llm_main_flex: mainFlex,
      llm_main_flex_standard_fallback: mainFlexFallback,
      llm_model: localModels,
      llm_secondary_models: buildSecondaryModelsFromFeatureRoutes(
        routes,
        mainProvider,
        mainFlex,
        mainFlexFallback,
        secondaryModelsOf(draft),
      ),
      stage_director_enabled: stageDirector,
    });
    onClose();
  };

  return (
    <Dialog
      bodyClassName="llm-routing-dialog__body"
      className="llm-routing-dialog"
      closeLabel={t("common.close")}
      closeOnBackdrop
      footer={
        <>
          <Button
            className="llm-routing-dialog__reset"
            disabled={disabled || !hasAnyFeatureOverrides}
            icon={<RotateCcw aria-hidden className="button__icon" />}
            onClick={handleResetAll}
          >
            {t("api.schema.llmRouting.resetAll")}
          </Button>
          <Button disabled={disabled} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            disabled={disabled}
            icon={<Check aria-hidden className="button__icon" />}
            onClick={handleApply}
            variant="primary"
          >
            {t("api.schema.llmRouting.apply")}
          </Button>
        </>
      }
      onClose={onClose}
      open={open}
      title={t("api.schema.llmRouting.dialogTitle")}
    >
      <div className="llm-routing-dialog__content" data-testid="llm-feature-routing-dialog">
        <p className="llm-routing-dialog__intro">{t("api.schema.llmRouting.dialogSubtitle")}</p>

        <section className="llm-routing-main-card">
          <div className="llm-routing-main-card__info">
            <span className="llm-routing-main-card__badge">{t("api.schema.llmRouting.mainBadge")}</span>
            <strong className="llm-routing-main-card__provider">{mainProviderLabel}</strong>
            {mainModel ? <code className="llm-routing-main-card__model">{mainModel}</code> : null}
          </div>
          <div className="llm-routing-main-card__controls">
            <div className="llm-routing-flex-inline">
              <span className="llm-routing-flex-inline__label">{t("api.schema.llmRouting.flex")}</span>
              <FieldHelpTooltip id="llm-routing-main-flex-help" text={t("api.schema.llmRouting.mainFlexDesc")} />
              <Switch
                aria-label={t("api.schema.llmRouting.mainFlex")}
                checked={mainFlex && mainSupportsFlex}
                disabled={disabled || !mainSupportsFlex}
                onChange={(event) => handleMainFlexChange(event.target.checked)}
              />
            </div>
            {mainFlex && mainSupportsFlex ? (
              <div className="llm-routing-flex-inline">
                <span className="llm-routing-flex-inline__label">
                  {t("api.schema.llmRouting.flexStandardFallback")}
                </span>
                <FieldHelpTooltip
                  id="llm-routing-main-fallback-help"
                  text={t("api.schema.llmRouting.flexStandardFallbackDesc")}
                />
                <Switch
                  aria-label={t("api.schema.llmRouting.flexStandardFallback")}
                  checked={mainFlexFallback}
                  disabled={disabled}
                  onChange={(event) => handleMainFlexFallbackChange(event.target.checked)}
                />
              </div>
            ) : null}
            {!mainSupportsFlex ? (
              <span className="llm-routing-main-card__hint">{t("api.schema.llmRouting.flexUnsupported")}</span>
            ) : null}
          </div>
        </section>

        <section className="llm-routing-pool">
          <div className="llm-routing-pool__top">
            <span className="llm-routing-pool__title">{t("api.schema.llmRouting.configuredPoolTitle")}</span>
            <Button
              disabled={disabled || addDrawerOpen}
              icon={<Plus aria-hidden className="button__icon" />}
              onClick={() => setAddDrawerOpen(true)}
            >
              {t("api.schema.llmRouting.addProviderButton")}
            </Button>
          </div>
          <div className="llm-routing-pool__chips">
            {configuredProviders.map((item) => {
              const label = formatLlmProviderLabel(item.provider, t) || item.provider;
              return (
                <span
                  className="llm-routing-pool__chip"
                  data-main={item.isMain ? "true" : undefined}
                  key={item.provider}
                >
                  <span className="llm-routing-pool__chip-name">{label}</span>
                  {item.defaultModel ? <code className="llm-routing-pool__chip-model">{item.defaultModel}</code> : null}
                  {item.isMain ? (
                    <span className="llm-routing-pool__chip-tag">{t("api.schema.llmRouting.mainTag")}</span>
                  ) : null}
                  {item.supportsFlex ? <span className="llm-routing-pool__chip-flex">Flex</span> : null}
                </span>
              );
            })}
          </div>
          {addDrawerOpen ? (
            <LlmAddProviderDrawer
              configuredProviders={configuredSet}
              disabled={disabled}
              existingApiKeys={localApiKeys}
              existingBaseUrls={localBaseUrls}
              existingModels={localModels}
              onAdd={handleAddProvider}
              onCancel={() => setAddDrawerOpen(false)}
              providerOptions={providerOptions}
            />
          ) : null}
          <div className="llm-routing-batch">
            <span className="llm-routing-batch__label">{t("api.schema.llmRouting.batchAssignLabel")}</span>
            <Select
              aria-label={t("api.schema.llmRouting.batchAssignLabel")}
              className="llm-routing-batch__select"
              disabled={disabled}
              onChange={(event) => setBatchTarget(event.target.value)}
              value={batchTarget}
            >
              <option value="">{t("api.schema.llmRouting.followMainOption", { main: mainProviderLabel })}</option>
              {configuredProviders.map((item) => {
                const label = formatLlmProviderLabel(item.provider, t) || item.provider;
                return (
                  <option key={item.provider} value={item.provider}>
                    {item.isMain
                      ? t("api.schema.llmRouting.sameProviderAsMain", { provider: label })
                      : `${label}${item.defaultModel ? ` · ${item.defaultModel}` : ""}`}
                  </option>
                );
              })}
            </Select>
            <Button disabled={disabled} onClick={handleBatchApply}>
              {t("api.schema.llmRouting.batchAssignApply")}
            </Button>
          </div>
        </section>

        <section aria-label={t("api.schema.llmRouting.featuresListAria")} className="llm-routing-features">
          {LLM_ROUTED_FEATURES.map((feature) => {
            const route = routes[feature.id];
            const missingKey =
              Boolean(route.provider) &&
              llmProviderRequiresApiKeyFromSpec(route.provider) &&
              !String(localApiKeys[route.provider] ?? "").trim() &&
              !route.apiKey;
            return (
              <LlmFeatureRouteCard
                configuredProviders={configuredProviders}
                disabled={disabled}
                feature={feature}
                fetchPending={route.provider ? catalog.isPending(route.provider) : false}
                hasUnconfiguredSelection={Boolean(route.provider && !configuredSet.has(route.provider))}
                key={feature.id}
                mainFlex={mainFlex}
                mainFlexFallback={mainFlexFallback}
                mainProvider={mainProvider}
                mainProviderLabel={mainProviderLabel}
                mainSupportsFlex={mainSupportsFlex}
                missingKey={missingKey}
                modelOptions={route.provider ? catalog.modelOptions(route.provider, route.model) : []}
                onFetchModels={(provider) => void catalog.fetchModels(provider)}
                onPatchRoute={(patch) => patchFeature(feature.id, patch)}
                onProviderChange={(nextProvider) => handleFeatureProviderChange(feature.id, nextProvider)}
                route={route}
                savedModelHint={route.provider ? providerSavedModel(workingDraft, route.provider) : ""}
              >
                {feature.id === "stage_cues" ? (
                  <StageDirectorSwitch
                    checked={stageDirector}
                    disabled={disabled}
                    followsMain={!route.provider}
                    onChange={setStageDirector}
                  />
                ) : null}
              </LlmFeatureRouteCard>
            );
          })}
        </section>
      </div>
    </Dialog>
  );
}
