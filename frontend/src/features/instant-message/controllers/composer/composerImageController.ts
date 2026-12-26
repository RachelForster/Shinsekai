import { Image } from "lucide-react";

import type { ImActionController } from "../../types";

const composerImageController: ImActionController = {
  execute: (ctx) => {
    ctx.pickAttachments("image");
  },
  getState: (ctx) => ({
    disabled: !ctx.activeThread || ctx.sending,
  }),
  icon: Image,
  id: "composer-image",
  labelKey: "im.action.attachImage",
  order: 40,
  slot: "composer-left",
};

export default composerImageController;
