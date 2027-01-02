import { useMemo, useState } from "react";
import { Plus } from "lucide-react";

import type { ConfiguredLlmProviderInfo } from "../../../entities/config/llmRoutingSchema";
import { formatLlmProviderLabel, useI18n } from "../../../shared/i18n";
import { Button } from "../../../shared/ui";
import { LlmAddProviderDrawer, type AddProviderPayload } from "../LlmAddProviderDrawer";

interface LlmProviderPoolProps {
  apiKeys: Record<string, string>;
  baseUrls: Record<string, string>;
  configuredProviders: readonly ConfiguredLlmProviderInfo[];
  disabled: boolean;
  models: Record<string, string>;
  onAdd: (payload: AddProviderPayload) => void;
  providerOptions: Array<{ label: string; value: string }>;
}

/** Providers the tiers can pick from, and the form that adds one. */
export function LlmProviderPool({
  apiKeys,
  baseUrls,
  configuredProviders,
  disabled,
  models,
  onAdd,
  providerOptions,
}: LlmProviderPoolProps) {
  const { t } = useI18n();
  const [adding, setAdding] = useState(false);
  const configuredSet = useMemo(() => new Set(configuredProviders.map((item) => item.provider)), [configuredProviders]);

  return (
    <section className="llm-routing-pool">
      <div className="llm-routing-pool__top">
        <span className="llm-routing-pool__title">{t("api.schema.llmRouting.configuredPoolTitle")}</span>
        <Button
          disabled={disabled || adding}
          icon={<Plus aria-hidden className="button__icon" />}
          onClick={() => setAdding(true)}
        >
          {t("api.schema.llmRouting.addProviderButton")}
        </Button>
      </div>
      <div className="llm-routing-pool__chips">
        {configuredProviders.map((item) => (
          <span className="llm-routing-pool__chip" data-main={item.isMain ? "true" : undefined} key={item.provider}>
            <span className="llm-routing-pool__chip-name">
              {formatLlmProviderLabel(item.provider, t) || item.provider}
            </span>
            {item.defaultModel ? <code className="llm-routing-pool__chip-model">{item.defaultModel}</code> : null}
            {item.isMain ? (
              <span className="llm-routing-pool__chip-tag">{t("api.schema.llmRouting.mainTag")}</span>
            ) : null}
            {item.supportsFlex ? <span className="llm-routing-pool__chip-flex">Flex</span> : null}
          </span>
        ))}
      </div>
      {adding ? (
        <LlmAddProviderDrawer
          configuredProviders={configuredSet}
          disabled={disabled}
          existingApiKeys={apiKeys}
          existingBaseUrls={baseUrls}
          existingModels={models}
          onAdd={(payload) => {
            onAdd(payload);
            setAdding(false);
          }}
          onCancel={() => setAdding(false)}
          providerOptions={providerOptions}
        />
      ) : null}
    </section>
  );
}
