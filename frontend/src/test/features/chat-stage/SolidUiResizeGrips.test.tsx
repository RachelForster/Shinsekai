// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { act, fireEvent, render } from "@testing-library/react";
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

function renderTransparentHost({
  autoHide,
  background = "transparent",
  corners = ["nw", "ne"] as const,
  miniAvatar = "false",
  standaloneDesktop = "true",
  visible,
}: {
  autoHide?: "true" | "false";
  background?: "transparent" | "media";
  corners?: readonly ("nw" | "ne" | "sw" | "se")[];
  miniAvatar?: "true" | "false";
  standaloneDesktop?: "true" | "false";
  visible?: "true" | "false";
} = {}) {
  const result = render(
    <I18nProvider language="en">
      <div className="chat-stage-window" data-standalone-desktop={standaloneDesktop}>
        <main className="chat-stage" data-background={background} data-mini-avatar={miniAvatar}>
          <div
            className={corners.includes("sw") ? "input-layer" : "dialog-layer"}
            data-auto-hide={autoHide}
            data-visible={visible}
          >
            <SolidUiResizeGrips corners={corners} />
          </div>
        </main>
      </div>
    </I18nProvider>,
  );

  const rim = result.container.querySelector(".solid-ui-resize-rim") as HTMLSpanElement;
  vi.spyOn(rim, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 200, 800, 120));
  Object.defineProperty(rim, "offsetWidth", { configurable: true, value: 800 });
  Object.defineProperty(rim, "offsetHeight", { configurable: true, value: 120 });

  return {
    ...result,
    inputLayer: result.container.querySelector(".input-layer") as HTMLElement | null,
    rim,
    stage: result.container.querySelector(".chat-stage") as HTMLElement,
    stageWindow: result.container.querySelector(".chat-stage-window") as HTMLElement,
  };
}

function flushAnimationFrame() {
  act(() => {
    vi.advanceTimersByTime(16);
  });
}

