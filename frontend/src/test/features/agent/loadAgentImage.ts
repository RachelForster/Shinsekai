import { fireEvent } from "@testing-library/react";
import { vi } from "vitest";

/** A real one-pixel picture, as pasted from the clipboard. */
export const agentScreenshot = () =>
  new File(
    [
      Uint8Array.from(
        atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII="),
        (c) => c.charCodeAt(0),
      ),
    ],
    "shot.png",
    { type: "image/png" },
  );

// jsdom does not decode data URLs or draw to a browser canvas.
export function loadAgentImage(img: HTMLElement) {
  Object.defineProperties(img, {
    naturalWidth: { value: 640, configurable: true },
    naturalHeight: { value: 480, configurable: true },
  });
  const draw = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
  const encode = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/webp;base64,thumb");
  try {
    fireEvent.load(img);
  } finally {
    draw.mockRestore();
    encode.mockRestore();
  }
}
