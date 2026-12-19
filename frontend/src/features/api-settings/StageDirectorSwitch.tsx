import { useI18n } from "../../shared/i18n";
import { FieldHelpTooltip, Switch } from "../../shared/ui";

interface StageDirectorSwitchProps {
  checked: boolean;
  disabled: boolean;
  /** The feature has no model of its own, so the stage director runs on the main chat model. */
  followsMain: boolean;
  onChange: (checked: boolean) => void;
}

/** The stage director's global switch, shown on the card of the voice cues and motion feature. */
export function StageDirectorSwitch({ checked, disabled, followsMain, onChange }: StageDirectorSwitchProps) {
  const { t } = useI18n();
  const label = t("api.schema.llmRouting.stageDirector");

  return (
    <div className="llm-routing-feature-card__sub" data-testid="llm-routing-stage-director">
      <div className="llm-routing-flex-inline llm-routing-flex-inline--sub">
        <span className="llm-routing-flex-inline__label">{label}</span>
        <FieldHelpTooltip id="llm-routing-stage-director-help" text={t("api.schema.llmRouting.stageDirectorDesc")} />
        <Switch
          aria-label={label}
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
      </div>
      {checked && followsMain ? (
        <span className="llm-routing-feature-card__desc">{t("api.schema.llmRouting.stageDirectorFollowsMain")}</span>
      ) : null}
    </div>
  );
}
