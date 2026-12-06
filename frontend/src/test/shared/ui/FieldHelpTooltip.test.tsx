import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { FieldHelpTooltip } from "../../../shared/ui";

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
});
