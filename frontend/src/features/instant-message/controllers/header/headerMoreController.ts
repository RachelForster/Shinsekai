import { MoreHorizontal } from "lucide-react";

import type { ImActionController } from "../../types";

const headerMoreController: ImActionController = {
  execute: (ctx) => {
    ctx.togglePopover("more");
  },
  getState: (ctx) => ({
    active: ctx.openPopover === "more",
    disabled: !ctx.activeThread,
  }),
  icon: MoreHorizontal,
  id: "header-more",
  labelKey: "im.action.more",
  order: 60,
  popoverId: "more",
  slot: "header",
};

export default headerMoreController;
