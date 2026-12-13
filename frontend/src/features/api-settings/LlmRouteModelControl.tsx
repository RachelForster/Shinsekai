import { RefreshCw } from "lucide-react";

import { useI18n } from "../../shared/i18n";
import type { LlmModelOption } from "../../shared/platform/types";
import { AsyncButton } from "../../shared/ui";
import { EditableModelSelect } from "./EditableModelSelect";
import { mergeModelOptions } from "./apiSettingsUtils";

/** Model field of a model slot: free text plus the slot's fetched model list. */
export function LlmRouteModelControl({
  disabled,
  fetchPending,
  id,
  onChange,
  onFetch,
  options,
  placeholder,
  value,
}: {
  disabled: boolean;
  fetchPending: boolean;
  id: string;
  onChange: (value: string) => void;
  onFetch: () => void;
  options: LlmModelOption[];
  placeholder: string;
  value: string;
}) {
  const { t } = useI18n();
  const merged = mergeModelOptions(options, value ? [{ id: value, tags: [] }] : []);

  return (
    <span className="api-page__model-control">
      <EditableModelSelect
        disabled={disabled}
        id={id}
        onChange={onChange}
        options={merged}
        placeholder={placeholder}
        value={value}
      />
      <AsyncButton
        disabled={disabled}
        icon={<RefreshCw aria-hidden className="button__icon" />}
        loading={fetchPending}
        onClick={onFetch}
      >
        {fetchPending ? t("api.llm.fetching") : t("api.llm.fetchModels")}
      </AsyncButton>
    </span>
  );
}
