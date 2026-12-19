import { Shirt } from "lucide-react";

import type { ImActionController } from "../types";

const composerOutfitController: ImActionController = {
  execute: (ctx) => {
    ctx.togglePopover("outfit");
  },
  getState: (ctx) => ({
    active: ctx.openPopover === "outfit",
    disabled: !ctx.activeThread || !ctx.hasSwitchableOutfits || ctx.sending,
  }),
  icon: Shirt,
  id: "composer-outfit",
  labelKey: "im.action.outfit",
  order: 60,
  popoverId: "outfit",
  slot: "composer-left",
};

export default composerOutfitController;
