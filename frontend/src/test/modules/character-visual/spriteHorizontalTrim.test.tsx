import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SpriteLayer } from "../../../features/chat-stage/components/StageLayers";
import { CharacterVisual } from "../../../modules/character-visual/CharacterVisual";
import { clearHorizontalBoundsCache } from "../../../modules/character-visual/spriteHorizontalBounds";
import { TransitionMedia } from "../../../modules/character-visual/TransitionMedia";

function makeRgba(width: number, height: number, x0: number, x1: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = x0; x < x1; x++) {
      data[(y * width + x) * 4 + 3] = 255;
    }
  }
  return data;
}

function stubCanvasMeasurements(bySrc: Record<string, { width: number; height: number; x0: number; x1: number }>) {
  const drawn = new WeakMap<HTMLCanvasElement, string>();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return {
      drawImage: (element: HTMLImageElement) => {
        const key = element.getAttribute("src") || element.src;
        drawn.set(this, key);
      },
      getImageData: (_sx: number, _sy: number, sw: number, sh: number) => {
        const spec = drawn.get(this) ? bySrc[drawn.get(this)!] : undefined;
        if (!spec) {
          return { data: new Uint8ClampedArray(sw * sh * 4) };
        }
        const sx0 = Math.round((spec.x0 / spec.width) * sw);
        const sx1 = Math.round((spec.x1 / spec.width) * sw);
        return { data: makeRgba(sw, sh, sx0, sx1) };
      },
    } as unknown as CanvasRenderingContext2D;
  });
}

function opacityEnded(element: Element) {
  fireEvent(element, Object.assign(new Event("transitionend", { bubbles: true }), { propertyName: "opacity" }));
}

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
});

