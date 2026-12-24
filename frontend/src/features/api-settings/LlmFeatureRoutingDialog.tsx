import { useEffect, useMemo, useRef, useState } from "react";
import { Check, RotateCcw } from "lucide-react";

import {
  getConfiguredLlmProviders,
  providerSavedModel,
  type LlmRoutedFeature,
} from "../../entities/config/llmRoutingSchema";
import {
  buildSecondaryModelsFromTierPlan,
  defaultTierAssignment,
  LLM_MODEL_TIERS,
  placeKeptModel,
  readLlmTierPlan,
  tierFollowsMain,
  type LlmModelTier,
  type LlmTierId,
  type LlmTierPlan,
  type LlmTierSlot,
} from "../../entities/config/llmTierSchema";
import type { ApiConfig } from "../../entities/config/types";
import { llmProviderRequiresApiKeyFromSpec, llmProviderSupportsFlexFromSpec } from "../../shared/config/providerSpecs";
import { formatLlmProviderLabel, useI18n } from "../../shared/i18n";
import { Button, Dialog } from "../../shared/ui";
import type { AddProviderPayload } from "./LlmAddProviderDrawer";
import { LlmKeptModels } from "./llm-routing/LlmKeptModels";
import { LlmMainTierCard } from "./llm-routing/LlmMainTierCard";
import { LlmProviderPool } from "./llm-routing/LlmProviderPool";
import { LlmTierDetails } from "./llm-routing/LlmTierDetails";
import { LlmTierModelCard } from "./llm-routing/LlmTierModelCard";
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

