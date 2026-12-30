import { useCallback, useId, useRef, useState, type ReactNode } from "react";
import { ChevronLeft } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import type { ChatStat } from "../../../shared/platform/types";
import { useDismissableLayer } from "../hooks/useDismissableLayer";
import { formatStatNumber, statIcon } from "./statDisplay";
import "./PhoneStageTopBar.css";

/** How many stats fit on the button; the panel under the bar lists all of them. */
const STATS_ON_BUTTON = 2;

function statRange(stat: ChatStat): number | undefined {
  return typeof stat.max === "number" && Number.isFinite(stat.max) && stat.max > 0 ? stat.max : undefined;
}

/**
 * The stage's top bar on a phone: back, who is on the stage and what they are doing, and a button
 * with the stats that opens them as a panel under the bar.
 */
export function PhoneStageTopBar({
  children,
  hidden,
  name,
  offline = false,
  onBack,
  stats,
  status,
}: {
  /** Dialogs and popovers the bar hosts without showing a button for them. */
  children?: ReactNode;
  hidden: boolean;
  name?: string;
  /** The status is about a lost or missing connection. */
  offline?: boolean;
  onBack?: () => void;
  stats: readonly ChatStat[];
  status: string;
}) {
  const { t } = useI18n();
  const panelId = useId();
  const rootRef = useRef<HTMLElement | null>(null);
  const [statsOpen, setStatsOpen] = useState(false);
  const closeStats = useCallback(() => setStatsOpen(false), []);
  useDismissableLayer({ active: statsOpen, onDismiss: closeStats, rootRef });

  if (hidden) {
    return null;
  }

  const panelShown = statsOpen && stats.length > 0;
  const summary = stats.map((stat) => `${stat.label} ${formatStatNumber(stat.value)}`).join(", ");

  return (
    <header className="phone-stage-top-bar" data-chat-stage-hitbox="true" ref={rootRef}>
      {onBack ? (
        <button aria-label={t("common.back")} className="phone-stage-top-bar__back" onClick={onBack} type="button">
          <ChevronLeft aria-hidden />
        </button>
      ) : null}
      <div className="phone-stage-top-bar__title">
        {name ? <strong className="phone-stage-top-bar__name">{name}</strong> : null}
        <span className="phone-stage-top-bar__status" data-offline={offline ? "true" : undefined} role="status">
          {status}
        </span>
      </div>
      {stats.length > 0 ? (
        <button
          aria-controls={panelId}
          aria-expanded={panelShown}
          aria-label={t(panelShown ? "chat.mobile.statsHide" : "chat.mobile.statsShow", { summary })}
          className="phone-stage-top-bar__stats"
          onClick={() => setStatsOpen((current) => !current)}
          type="button"
        >
          {stats.slice(0, STATS_ON_BUTTON).map((stat, index) => {
            const Icon = statIcon(stat);
            return (
              <span className="phone-stage-top-bar__stat" data-icon={stat.icon} key={`${stat.label}-${index}`}>
                <Icon aria-hidden />
                {formatStatNumber(stat.value)}
              </span>
            );
          })}
        </button>
      ) : null}
      {panelShown ? (
        <section aria-label={t("chat.stats.label")} className="phone-stage-top-bar__panel" id={panelId}>
          {stats.map((stat, index) => {
            const max = statRange(stat);
            return (
              <div className="phone-stage-top-bar__row" key={`${stat.label}-${index}`}>
                <span className="phone-stage-top-bar__row-label">{stat.label}</span>
                <output className="phone-stage-top-bar__row-value">
                  {formatStatNumber(stat.value)}
                  {max === undefined ? null : ` / ${formatStatNumber(max)}`}
                </output>
                {max === undefined ? null : (
                  <progress
                    aria-label={stat.label}
                    className="phone-stage-top-bar__row-bar"
                    max={max}
                    value={Math.min(Math.max(stat.value, 0), max)}
                  />
                )}
              </div>
            );
          })}
        </section>
      ) : null}
      {children}
    </header>
  );
}
