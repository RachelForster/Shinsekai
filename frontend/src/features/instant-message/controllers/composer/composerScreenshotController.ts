import { Scissors } from "lucide-react";

import type { ImActionController } from "../../types";

const composerScreenshotController: ImActionController = {
  execute: (ctx) => {
    ctx.openScreenshot();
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
