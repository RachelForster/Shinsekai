import type { FocusEvent, PointerEvent } from "react";
import { CircleHelp } from "lucide-react";

const VIEWPORT_MARGIN = 8;

/** Moves a help bubble sideways until it fits the window; its arrow keeps pointing at the trigger. */
export function keepTooltipOnScreen(bubble: Element | null): void {
  if (!(bubble instanceof HTMLElement)) {
    return;
  }
  const anchor = bubble.parentElement;
  if (!anchor) {
    return;
  }
  // From the trigger and the bubble's width, not its drawn box: that one is mid-animation.
  const anchorRect = anchor.getBoundingClientRect();
  const width = bubble.offsetWidth;
  const left = anchorRect.left + anchorRect.width / 2 - width / 2;
  const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
  let shift = 0;
  if (width + VIEWPORT_MARGIN * 2 >= viewportWidth || left < VIEWPORT_MARGIN) {
    shift = VIEWPORT_MARGIN - left;
  } else if (left + width > viewportWidth - VIEWPORT_MARGIN) {
    shift = viewportWidth - VIEWPORT_MARGIN - (left + width);
  }
  bubble.style.setProperty("--tooltip-shift", `${Math.round(shift)}px`);
}

/** For a `.field-row__tooltip` wrapper: place its bubble when it is about to show. */
export function placeTooltipBubble(event: FocusEvent<HTMLElement> | PointerEvent<HTMLElement>): void {
  keepTooltipOnScreen(event.currentTarget.querySelector(".field-row__tooltip-bubble"));
}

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
    <span className="field-row__tooltip" onFocus={placeTooltipBubble} onPointerEnter={placeTooltipBubble}>
      <span aria-describedby={id} className="field-row__tooltip-trigger" tabIndex={0}>
        <CircleHelp aria-hidden className="field-row__tooltip-icon" />
      </span>
      <span className="field-row__tooltip-bubble" id={id} role="tooltip">
        {cleanText}
      </span>
    </span>
  );
}