describe("SolidUiResizeGrips", () => {
  beforeEach(() => {
    desktopApiMocks.startDesktopWindowResize.mockResolvedValue(undefined);
    vi.stubGlobal("PointerEvent", MouseEvent);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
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

  it("illuminates the border proximity rim light near active corners on transparent standalone stages", () => {
    const { rim } = renderTransparentHost();

    fireEvent.pointerMove(window, { clientX: 108, clientY: 206 });
    flushAnimationFrame();

    expect(rim.style.getPropertyValue("--rim-x")).toBe("8.0px");
    expect(rim.style.getPropertyValue("--rim-y")).toBe("6.0px");
    expect(Number(rim.style.getPropertyValue("--rim-opacity"))).toBe(1);
    expect(rim.dataset.engaged).toBe("true");

    fireEvent.pointerMove(window, { clientX: 500, clientY: 260 });
    flushAnimationFrame();

    expect(rim.style.getPropertyValue("--rim-opacity")).toBe("");
    expect(rim.dataset.engaged).toBeUndefined();
  });

  it("does not track or light the rim on media backgrounds, non-standalone hosts, or mini avatar stages", () => {
    const media = renderTransparentHost({ background: "media" });
    fireEvent.pointerMove(window, { clientX: 108, clientY: 206 });
    flushAnimationFrame();
    expect(media.rim.style.getPropertyValue("--rim-opacity")).toBe("");
    media.unmount();

    const embedded = renderTransparentHost({ standaloneDesktop: "false" });
    fireEvent.pointerMove(window, { clientX: 108, clientY: 206 });
    flushAnimationFrame();
    expect(embedded.rim.style.getPropertyValue("--rim-opacity")).toBe("");
    embedded.unmount();

    const mini = renderTransparentHost({ miniAvatar: "true" });
    fireEvent.pointerMove(window, { clientX: 108, clientY: 206 });
    flushAnimationFrame();
    expect(mini.rim.style.getPropertyValue("--rim-opacity")).toBe("");
  });

  it("reacts to data-background mutations by clearing or activating the rim light", async () => {
    const { rim, stage } = renderTransparentHost({ background: "transparent" });

    fireEvent.pointerMove(window, { clientX: 108, clientY: 206 });
    flushAnimationFrame();
    expect(rim.dataset.engaged).toBe("true");

    stage.dataset.background = "media";
    await act(async () => {});

    expect(rim.style.getPropertyValue("--rim-opacity")).toBe("");
    expect(rim.dataset.engaged).toBeUndefined();

    // While media is active, pointer moves remain ignored.
    fireEvent.pointerMove(window, { clientX: 108, clientY: 206 });
    flushAnimationFrame();
    expect(rim.style.getPropertyValue("--rim-opacity")).toBe("");

    stage.dataset.background = "transparent";
    await act(async () => {});

    fireEvent.pointerMove(window, { clientX: 108, clientY: 206 });
    flushAnimationFrame();
    expect(rim.dataset.engaged).toBe("true");
  });

  it("suppresses the rim light while an auto-hidden input bar is hidden and resumes when shown", async () => {
    const { inputLayer, rim } = renderTransparentHost({
      autoHide: "true",
      corners: ["sw", "se"],
      visible: "false",
    });

    fireEvent.pointerMove(window, { clientX: 892, clientY: 312 });
    flushAnimationFrame();
    expect(rim.style.getPropertyValue("--rim-opacity")).toBe("");

    inputLayer!.dataset.visible = "true";
    await act(async () => {});

    fireEvent.pointerMove(window, { clientX: 892, clientY: 312 });
    flushAnimationFrame();
    expect(rim.dataset.engaged).toBe("true");
  });

  it("clears the rim light on window blur and document mouseleave", () => {
    const { rim } = renderTransparentHost();

    fireEvent.pointerMove(window, { clientX: 108, clientY: 206 });
    flushAnimationFrame();
    expect(rim.dataset.engaged).toBe("true");

    fireEvent.blur(window);
    expect(rim.style.getPropertyValue("--rim-opacity")).toBe("");
    expect(rim.dataset.engaged).toBeUndefined();

    fireEvent.pointerMove(window, { clientX: 892, clientY: 206 });
    flushAnimationFrame();
    expect(rim.dataset.engaged).toBe("true");

    fireEvent.mouseLeave(document);
    expect(rim.style.getPropertyValue("--rim-opacity")).toBe("");
    expect(rim.dataset.engaged).toBeUndefined();
  });
});

describe("resize grip stylesheet", () => {
  it("disables the input bar's grips while the bar is auto-hidden", () => {
    const css = readFileSync("src/features/chat-stage/styles/resize-grips.css", "utf8");
    expect(css).toMatch(
      /\.input-layer\[data-auto-hide="true"\]\[data-visible="false"\]\s+\.solid-ui-resize-grip\s*\{\s*pointer-events:\s*none;/,
    );
  });

  it("removes diagonal corner tick lines and gates grips and rim light to transparent backgrounds", () => {
    const css = readFileSync("src/features/chat-stage/styles/resize-grips.css", "utf8");

    expect(css).not.toContain("--grip-line");
    expect(css).not.toMatch(/\.solid-ui-resize-grip--(?:nw|ne|sw|se)\s*\{[^}]*linear-gradient/s);
    expect(css).toContain('.chat-stage[data-background="transparent"]');
    expect(css).toMatch(
      /\.chat-stage-window\[data-standalone-desktop="true"\]\s+\.chat-stage\[data-background="transparent"\]:not\(\[data-mini-avatar="true"\]\)\s+\.solid-ui-resize-grip/,
    );
    expect(css).toMatch(
      /\.chat-stage-window\[data-standalone-desktop="true"\]\s+\.chat-stage\[data-background="transparent"\]:not\(\[data-mini-avatar="true"\]\)\s+\.solid-ui-resize-rim/,
    );
    expect(css).toContain("mask-composite: exclude;");
    expect(css).toContain("padding-bottom: 0;");
    expect(css).toContain("padding-top: 0;");
  });
});
