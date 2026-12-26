import { useRef, type KeyboardEvent, type MouseEvent } from "react";
import { ArrowLeft, Check } from "lucide-react";

import { startDesktopWindowAspectResize, type DesktopResizeCorner } from "../../../shared/desktop/desktopApi";
import { useI18n } from "../../../shared/i18n";
import { UsageCostPanel } from "./UsageCostPanel";
import type { ChatOption, ChatStat, ChatToolConfirmation } from "../../../shared/platform/types";
import { Button, IconButton, ThemeFrame } from "../../../shared/ui";
import { classNames, layerClassName } from "../chatStageUtils";
import { usePhoneStagePanel } from "../hooks/usePhoneStagePanel";
import { chatOptionKey } from "../state/behaviorCommands";
import { formatStatNumber, statIcon } from "./statDisplay";
import { toolConfirmationLabel } from "./toolConfirmationLabel";
import { measureWindowChromeHeight } from "./windowChromeHeight";

export { BusyLayer, NotificationLayer } from "./StageStatusPills";

export function OptionsLayer({
  hidden,
  onSelect,
  options,
  readOnly = false,
  selectedIndex,
}: {
  hidden: boolean;
  onSelect: (option: ChatOption) => void;
  options: ChatOption[];
  readOnly?: boolean;
  selectedIndex?: number | null;
}) {
  const { t } = useI18n();
  if (hidden || !options.length) {
    return null;
  }
  return (
    <div
      aria-hidden={hidden}
      className={layerClassName("options-layer", hidden)}
      data-chat-stage-hitbox="true"
      hidden={hidden}
    >
      <div aria-label={t("chat.options.label")} className="options-layer__scroll" role="list">
        {options.map((option, index) => {
          const label = typeof option === "string" ? option : option.label;
          const disabled = readOnly || (typeof option !== "string" && !option.enabled);
          const selected = readOnly && selectedIndex === index;
          const key = chatOptionKey(option);
          return (
            <div
              className="options-layer__item"
              data-replay-selected={selected ? "true" : undefined}
              key={key}
              role="listitem"
            >
              <ThemeFrame prefix="chat-option" />
              <Button
                className="options-layer__button"
                disabled={disabled}
                aria-pressed={readOnly ? selected : undefined}
                onClick={() => {
                  if (!readOnly) onSelect(option);
                }}
                onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
                  if (event.key !== "Enter" || event.nativeEvent.isComposing) {
                    return;
                  }
                  event.preventDefault();
                  event.stopPropagation();
                  if (!readOnly) onSelect(option);
                }}
              >
                {selected && <Check aria-hidden className="button__icon" />}
                {label}
                {selected && <small className="options-layer__detail">{t("chat.replay.selected")}</small>}
              </Button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ToolConfirmationLayer({
  confirmation,
  onResolve,
}: {
  confirmation: ChatToolConfirmation;
  onResolve: (action: "confirm" | "cancel") => void;
}) {
  const { t } = useI18n();
  const choices = [
    {
      action: "cancel" as const,
      label: t("common.cancel"),
    },
    {
      action: "confirm" as const,
      label: toolConfirmationLabel(confirmation.toolName, t),
    },
  ];
  return (
    <div className="options-layer" data-chat-stage-hitbox="true">
      <div aria-label={t("chat.toolConfirmation.label")} className="options-layer__scroll" role="list">
        {choices.map((choice, index) => (
          <div className="options-layer__item" key={choice.action} role="listitem">
            <ThemeFrame prefix="chat-option" />
            <Button autoFocus={index === 0} className="options-layer__button" onClick={() => onResolve(choice.action)}>
              <span>{choice.label}</span>
              {choice.action === "confirm" && confirmation.detail ? (
                <small className="options-layer__detail options-layer__detail--summary" title={confirmation.detail}>
                  {confirmation.detail}
                </small>
              ) : null}
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function StatLayer({ stats }: { stats: ChatStat[] }) {
  const { t } = useI18n();
  if (!stats.length) {
    return null;
  }
  return (
    <aside aria-label={t("chat.stats.label")} className="stat-layer" role="status">
      {stats.map((stat, index) => {
        const Icon = statIcon(stat);
        const hasRange = typeof stat.max === "number" && Number.isFinite(stat.max) && stat.max > 0;
        const progressValue = hasRange ? Math.min(Math.max(stat.value, 0), stat.max as number) : undefined;
        return (
          <article className="stat-layer__item" data-icon={stat.icon} key={`${stat.label}-${index}`}>
            <span aria-hidden className="stat-layer__icon">
              <Icon />
            </span>
            <span className="stat-layer__label">{stat.label}</span>
            <output className="stat-layer__value">
              {formatStatNumber(stat.value)}
              {hasRange ? <span className="stat-layer__maximum"> / {formatStatNumber(stat.max as number)}</span> : null}
            </output>
            {hasRange ? (
              <progress aria-label={stat.label} className="stat-layer__progress" max={stat.max} value={progressValue} />
            ) : null}
          </article>
        );
      })}
    </aside>
  );
}

function tokenUsageSegments(text: string) {
  return text
    .split(/\n|\|/g)
    .map((segment) => segment.trim())
    .filter(Boolean);
}

interface TokenUsageProps {
  /** On a phone the panel covers the stage. */
  coversStage?: boolean;
  onClose?: () => void;
  text?: string;
}

export function TokenUsageLayer({ hidden, ...props }: TokenUsageProps & { hidden: boolean }) {
  return hidden ? null : <TokenUsagePanel {...props} />;
}

function TokenUsagePanel({ coversStage = false, onClose, text }: TokenUsageProps) {
  const { t } = useI18n();
  const closeRef = useRef<HTMLButtonElement | null>(null);
  usePhoneStagePanel(closeRef, coversStage, onClose);
  const segments = tokenUsageSegments(text ?? "");
  if (coversStage) {
    return (
      <section
        aria-label={t("chat.usage.title")}
        className="token-usage-layer"
        data-chat-stage-hitbox="true"
        role="dialog"
      >
        <header className="mobile-stage-page__bar">
          <IconButton
            className="mobile-stage-page__back token-usage-layer__back"
            label={t("common.back")}
            onClick={onClose}
            ref={closeRef}
          >
            <ArrowLeft aria-hidden />
          </IconButton>
          <strong className="mobile-stage-page__title">{t("chat.usage.title")}</strong>
        </header>
        <div className="mobile-stage-page__body">
          {segments.length ? (
            <p className="token-usage-layer__context">
              <span>{t("chat.usage.context")}</span>
              {segments.join(" · ")}
            </p>
          ) : null}
          <UsageCostPanel currentChat initialRange="all" phoneLayout />
        </div>
      </section>
    );
  }
  return (
    <section className="token-usage-layer" data-chat-stage-hitbox="true" role="status">
      {text ? (
        <>
          <span className="token-usage-layer__title" title={t("chat.usage.contextHint")}>
            {t("chat.usage.context")}
          </span>
          <div className="token-usage-layer__content">
            {segments.length > 1 ? (
              segments.map((segment, index) => (
                <span className="token-usage-layer__chip" key={`${segment}-${index}`}>
                  {segment}
                </span>
              ))
            ) : (
              <span className="token-usage-layer__raw">{text}</span>
            )}
          </div>
        </>
      ) : null}
      {onClose ? (
        <button
          aria-label={t("chat.usage.close")}
          className="token-usage-layer__close"
          onClick={onClose}
          ref={closeRef}
          type="button"
        >
          ×
        </button>
      ) : null}
      <UsageCostPanel currentChat initialRange="all" phoneLayout={false} />
    </section>
  );
}

// Corners only: the window keeps its proportions, so the stage always scales as one piece.
const desktopResizeHandles: Array<{ className: string; direction: DesktopResizeCorner }> = [
  { className: "desktop-resize-handle--ne", direction: "NorthEast" },
  { className: "desktop-resize-handle--nw", direction: "NorthWest" },
  { className: "desktop-resize-handle--se", direction: "SouthEast" },
  { className: "desktop-resize-handle--sw", direction: "SouthWest" },
];

export function StandaloneDesktopResizeHandles({ hidden }: { hidden: boolean }) {
  if (hidden) {
    return null;
  }

  const handleResizeStart = (direction: DesktopResizeCorner) => (event: MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    void startDesktopWindowAspectResize(direction, measureWindowChromeHeight(event.currentTarget)).catch((error) => {
      console.error("Desktop chat window resize failed", error);
    });
  };

  return (
    <div aria-hidden className="desktop-resize-handles">
      {desktopResizeHandles.map((handle) => (
        <div
          className={classNames("desktop-resize-handle", handle.className)}
          data-chat-stage-hitbox="true"
          key={handle.direction}
          onMouseDown={handleResizeStart(handle.direction)}
        />
      ))}
    </div>
  );
}
