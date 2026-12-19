import { SlidersHorizontal, Sparkles, Trash2, X } from "lucide-react";

import { useI18n } from "../../../../shared/i18n";
import type {
  ImThreadContext,
  ImThreadSummary,
  ImVoiceFrequency,
  ImWarmupResult,
} from "../../../../shared/platform/types";
import { Button, IconButton, SegmentedRadio, Switch } from "../../../../shared/ui";

const IM_VOICE_FREQ_ITEMS: ReadonlyArray<{
  labelKey:
    | "im.settings.voiceFreq.off"
    | "im.settings.voiceFreq.rare"
    | "im.settings.voiceFreq.occasional"
    | "im.settings.voiceFreq.frequent";
  value: ImVoiceFrequency;
}> = [
  { labelKey: "im.settings.voiceFreq.off", value: "off" },
  { labelKey: "im.settings.voiceFreq.rare", value: "rare" },
  { labelKey: "im.settings.voiceFreq.occasional", value: "occasional" },
  { labelKey: "im.settings.voiceFreq.frequent", value: "frequent" },
];

const IM_INTERVAL_MINUTES = [1, 3, 5, 10] as const;

export interface ImSettingsPopoverProps {
  activeThread: ImThreadSummary;
  context: ImThreadContext | null;
  onClearHistory: () => void;
  onClose: () => void;
  onOpenThreadSettings: () => void;
  onTriggerProactive: () => void;
  onUpdateProactive: (patch: {
    proactiveAllowCalls?: boolean;
    proactiveEnabled?: boolean;
    proactiveIntervalSec?: number;
  }) => void;
  onUpdateVoiceFrequency: (value: ImVoiceFrequency) => void;
  ttsWarming: boolean;
  warmupInfo: ImWarmupResult | null;
}

export function ImSettingsPopover({
  activeThread,
  context,
  onClearHistory,
  onClose,
  onOpenThreadSettings,
  onTriggerProactive,
  onUpdateProactive,
  onUpdateVoiceFrequency,
  ttsWarming,
  warmupInfo,
}: ImSettingsPopoverProps) {
  const { t } = useI18n();
  const closestIntervalMin = IM_INTERVAL_MINUTES.reduce(
    (best, candidate) => {
      const currentMin = Math.round((activeThread.proactiveIntervalSec ?? 180) / 60);
      return Math.abs(candidate - currentMin) < Math.abs(best - currentMin) ? candidate : best;
    },
    3 as (typeof IM_INTERVAL_MINUTES)[number],
  );

  const ttsStatusText = ttsWarming
    ? t("im.header.ttsWarming")
    : warmupInfo?.configured || context?.ttsConfigured
      ? t("im.header.ttsReady", { provider: warmupInfo?.provider || context?.ttsProvider || "" })
      : t("im.header.ttsUnavailable");

  return (
    <section
      aria-label={t("im.settings.title")}
      className="im-popover im-settings-popover"
      id="im-settings-popover"
      role="dialog"
    >
      <header className="im-popover__header">
        <strong className="im-popover__title">{t("im.settings.title")}</strong>
        <IconButton className="im-popover__close" label={t("common.close")} onClick={onClose}>
          <X aria-hidden size={14} />
        </IconButton>
      </header>

      <div className="im-settings-popover__controls">
        <div className="im-settings-popover__context-card">
          <span className="im-popover__section-label">{t("im.settings.contextTitle")}</span>
          <div className="im-settings-popover__context-row">
            <strong>{context?.templateName || activeThread.templateName || t("im.header.noTemplate")}</strong>
            <span>{ttsStatusText}</span>
          </div>
          {context?.templateScenario ? (
            <p className="im-settings-popover__scenario" title={context.templateScenario}>
              {context.templateScenario}
            </p>
          ) : null}
          <p className="im-settings-popover__hint-line">{t("im.settings.sharedMemoryHint")}</p>
        </div>

        <div className="im-settings-popover__im">
          <span className="im-popover__section-label">{t("im.settings.imSection")}</span>
          <div className="im-settings-popover__memory">
            <span className="im-popover__section-label">{t("im.settings.voiceFreq")}</span>
            <SegmentedRadio<ImVoiceFrequency>
              ariaLabel={t("im.settings.voiceFreq")}
              onChange={onUpdateVoiceFrequency}
              options={IM_VOICE_FREQ_ITEMS.map((item) => ({
                label: t(item.labelKey),
                value: item.value,
              }))}
              size="sm"
              value={activeThread.voiceFrequency}
            />
          </div>

          <Switch
            checked={activeThread.proactiveEnabled}
            id="im-settings-proactive"
            onChange={(event) => onUpdateProactive({ proactiveEnabled: event.currentTarget.checked })}
          >
            {t("im.settings.proactiveEnabled")}
          </Switch>

          {activeThread.proactiveEnabled ? (
            <>
              <div className="im-settings-popover__memory">
                <span className="im-popover__section-label">{t("im.settings.proactiveInterval")}</span>
                <SegmentedRadio<string>
                  ariaLabel={t("im.settings.proactiveInterval")}
                  onChange={(minutes) =>
                    onUpdateProactive({ proactiveIntervalSec: Math.max(60, Number(minutes) * 60) })
                  }
                  options={IM_INTERVAL_MINUTES.map((minutes) => ({
                    label: t("im.settings.proactiveIntervalMin", { minutes }),
                    value: String(minutes),
                  }))}
                  size="sm"
                  value={String(closestIntervalMin)}
                />
              </div>
              <Switch
                checked={activeThread.proactiveAllowCalls}
                id="im-settings-proactive-calls"
                onChange={(event) => onUpdateProactive({ proactiveAllowCalls: event.currentTarget.checked })}
              >
                {t("im.settings.proactiveAllowCalls")}
              </Switch>
            </>
          ) : null}

          <Button icon={<Sparkles aria-hidden className="button__icon" />} onClick={onTriggerProactive}>
            {t("im.settings.triggerProactiveNow")}
          </Button>
        </div>
      </div>

      <div className="im-settings-popover__actions">
        <Button icon={<SlidersHorizontal aria-hidden className="button__icon" />} onClick={onOpenThreadSettings}>
          {t("im.threadSettings.title")}
        </Button>
        <Button icon={<Trash2 aria-hidden className="button__icon" />} onClick={onClearHistory} variant="danger">
          {t("im.settings.clearHistory")}
        </Button>
      </div>
    </section>
  );
}
