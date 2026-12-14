// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SolidUiResizeGrips } from "../../../features/chat-stage/components/SolidUiResizeGrips";
import { StandaloneDesktopResizeHandles } from "../../../features/chat-stage/components/StageHudLayers";
import { I18nProvider } from "../../../shared/i18n";

const desktopApiMocks = vi.hoisted(() => ({ startDesktopWindowResize: vi.fn() }));

vi.mock("../../../shared/desktop/desktopApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../shared/desktop/desktopApi")>();
  return {
    ...actual,
    startDesktopWindowResize: (direction: string) => desktopApiMocks.startDesktopWindowResize(direction),
    startDesktopWindowAspectResize: (direction: string, chromeHeight?: number) =>
      desktopApiMocks.startDesktopWindowResize(direction, chromeHeight),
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
    expect(desktopApiMocks.startDesktopWindowResize).toHaveBeenCalledWith("SouthEast", 0);
  });

  it("leaves the fixed window top bar out of the proportional resize", () => {
    const { container } = render(
      <I18nProvider language="en">
        <div className="chat-stage-window">
          <div className="chat-stage-window__topbar" />
          <StandaloneDesktopResizeHandles hidden={false} />
          <main className="chat-stage">
            <SolidUiResizeGrips corners={["se"]} />
          </main>
        </div>
      </I18nProvider>,
    );
    const topBar = container.querySelector(".chat-stage-window__topbar") as HTMLElement;
    vi.spyOn(topBar, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1280, 38));

    fireEvent.mouseDown(container.querySelector(".solid-ui-resize-grip--se")!, { button: 0 });
    fireEvent.mouseDown(container.querySelector(".desktop-resize-handle--nw")!, { button: 0 });

    expect(desktopApiMocks.startDesktopWindowResize.mock.calls).toEqual([
      ["SouthEast", 38],
      ["NorthWest", 38],
    ]);
  });
});

describe("resize grip stylesheet", () => {
  it("disables the input bar's grips while the bar is auto-hidden", () => {
    const css = readFileSync("src/features/chat-stage/styles/resize-grips.css", "utf8");
    expect(css).toMatch(
      /\.input-layer\[data-auto-hide="true"\]\[data-visible="false"\]\s+\.solid-ui-resize-grip\s*\{\s*pointer-events:\s*none;/,
    );
  });
});
