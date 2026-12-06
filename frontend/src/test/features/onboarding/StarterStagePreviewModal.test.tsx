import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { StarterStagePreviewModal } from "../../../features/onboarding/preview/StarterStagePreviewModal";
import { I18nProvider } from "../../../shared/i18n";

describe("StarterStagePreviewModal", () => {
  it("walks through interactive branching choices, switches expressions & transparent mode, and replays", () => {
    const onClose = vi.fn();
    const onConfigureApi = vi.fn();

    render(
      <I18nProvider language="en">
        <StarterStagePreviewModal onClose={onClose} onConfigureApi={onConfigureApi} open />
      </I18nProvider>,
    );

    expect(screen.getByText("Affinity 24")).toBeInTheDocument();
    expect(screen.getByText("Sync 38%")).toBeInTheDocument();
    expect(screen.getByText(/Welcome to the Starlight Observatory/)).toBeInTheDocument();

    const expressionButtons = [
      "Warm Wave",
      "Happy Smile",
      "Shy Blush",
      "Curious",
      "Thoughtful",
      "Surprised",
      "Gentle Comfort",
      "Playful Wink",
      "Cute Pout",
      "Serious Guide",
    ];
    for (const label of expressionButtons) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
    }

    fireEvent.click(screen.getByRole("button", { name: "Shy Blush" }));
    expect(screen.getByRole("button", { name: "Shy Blush" })).toHaveAttribute("aria-pressed", "true");
    expect((screen.getByAltText("Hoshina") as HTMLImageElement).src).toContain("hoshina_03_shy");

    fireEvent.click(screen.getByRole("button", { name: /How can I connect an AI model/i }));
    expect(screen.getByText("Affinity 30")).toBeInTheDocument();
    expect(screen.getByText("Sync 52%")).toBeInTheDocument();
    expect(screen.getByText(/free-tier LLM presets/i)).toBeInTheDocument();

    const stage = screen.getByTestId("starter-preview-stage");
    fireEvent.click(screen.getByRole("button", { name: "Transparent Pet View" }));
    expect(stage).toHaveAttribute("data-transparent", "true");

    fireEvent.click(screen.getByRole("button", { name: "Replay Prologue" }));
    expect(screen.getByText("Affinity 24")).toBeInTheDocument();
    expect(stage).not.toHaveAttribute("data-transparent", "true");

    fireEvent.click(screen.getByRole("button", { name: "Configure AI Model" }));
    expect(onConfigureApi).toHaveBeenCalledTimes(1);
  });
});
