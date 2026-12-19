import { Scissors } from "lucide-react";

import { captureScreenshotFile, ScreenshotCaptureError } from "../../model/captureScreenshotFile";
import type { ImActionController } from "../../types";

const composerScreenshotController: ImActionController = {
  execute: async (ctx) => {
    try {
      const file = await captureScreenshotFile(ctx.screenShareStream);
      await ctx.uploadFiles([file]);
    } catch (error) {
      if (error instanceof ScreenshotCaptureError) {
        if (error.code === "cancelled") {
          return;
        }
        ctx.showToast({
          kind: "error",
          title: ctx.t(error.code === "unsupported" ? "im.action.screenshotUnsupported" : "im.action.screenshotFailed"),
        });
        return;
      }
      ctx.showToast({
        kind: "error",
        message: error instanceof Error ? error.message : undefined,
        title: ctx.t("im.action.screenshotFailed"),
      });
    }
  },
  getState: (ctx) => ({
    disabled: !ctx.activeThread || ctx.sending,
  }),
  icon: Scissors,
  id: "composer-screenshot",
  labelKey: "im.action.screenshot",
  order: 20,
  slot: "composer-left",
};

export default composerScreenshotController;