afterEach(() => {
  cleanup();
  clearHorizontalBoundsCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("horizontal sprite trimming in TransitionMedia, CharacterVisual, and SpriteLayer", () => {
  it("trims padded static images, sets crop styles, and swaps cleanly across fades", () => {
    stubCanvasMeasurements({
      "a.png": { width: 500, height: 500, x0: 100, x1: 300 }, // span 0.4 -> trimmed 200x500 (aspect 0.4)
      "b.png": { width: 400, height: 500, x0: 150, x1: 350 }, // span 0.5 -> trimmed 200x500 (aspect 0.4)
    });
    const onDimensions = vi.fn();
    const view = render(<TransitionMedia src="a.png" alt="Mika" enabled trimHorizontal onDimensions={onDimensions} />);
    const host = view.container.firstElementChild as HTMLElement;
    const imgA = view.container.querySelector<HTMLImageElement>('img[src="a.png"]')!;
    Object.defineProperties(imgA, { naturalWidth: { value: 500 }, naturalHeight: { value: 500 } });
    fireEvent.load(imgA);

    expect(host.dataset.trimmedHorizontal).toBe("true");
    expect(Number(host.style.aspectRatio)).toBeCloseTo(0.4, 2);
    expect(onDimensions).toHaveBeenLastCalledWith(expect.closeTo(200, 0), 500);
    expect(
      Number(view.container.querySelector<HTMLElement>(".character-visual__trim-frame")?.style.aspectRatio),
    ).toBeCloseTo(0.4, 2);
    expect(view.container.querySelector(".character-visual__horizontal-crop")).toHaveStyle({
      left: "-50%",
      width: "250%",
    });

    // Switch to b.png: keeps a.png layout until fade completes at opacity 0.
    view.rerender(<TransitionMedia src="b.png" alt="Mika" enabled trimHorizontal onDimensions={onDimensions} />);
    const imgB = view.container.querySelector<HTMLImageElement>('img[src="b.png"]')!;
    Object.defineProperties(imgB, { naturalWidth: { value: 400 }, naturalHeight: { value: 500 } });
    fireEvent.load(imgB);
    expect(Number(host.style.aspectRatio)).toBeCloseTo(0.4, 2);
    const content = view.container.querySelector(".character-visual__transition-content")!;
    expect(content).toHaveAttribute("data-fade-phase", "out");

    opacityEnded(content);
    expect(view.container.querySelector('img[src="a.png"]')).toBeNull();
    expect(view.container.querySelector(".character-visual__horizontal-crop")).toHaveStyle({
      left: "-75%",
      width: "200%",
    });
  });

  it("recovers horizontal trim bounds via CORS probe when primary element canvas is tainted", async () => {
    const rgba = makeRgba(100, 200, 20, 80);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
      let currentSource = "";
      let crossOrigin = false;
      return {
        drawImage: (element: HTMLImageElement) => {
          currentSource = element.getAttribute("src") || element.src;
          crossOrigin = element.crossOrigin === "anonymous";
        },
        getImageData: () => {
          if (!crossOrigin && currentSource.startsWith("http://127.0.0.1")) {
            throw Object.assign(new Error("Tainted"), { name: "SecurityError" });
          }
          return { data: rgba };
        },
      } as unknown as CanvasRenderingContext2D;
    });

    const probeInstances: Array<{ onload: (() => void) | null }> = [];
    class MockProbeImage {
      crossOrigin: string | null = null;
      naturalWidth = 100;
      naturalHeight = 200;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = "";
      get src() {
        return this._src;
      }
      set src(value: string) {
        this._src = value;
        probeInstances.push(this);
      }
      getAttribute(name: string) {
        return name === "src" ? this._src : null;
      }
    }
    vi.stubGlobal("Image", MockProbeImage);

    const view = render(
      <TransitionMedia src="http://127.0.0.1:8000/api/media?path=tainted.png" alt="Mika" enabled trimHorizontal />,
    );
    const host = view.container.firstElementChild as HTMLElement;
    const img = view.container.querySelector("img")!;
    Object.defineProperties(img, { naturalWidth: { value: 100 }, naturalHeight: { value: 200 } });
    fireEvent.load(img);
    expect(host.dataset.trimmedHorizontal).toBeUndefined();
    expect(probeInstances).toHaveLength(1);

    await act(async () => {
      probeInstances[0].onload?.();
    });
    expect(host.dataset.trimmedHorizontal).toBe("true");
    expect(Number(host.style.aspectRatio)).toBeCloseTo(0.3, 4);
  });

  it("updates framed CharacterVisual host aspect ratio to trimmed dimensions while keeping framing transform", () => {
    stubCanvasMeasurements({
      "/alice.png": { width: 1000, height: 1000, x0: 250, x1: 750 }, // trimmed 500x1000 -> 0.5
    });
    const view = render(
      <CharacterVisual
        asset={{ id: "alice", label: "Alice", avatarType: "static", modelUrl: "", url: "/alice.png" }}
        className="sprite-layer__image"
        framing={{ heightRatio: 0.5, verticalPosition: 0 }}
        hitbox
        mode="play"
        onImageError={() => {}}
        onMouseDown={() => {}}
        trimHorizontal
      />,
    );
    const img = screen.getByRole("img") as HTMLImageElement;
    Object.defineProperties(img, { naturalWidth: { value: 1000 }, naturalHeight: { value: 1000 } });
    fireEvent.load(img);

    const framedHost = view.container.querySelector<HTMLElement>(".character-visual__static-frame")!;
    expect(framedHost.style.aspectRatio).toBe("0.5");
    expect(framedHost.dataset.chatStageHitbox).toBe("true");
    expect(img.closest(".character-visual__framing-surface")).toHaveStyle({
      transform: "translateY(0%) scale(2)",
    });
  });

  it("wires trimHorizontal and custom slotCount through SpriteLayer", () => {
    stubCanvasMeasurements({
      "/mio.png": { width: 1000, height: 1000, x0: 300, x1: 700 },
      "/aoi.png": { width: 1000, height: 1000, x0: 400, x1: 800 },
    });
    const view = render(
      <SpriteLayer
        hidden={false}
        runtimeScaleForSprite={() => 1}
        slotCount={4}
        sprites={[
          { id: "mio", label: "Mio", path: "/mio.png", avatarType: "static", modelUrl: "", slot: 0 },
          { id: "aoi", label: "Aoi", path: "/aoi.png", avatarType: "static", modelUrl: "", slot: 3 },
        ]}
      />,
    );
    const figures = view.container.querySelectorAll<HTMLElement>(".sprite-layer__figure");
    expect(figures[0].dataset.axisCenter).toBe("12.5");
    expect(figures[1].dataset.axisCenter).toBe("87.5");

    const mioImg = view.container.querySelector<HTMLImageElement>('img[src="/mio.png"]')!;
    Object.defineProperties(mioImg, { naturalWidth: { value: 1000 }, naturalHeight: { value: 1000 } });
    fireEvent.load(mioImg);
    expect(mioImg.closest<HTMLElement>(".sprite-layer__image")?.dataset.trimmedHorizontal).toBe("true");
  });

  it("trims transition clips using presentation bounds and keeps trimmed calibration", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const fromMeta = {
      width: 1000,
      height: 1000,
      bounds: [0.2, 0.05, 0.6, 1] as [number, number, number, number],
      luma: 100,
    };
    const clipMeta = {
      width: 1000,
      height: 1000,
      bounds: [0.25, 0.05, 0.7, 1] as [number, number, number, number],
      luma: 100,
    };
    const toMeta = {
      width: 1000,
      height: 1000,
      bounds: [0.3, 0.05, 0.7, 1] as [number, number, number, number],
      luma: 100,
    };
    const view = render(<TransitionMedia src="a.png" alt="Mika" enabled trimHorizontal />);
    const host = view.container.firstElementChild as HTMLElement;
    view.rerender(
      <TransitionMedia
        src="b.png"
        alt="Mika"
        enabled
        trimHorizontal
        transitions={[
          {
            fromUrl: "a.png",
            url: "a-b.webm",
            presentation: { from: fromMeta, first: clipMeta, last: clipMeta, to: toMeta },
          },
        ]}
      />,
    );
    // Clip span is 0.45 (0.25..0.7), wider than from/to span 0.4 -> trimmed aspect 0.45.
    expect(Number(host.style.aspectRatio)).toBeCloseTo(0.45, 4);
    const clip = view.container.querySelector<HTMLVideoElement>("video")!;
    Object.defineProperties(clip, {
      duration: { value: 22 / 24 },
      videoWidth: { value: 1000 },
      videoHeight: { value: 1000 },
    });
    fireEvent.loadedMetadata(clip);
    fireEvent.loadedData(clip);
    clip.currentTime = 0;
    fireEvent.timeUpdate(clip);
    expect(clip.closest(".character-visual__trim-frame")).toHaveClass("character-visual__trim-frame--unclipped");
    expect(clip.style.transform).toContain("scale(1)");

    const targetImg = view.container.querySelector<HTMLImageElement>('img[src="b.png"]')!;
    Object.defineProperties(targetImg, { naturalWidth: { value: 1000 }, naturalHeight: { value: 1000 } });
    fireEvent.load(targetImg);
    fireEvent.ended(clip);
    expect(Number(host.style.aspectRatio)).toBeCloseTo(0.4, 2);
  });
});