/** Assigns models by tier: main, save, fast and strong, with every AI feature in exactly one of them. */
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
  const [plan, setPlan] = useState<LlmTierPlan>(() => readLlmTierPlan(draft));
  const [localApiKeys, setLocalApiKeys] = useState<Record<string, string>>({});
  const [localBaseUrls, setLocalBaseUrls] = useState<Record<string, string>>({});
  const [localModels, setLocalModels] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setMainFlex(draft.llm_main_flex === true);
      setMainFlexFallback(draft.llm_main_flex_standard_fallback === true);
      setStageDirector(draft.stage_director_enabled !== false);
      setPlan(readLlmTierPlan(draft));
      setLocalApiKeys({ ...(draft.llm_api_key ?? {}) });
      setLocalBaseUrls({ ...(draft.llm_base_urls ?? {}) });
      setLocalModels({ ...(draft.llm_model ?? {}) });
    }
    wasOpenRef.current = open;
  }, [draft, open]);

  const workingDraft = useMemo<ApiConfig>(
    () => ({ ...draft, llm_api_key: localApiKeys, llm_base_urls: localBaseUrls, llm_model: localModels }),
    [draft, localApiKeys, localBaseUrls, localModels],
  );

  const mainProvider = String(draft.llm_provider ?? "").trim();
  const mainModel = activeMapValue(localModels, mainProvider) || providerSavedModel(workingDraft, mainProvider);
  const mainSupportsFlex = llmProviderSupportsFlexFromSpec(mainProvider);

  const catalogIds = useMemo(() => providerOptions.map((option) => option.value), [providerOptions]);
  const configuredProviders = useMemo(
    () => getConfiguredLlmProviders(workingDraft, catalogIds),
    [catalogIds, workingDraft],
  );
  const tierProviders = useMemo(
    () => (open ? LLM_MODEL_TIERS.map((tier) => plan.slots[tier.id].provider).filter(Boolean) : []),
    [open, plan],
  );
  const catalog = useProviderModelCatalog(workingDraft, tierProviders);

  const moveFeature = (feature: LlmRoutedFeature, tier: LlmTierId) =>
    setPlan((current) => ({ ...current, tierOf: { ...current.tierOf, [feature]: tier } }));
  const changeSlot = (tier: LlmModelTier, slot: LlmTierSlot) =>
    setPlan((current) => ({ ...current, slots: { ...current.slots, [tier]: slot } }));

  const addProvider = ({ apiKey, baseUrl, model, provider }: AddProviderPayload) => {
    if (apiKey) {
      setLocalApiKeys((current) => ({ ...current, [provider]: apiKey }));
    }
    if (baseUrl) {
      setLocalBaseUrls((current) => ({ ...current, [provider]: baseUrl }));
    }
    if (model) {
      setLocalModels((current) => ({ ...current, [provider]: model }));
    }
  };

  const defaults = defaultTierAssignment();
  const hasDefaultAssignment = (Object.keys(defaults) as LlmRoutedFeature[]).every(
    (feature) => plan.tierOf[feature] === defaults[feature],
  );

  const handleApply = () => {
    onApply({
      llm_api_key: localApiKeys,
      llm_base_urls: localBaseUrls,
      llm_main_flex: mainFlex,
      llm_main_flex_standard_fallback: mainFlexFallback,
      llm_model: localModels,
      llm_secondary_models: buildSecondaryModelsFromTierPlan(plan),
      stage_director_enabled: stageDirector,
    });
    onClose();
  };

  // The stage director is a setting of one feature, so it sits with the tier holding that feature.
  const footerOf = (tier: LlmTierId) =>
    plan.tierOf.stage_cues === tier ? (
      <StageDirectorSwitch
        checked={stageDirector}
        disabled={disabled}
        followsMain={tierFollowsMain(plan, tier)}
        onChange={setStageDirector}
      />
    ) : null;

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
            disabled={disabled || hasDefaultAssignment}
            icon={<RotateCcw aria-hidden className="button__icon" />}
            onClick={() => setPlan((current) => ({ ...current, tierOf: defaultTierAssignment() }))}
          >
            {t("api.schema.llmRouting.resetAssignment")}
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

        <LlmMainTierCard
          disabled={disabled}
          flex={mainFlex}
          flexFallback={mainFlexFallback}
          footer={footerOf("main")}
          model={mainModel}
          onFlexChange={setMainFlex}
          onFlexFallbackChange={setMainFlexFallback}
          onMoveFeature={moveFeature}
          plan={plan}
          providerLabel={formatLlmProviderLabel(mainProvider, t) || mainProvider}
          supportsFlex={mainSupportsFlex}
        />
        {LLM_MODEL_TIERS.map(({ id }) => {
          const { apiKey, model, provider } = plan.slots[id];
          return (
            <LlmTierModelCard
              configuredProviders={configuredProviders}
              disabled={disabled}
              fetchPending={provider ? catalog.isPending(provider) : false}
              footer={footerOf(id)}
              key={id}
              mainFlexActive={mainFlex && mainSupportsFlex}
              mainProvider={mainProvider}
              missingKey={
                Boolean(provider) &&
                llmProviderRequiresApiKeyFromSpec(provider) &&
                !apiKey &&
                !activeMapValue(localApiKeys, provider).trim()
              }
              modelOptions={provider ? catalog.modelOptions(provider, model) : []}
              onFetchModels={() => void catalog.fetchModels(provider)}
              onMoveFeature={moveFeature}
              onSlotChange={(slot) => changeSlot(id, slot)}
              plan={plan}
              savedModelHint={provider ? providerSavedModel(workingDraft, provider) : ""}
              tier={id}
            />
          );
        })}

        <LlmKeptModels
          disabled={disabled}
          kept={plan.kept}
          onPlace={(index, tier) => setPlan((current) => placeKeptModel(current, index, tier))}
          onRemove={(removed) =>
            setPlan((current) => ({ ...current, kept: current.kept.filter((_, index) => index !== removed) }))
          }
          savedModelOf={(provider) => providerSavedModel(workingDraft, provider)}
        />
        <LlmTierDetails disabled={disabled} onMoveFeature={moveFeature} plan={plan} />
        <LlmProviderPool
          apiKeys={localApiKeys}
          baseUrls={localBaseUrls}
          configuredProviders={configuredProviders}
          disabled={disabled}
          models={localModels}
          onAdd={addProvider}
          providerOptions={providerOptions}
        />
      </div>
    </Dialog>
  );
}
