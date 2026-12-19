import { LoaderCircle } from "lucide-react";

import type { ImActionController, ImControllerContext } from "../types";

export interface ImActionButtonProps {
  className?: string;
  controller: ImActionController;
  ctx: ImControllerContext;
}

export function ImActionButton({ className = "", controller, ctx }: ImActionButtonProps) {
  const buttonState = controller.getState ? controller.getState(ctx) : {};
  if (buttonState.hidden) {
    return null;
  }

  const label = ctx.t(buttonState.labelKey ?? controller.labelKey);
  const active = Boolean(buttonState.active);
  const loading = Boolean(buttonState.loading);
  const disabled = Boolean(buttonState.disabled) || loading;
  const Icon = active && controller.activeIcon ? controller.activeIcon : controller.icon;
  const hasBadge = Boolean(buttonState.badge);

  return (
    <button
      aria-busy={loading || undefined}
      aria-expanded={controller.popoverId ? ctx.openPopover === controller.popoverId : undefined}
      aria-haspopup={controller.popoverId ? "dialog" : undefined}
      aria-label={label}
      aria-pressed={controller.getState && buttonState.active !== undefined ? active : undefined}
      className={["im-action-btn", className].filter(Boolean).join(" ")}
      data-active={active ? "true" : "false"}
      data-controller-id={controller.id}
      data-slot={controller.slot}
      disabled={disabled}
      onClick={() => void controller.execute(ctx)}
      title={label}
      type="button"
    >
      {loading ? (
        <LoaderCircle aria-hidden className="im-action-btn__icon im-action-btn__spinner" size={17} />
      ) : (
        <Icon aria-hidden className="im-action-btn__icon" size={17} />
      )}
      {hasBadge ? (
        <span aria-hidden className="im-action-btn__badge">
          {typeof buttonState.badge === "number" ? buttonState.badge : null}
        </span>
      ) : null}
    </button>
  );
}
