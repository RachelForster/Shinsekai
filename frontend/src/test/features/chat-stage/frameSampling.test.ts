import { describe, expect, it, vi } from "vitest";

import { encodeVideoFrameJpeg, OCR_FRAME_MAX_SIDE } from "../../../features/chat-stage/hooks/frameSampling";

describe("encodeVideoFrameJpeg", () => {
  it("keeps a large screen at 1280 px and shrinks it with high quality smoothing", () => {
    const context = { drawImage: vi.fn(), imageSmoothingQuality: "low" };
    const canvas = {
      getContext: () => context,
      height: 0,
      toDataURL: () => "data:image/jpeg;base64,QUJD",
      width: 0,
    } as unknown as HTMLCanvasElement;
    const video = { videoHeight: 2160, videoWidth: 3840 } as HTMLVideoElement;

    const encoded = encodeVideoFrameJpeg(video, { current: canvas }, OCR_FRAME_MAX_SIDE);

    expect(encoded).toEqual({ height: 720, imageBase64: "QUJD", width: 1280 });
    expect(context.imageSmoothingQuality).toBe("high");
    expect(context.drawImage).toHaveBeenCalledWith(video, 0, 0, 1280, 720);
  });
});
