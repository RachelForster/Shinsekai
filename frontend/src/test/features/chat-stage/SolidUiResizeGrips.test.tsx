import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SolidUiResizeGrips } from "../../../features/chat-stage/components/SolidUiResizeGrips";
import { I18nProvider } from "../../../shared/i18n";

const desktopApiMocks = vi.hoisted(() => ({ startDesktopWindowResize: vi.fn() }));

vi.mock("../../../shared/desktop/desktopApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../shared/desktop/desktopApi")>();
  return {
    ...actual,
    startDesktopWindowResize: (direction: string) => desktopApiMocks.startDesktopWindowResize(direction),
  };
});

describe("SolidUiResizeGrips", () => {
  beforeEach(() => {
    desktopApiMocks.startDesktopWindowResize.mockResolvedValue(undefined);
  });

  afterEach(() => {
    desktopApiMocks.startDesktopWindowResize.mockReset();
  });

  it("starts a window resize from the grabbed corner with a localized title", () => {
    const { container } = render(
      <I18nProvider language="en">
        <SolidUiResizeGrips corners={["sw", "se"]} />
      </I18nProvider>,
    );
    const grips = container.querySelectorAll<HTMLElement>(".solid-ui-resize-grip");

    expect(grips).toHaveLength(2);
    expect(grips[1].title).toBe("Drag to resize the chat window");

    fireEvent.mouseDown(grips[1], { button: 0 });
    fireEvent.mouseDown(grips[0], { button: 2 });

    expect(desktopApiMocks.startDesktopWindowResize).toHaveBeenCalledTimes(1);
    expect(desktopApiMocks.startDesktopWindowResize).toHaveBeenCalledWith("SouthEast");
  });
});
