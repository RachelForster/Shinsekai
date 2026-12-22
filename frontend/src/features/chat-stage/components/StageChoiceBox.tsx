import { useId, type ReactNode } from "react";
import { X } from "lucide-react";

import { Button, ThemeFrame } from "../../../shared/ui";
import "./AgentQuestion.css";

/**
 * Something about the assistant that the user decides, in the chat's own choice boxes above the dialog.
 * The dialog stays in sight, and nothing here takes the focus: a key meant for the chat must never
 * approve something.
 */
export function StageChoiceBox({
  children,
  choices,
  closeLabel,
  disabled,
  error,
  note,
  onChoose,
  onClose,
  text,
  title,
  tone,
}: {
  /** In place of the choices, for an answer in the user's own words. */
  children?: ReactNode;
  choices: readonly { label: string; value: unknown }[];
  closeLabel: string;
  disabled?: boolean;
  error?: string;
  note?: string;
  onChoose: (value: unknown) => void;
  onClose: () => void;
  text: string;
  title: string;
  tone?: "warning";
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={`${id}-text`}
      className="agent-question"
      data-chat-stage-hitbox="true"
      data-tone={tone}
      role="region"
    >
      <div className="agent-question__text">
        <header>
          <strong>{title}</strong>
          {note ? <span>{note}</span> : null}
          <button aria-label={closeLabel} onClick={onClose} title={closeLabel} type="button">
            <X aria-hidden />
          </button>
        </header>
        <p id={`${id}-text`}>{text}</p>
        {error ? (
          <p className="agent-question__error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      {choices.length ? (
        <div className="options-layer__scroll" role="list">
          {choices.map((choice) => (
            <div className="options-layer__item" key={String(choice.value)} role="listitem">
              <ThemeFrame prefix="chat-option" />
              <Button className="options-layer__button" disabled={disabled} onClick={() => onChoose(choice.value)}>
                {choice.label}
              </Button>
            </div>
          ))}
        </div>
      ) : null}
      {children}
    </section>
  );
}
