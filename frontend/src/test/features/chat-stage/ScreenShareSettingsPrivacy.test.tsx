/// <reference types="vitest/jsdom" />

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ScreenShareSettingsDialog } from "../../../features/chat-stage/components/ScreenShareSettingsDialog";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";

type DialogProps = ComponentProps<typeof ScreenShareSettingsDialog>;

function renderDialog(props: Partial<DialogProps> = {}) {
  return render(
    <I18nProvider language="en">
      <ScreenShareSettingsDialog
        ocrEnabled
        onClose={() => {}}
        onScopeChange={() => {}}
        scope={{ mode: "bottom" }}
        stream={{} as MediaStream}
        {...props}
      />
    </I18nProvider>,
  );
}

describe("screen share settings privacy", () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("says when excluded windows hold frames back or are blacked out", () => {
    const { rerender } = renderDialog({
      framePrivacy: { blocked: true, maskedRegions: 0, reason: "cannot_place_windows" },
    });
    expect(screen.getByRole("status")).toHaveTextContent(/screen frames are not being sent/);

    rerender(
      <I18nProvider language="en">
        <ScreenShareSettingsDialog
          framePrivacy={{ blocked: false, maskedRegions: 2, reason: "" }}
          ocrEnabled
          onClose={() => {}}
          onScopeChange={() => {}}
          scope={{ mode: "bottom" }}
          stream={{} as MediaStream}
        />
      </I18nProvider>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Excluded windows are blacked out before frames are sent.");
  });

  it("stays quiet when nothing is excluded", () => {
    renderDialog({ framePrivacy: { blocked: false, maskedRegions: 0, reason: "" } });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("offers an explicit pause and says when capture is paused", () => {
    const onCapturePausedChange = vi.fn();
    const { rerender } = renderDialog({ onCapturePausedChange });
    const pause = screen.getByRole("button", { name: "Pause capture" });
    expect(pause).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(pause);
    expect(onCapturePausedChange).toHaveBeenLastCalledWith(true);

    rerender(
      <I18nProvider language="en">
        <ScreenShareSettingsDialog
          capturePaused
          ocrEnabled
          onCapturePausedChange={onCapturePausedChange}
          onClose={() => {}}
          onScopeChange={() => {}}
          scope={{ mode: "bottom" }}
          stream={{} as MediaStream}
        />
      </I18nProvider>,
    );
    const resume = screen.getByRole("button", { name: "Resume capture" });
    expect(resume).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("status")).toHaveTextContent(/Capture is paused/);
    fireEvent.click(resume);
    expect(onCapturePausedChange).toHaveBeenLastCalledWith(false);
  });
});
