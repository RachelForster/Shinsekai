import type { KeyboardEvent } from "react";
import { Check } from "lucide-react";

import { useI18n, type MessageKey } from "../../../shared/i18n";
import type { AgentApprovalLevel } from "../../../shared/platform/agentTypes";
import { APPROVAL_LEVELS } from "../useApprovalLevel";
import "./ApprovalLevels.css";

const STEP: Record<string, number> = { ArrowDown: 1, ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1 };

/** The arrow keys only move between the levels; a level is chosen with Enter, Space or a click. */
function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  const step = STEP[event.key];
  if (!step) return;
  event.preventDefault();
  const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=radio]")];
  const index = rows.indexOf(document.activeElement as HTMLButtonElement);
  rows[(index + step + rows.length) % rows.length].focus();
}

/** The three permission levels, each with what it means. */
export function ApprovalLevels({
  disabled,
  level,
  onChoose,
}: {
  disabled?: boolean;
  level: AgentApprovalLevel;
  onChoose: (level: AgentApprovalLevel) => void;
}) {
  const { t } = useI18n();
  return (
    <div aria-label={t("agent.level.title")} className="approval-levels" onKeyDown={moveFocus} role="radiogroup">
      {APPROVAL_LEVELS.map((value) => (
        <button
          aria-checked={value === level}
          className="approval-levels__row"
          data-level={value}
          disabled={disabled}
          key={value}
          onClick={() => onChoose(value)}
          role="radio"
          tabIndex={value === level ? 0 : -1}
          type="button"
        >
          <i aria-hidden className="approval-levels__dot" />
          <span>
            <strong>{t(`agent.level.${value}` as MessageKey)}</strong>
            <small>{t(`agent.level.${value}.description` as MessageKey)}</small>
          </span>
          {value === level ? <Check aria-hidden /> : null}
        </button>
      ))}
    </div>
  );
}
