import { ArrowLeft } from "lucide-react";
import { useLayoutEffect, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

import { useDismissOnBack } from "../../../shared/hooks/useDismissOnBack";
import { useI18n } from "../../../shared/i18n";
import { IconButton } from "../../../shared/ui";

/**
 * On a phone, what would be a popover hanging off the toolbar opens as a page of its own over the
 * stage: a title bar with a way back, and the whole screen for the content. Elsewhere (and while
 * nothing is open) the children stay where they are.
 */
export function MobileStagePage({
  anchorRef,
  children,
  onClose,
  open,
  title,
}: {
  /** Any element inside the stage; the page covers that stage. */
  anchorRef: RefObject<HTMLElement | null>;
  children: ReactNode;
  onClose: () => void;
  /** False keeps the children inline (desktop, or nothing to show). */
  open: boolean;
  title: string;
}) {
  const { t } = useI18n();
  const [stage, setStage] = useState<HTMLElement | null>(null);
  useDismissOnBack(open, onClose);

  useLayoutEffect(() => {
    setStage(open ? (anchorRef.current?.closest<HTMLElement>(".chat-stage") ?? null) : null);
  }, [anchorRef, open]);

  if (!open || !stage) {
    return <>{children}</>;
  }

  return createPortal(
    <section
      aria-label={title}
      className="mobile-stage-page"
      data-chat-stage-hitbox="true"
      data-dismissable-layer-keep="true"
      role="dialog"
    >
      <header className="mobile-stage-page__bar">
        <IconButton className="mobile-stage-page__back" label={t("common.back")} onClick={onClose}>
          <ArrowLeft aria-hidden />
        </IconButton>
        <strong className="mobile-stage-page__title">{title}</strong>
      </header>
      <div className="mobile-stage-page__body">{children}</div>
    </section>,
    stage,
  );
}
