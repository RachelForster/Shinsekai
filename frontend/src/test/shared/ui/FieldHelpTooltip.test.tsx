import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { FieldHelpTooltip, keepTooltipOnScreen } from "../../../shared/ui";

const VIEWPORT = 390;

/** A help bubble of `width` whose trigger is centred at `triggerX`, in a window `VIEWPORT` wide. */
function placedShift(triggerX: number, width = 280): string {
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: VIEWPORT });
  const anchor = document.createElement("span");
  const bubble = document.createElement("span");
  anchor.append(bubble);
  anchor.getBoundingClientRect = () => ({ left: triggerX - 8, width: 16 }) as DOMRect;
  Object.defineProperty(bubble, "offsetWidth", { configurable: true, value: width });
  keepTooltipOnScreen(bubble);
  return bubble.style.getPropertyValue("--tooltip-shift");
}

describe("FieldHelpTooltip", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders nothing when text is missing or whitespace only", () => {
    const { container, rerender } = render(<FieldHelpTooltip id="help-empty" text="" />);
    expect(container).toBeEmptyDOMElement();

    rerender(<FieldHelpTooltip id="help-spaces" text="   " />);
    expect(container).toBeEmptyDOMElement();

    rerender(<FieldHelpTooltip id="help-undefined" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders keyboard-focusable trigger linked to a tooltip bubble", () => {
    const { container } = render(<FieldHelpTooltip id="field-help-id" text="  Controls synthesis latency mode.  " />);

    const tooltip = screen.getByRole("tooltip", { hidden: true });
    expect(tooltip).toHaveAttribute("id", "field-help-id");
    expect(tooltip).toHaveTextContent("Controls synthesis latency mode.");

    const trigger = container.querySelector(".field-row__tooltip-trigger");
    expect(trigger).not.toBeNull();
    expect(trigger).toHaveAttribute("tabindex", "0");
    expect(trigger).toHaveAttribute("aria-describedby", "field-help-id");
  });

  it("moves a bubble that would leave the window back inside it, 8px from the edge", () => {
    // Centred on the trigger it would span 228..508: it moves left until its right edge is at 382.
    expect(placedShift(368)).toBe("-126px");
    // Centred it would start at -120: it moves right to start at 8.
    expect(placedShift(20)).toBe("128px");
    expect(placedShift(195)).toBe("0px");
    // Wider than the window allows: it starts at the left margin.
    expect(placedShift(300, 380)).toBe("-102px");
    keepTooltipOnScreen(null);
  });

  it("places the bubble when the trigger is pointed at or focused", () => {
    Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: VIEWPORT });
    const { container } = render(<FieldHelpTooltip id="edge-help" text="Long help text." />);
    const wrapper = container.querySelector(".field-row__tooltip") as HTMLElement;
    const bubble = screen.getByRole("tooltip", { hidden: true });
    wrapper.getBoundingClientRect = () => ({ left: 360, width: 16 }) as DOMRect;
    Object.defineProperty(bubble, "offsetWidth", { configurable: true, value: 280 });

    fireEvent.pointerEnter(wrapper);
    expect(bubble.style.getPropertyValue("--tooltip-shift")).toBe("-126px");

    bubble.style.removeProperty("--tooltip-shift");
    fireEvent.focus(container.querySelector(".field-row__tooltip-trigger") as HTMLElement);
    expect(bubble.style.getPropertyValue("--tooltip-shift")).toBe("-126px");
  });
});
