import { CircleHelp } from "lucide-react";

interface FieldHelpTooltipProps {
  id: string;
  text?: string;
}

export function FieldHelpTooltip({ id, text }: FieldHelpTooltipProps) {
  const cleanText = text?.trim();
  if (!cleanText) {
    return null;
  }
  return (
    <span className="field-row__tooltip">
      <span aria-describedby={id} className="field-row__tooltip-trigger" tabIndex={0}>
        <CircleHelp aria-hidden className="field-row__tooltip-icon" />
      </span>
      <span className="field-row__tooltip-bubble" id={id} role="tooltip">
        {cleanText}
      </span>
    </span>
  );
}
