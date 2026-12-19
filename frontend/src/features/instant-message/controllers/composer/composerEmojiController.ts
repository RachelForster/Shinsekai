import { Smile } from "lucide-react";

import type { ImActionController } from "../../types";

const composerEmojiController: ImActionController = {
  execute: (ctx) => {
    ctx.togglePopover("emoji");
  },
  getState: (ctx) => ({
    active: ctx.openPopover === "emoji",
    disabled: !ctx.activeThread || ctx.sending,
  }),
  icon: Smile,
  id: "composer-emoji",
  labelKey: "im.action.emoji",
  order: 10,
  popoverId: "emoji",
  slot: "composer-left",
};

export default composerEmojiController;
