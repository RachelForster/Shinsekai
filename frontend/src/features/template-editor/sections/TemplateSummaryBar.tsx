import type { MouseEvent, ReactNode } from "react";
import { ChevronRight, Pencil } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import { Button } from "../../../shared/ui";

interface TemplateSummaryBarProps {
  badges?: ReactNode;
  children: ReactNode;
  editAriaLabel: string;
  onEdit: () => void;
  sectionId: string;
  title: string;
}

const INTERACTIVE_DESCENDANT_SELECTOR = "button, a, input, select, textarea, [role='button']";

/** Interactive template summary card whose entire surface opens its editor dialog. */
export function TemplateSummaryBar({
  badges,
  children,
  editAriaLabel,
  onEdit,
  sectionId,
  title,
}: TemplateSummaryBarProps) {
  const { t } = useI18n();

  const handleSectionClick = (event: MouseEvent<HTMLElement>) => {
    if (typeof window !== "undefined" && window.getSelection()?.toString().trim()) {
      return;
    }
    if (event.target instanceof Element && event.target.closest(INTERACTIVE_DESCENDANT_SELECTOR)) {
      return;
    }
    onEdit();
  };

  return (
    <section
      className="template-summary-bar template-summary-bar--interactive"
      data-interactive="true"
      data-section={sectionId}
      onClick={handleSectionClick}
    >
      <div className="template-summary-bar__header">
        <div className="template-summary-bar__title-group">
          <span className="template-panel__label">{title}</span>
          {badges}
        </div>
        <div className="template-summary-bar__action-group">
          <Button
            aria-label={editAriaLabel}
            className="template-summary-bar__edit-btn"
            icon={<Pencil aria-hidden className="button__icon" />}
            onClick={(event) => {
              event.stopPropagation();
              onEdit();
            }}
            variant="ghost"
          >
            {t("template.mode.edit")}
          </Button>
          <ChevronRight aria-hidden className="template-summary-bar__chevron" />
        </div>
      </div>
      <div className="template-summary-bar__body">{children}</div>
    </section>
  );
}
