import type { KeyboardEvent, MouseEvent } from "react";
import { Check, Clock, Coins, Gauge, Heart, Shield, Sparkles, Star, Target, Zap, type LucideIcon } from "lucide-react";

import { startDesktopWindowResize, type DesktopResizeDirection } from "../../../shared/desktop/desktopApi";
import { useI18n } from "../../../shared/i18n";
import type { ChatOption, ChatStat, ChatToolConfirmation } from "../../../shared/platform/types";
import { Button, ThemeFrame } from "../../../shared/ui";
import { classNames, layerClassName } from "../chatStageUtils";
import { chatOptionKey } from "../state/behaviorCommands";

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
      label: t("chat.toolConfirmation.confirm", {
        tool: confirmation.toolName,
      }),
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
                <small className="options-layer__detail">{confirmation.detail}</small>
              ) : null}
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function BusyLayer({ hidden, text }: { hidden: boolean; text?: string }) {
  if (hidden || !text) {
    return null;
  }
  return (
    <div
      aria-hidden={hidden}
      className={layerClassName("chat-stage__busy", hidden)}
      data-chat-stage-hitbox="true"
      hidden={hidden}
      role="status"
    >
      {text}
    </div>
  );
}

export function NotificationLayer({
  hidden,
  spritesVisible,
  text,
}: {
  hidden: boolean;
  spritesVisible: boolean;
  text?: string;
}) {
  if (hidden || !text) {
    return null;
  }
  return (
    <div
      aria-hidden={hidden}
      className={layerClassName("chat-stage__notification", hidden)}
      data-chat-stage-hitbox="true"
      data-sprites-visible={spritesVisible ? "true" : "false"}
      hidden={hidden}
      role="status"
    >
      {text}
    </div>
  );
}

const statIcons: Record<ChatStat["icon"], LucideIcon> = {
  clock: Clock,
  coins: Coins,
  gauge: Gauge,
  heart: Heart,
  shield: Shield,
  sparkles: Sparkles,
  star: Star,
  target: Target,
  zap: Zap,
};

function formatStatNumber(value: number) {
  if (Number.isInteger(value)) {
    return String(value);
  }
  return value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

export function StatLayer({ stats }: { stats: ChatStat[] }) {
  const { t } = useI18n();
  if (!stats.length) {
    return null;
  }
  return (
    <aside aria-label={t("chat.stats.label")} className="stat-layer" role="status">
      {stats.map((stat, index) => {
        const Icon = statIcons[stat.icon] ?? Gauge;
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

export function TokenUsageLayer({ hidden, text }: { hidden: boolean; text?: string }) {
  const { t } = useI18n();
  if (hidden || !text) {
    return null;
  }
  const segments = tokenUsageSegments(text);
  return (
    <section className="token-usage-layer" data-chat-stage-hitbox="true" role="status">
      <span className="token-usage-layer__title">{t("chat.toolbar.tokens")}</span>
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
    </section>
  );
}

const desktopResizeHandles: Array<{ className: string; direction: DesktopResizeDirection }> = [
  { className: "desktop-resize-handle--n", direction: "North" },
  { className: "desktop-resize-handle--e", direction: "East" },
  { className: "desktop-resize-handle--s", direction: "South" },
  { className: "desktop-resize-handle--w", direction: "West" },
  { className: "desktop-resize-handle--ne", direction: "NorthEast" },
  { className: "desktop-resize-handle--nw", direction: "NorthWest" },
  { className: "desktop-resize-handle--se", direction: "SouthEast" },
  { className: "desktop-resize-handle--sw", direction: "SouthWest" },
];

export function StandaloneDesktopResizeHandles({ hidden }: { hidden: boolean }) {
  if (hidden) {
    return null;
  }

  const handleResizeStart = (direction: DesktopResizeDirection) => (event: MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    void startDesktopWindowResize(direction).catch((error) => {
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
