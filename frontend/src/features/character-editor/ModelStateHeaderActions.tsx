import { Plus, Sparkles } from "lucide-react";

import { useI18n } from "../../shared/i18n";
import { isDesktopOnlyFeaturesHidden } from "../../shared/platform/runtimeTarget";
import { AsyncButton, Button } from "../../shared/ui";

interface ModelStateHeaderActionsProps {
  bootstrapDisabled: boolean;
  bootstrapping: boolean;
  newStateDisabled: boolean;
  onBootstrap: () => void;
  onNewState: () => void;
}

export function ModelStateHeaderActions({
  bootstrapDisabled,
  bootstrapping,
  newStateDisabled,
  onBootstrap,
  onNewState,
}: ModelStateHeaderActionsProps) {
  const { t } = useI18n();
  return (
    <div className="page__actions">
      {/* Generating presets needs the PC backend. */}
      {isDesktopOnlyFeaturesHidden() ? null : (
        <AsyncButton
          disabled={bootstrapDisabled}
          icon={<Sparkles aria-hidden className="button__icon" />}
          loading={bootstrapping}
          onClick={onBootstrap}
          variant="ghost"
        >
          {t("character.avatar.generateDefaultPresets")}
        </AsyncButton>
      )}
      <Button
        disabled={newStateDisabled}
        icon={<Plus aria-hidden className="button__icon" />}
        onClick={onNewState}
        variant="primary"
      >
        {t("character.avatar.newState")}
      </Button>
    </div>
  );
}
