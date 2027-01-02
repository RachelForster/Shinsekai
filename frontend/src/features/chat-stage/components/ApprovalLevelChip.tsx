import { useEffect, useRef, useState, type MouseEvent } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

import { ApprovalLevels } from "../../../entities/agent/ui/ApprovalLevels";
import type { ApprovalLevelControls } from "../../../entities/agent/useApprovalLevel";
import { useI18n, type MessageKey } from "../../../shared/i18n";
import { formatPlatformError } from "../../../shared/platform/errors";
import { StageChoiceBox } from "./StageChoiceBox";
import "./ApprovalLevelChip.css";

/** A click leaves the focus where it is, so typing in the chat goes on. */
const keepFocus = (event: MouseEvent) => event.preventDefault();

/**
 * The assistant's permission level at the dialog's lower right corner. A click opens the same element
 * upwards into the three levels; choosing one, Escape or a click elsewhere folds it again.
 */
export function ApprovalLevelChip({ approval }: { approval: ApprovalLevelControls }) {
  const { t } = useI18n();
  const root = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const { choose, error, level, pending, warning } = approval;
  const failed = !!error && !warning;
  function fold() {
    // Only a keyboard user has the focus in here; it must not vanish with the levels.
    if (root.current?.contains(document.activeElement)) current.current?.focus();
    setOpen(false);
  }
  useEffect(() => {
    if (failed) setOpen(true);
  }, [failed]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      fold();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  if (!level) return null;

  const name = t(`agent.level.${level}` as MessageKey);
  const Chevron = open ? ChevronDown : ChevronUp;
  return (
    <div
      className="approval-chip"
      data-chat-stage-hitbox="true"
      data-level={level}
      data-open={open}
      onMouseDown={keepFocus}
      ref={root}
    >
      {open ? (
        <div className="approval-chip__levels">
          <ApprovalLevels
            disabled={pending}
            level={level}
            onChoose={(next) => {
              choose(next);
              fold();
            }}
          />
          {failed ? (
            <p className="approval-chip__error" role="alert">
              {formatPlatformError(error, t)}
            </p>
          ) : null}
        </div>
      ) : null}
      <button
        aria-expanded={open}
        aria-label={t("agent.level.current", { level: name })}
        className="approval-chip__current"
        data-level={level}
        onClick={() => (open ? fold() : setOpen(true))}
        ref={current}
        title={t("agent.level.change")}
        type="button"
      >
        <i aria-hidden className="approval-levels__dot" />
        {name}
        <Chevron aria-hidden />
      </button>
    </div>
  );
}

/** What full access means, to be accepted before it is turned on. */
export function FullAccessWarning({ approval }: { approval: ApprovalLevelControls }) {
  const { t } = useI18n();
  return (
    <StageChoiceBox
      choices={[
        { label: t("agent.fullAccess.accept"), value: true },
        { label: t("agent.fullAccess.decline"), value: false },
      ]}
      closeLabel={t("agent.fullAccess.decline")}
      disabled={approval.pending}
      error={approval.error ? formatPlatformError(approval.error, t) : undefined}
      onChoose={(value) => approval.answerWarning(value === true)}
      onClose={() => approval.answerWarning(false)}
      text={t("agent.fullAccess.text")}
      title={t("agent.fullAccess.title")}
      tone="warning"
    />
  );
}
