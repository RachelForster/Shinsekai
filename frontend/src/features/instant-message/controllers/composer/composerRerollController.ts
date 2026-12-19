import { RotateCcw } from "lucide-react";

import type { ImActionController } from "../../types";

const composerRerollController: ImActionController = {
  execute: async (ctx) => {
    await ctx.rerollLastTurn();
  },
  getState: (ctx) => ({
    disabled:
      !ctx.activeThread ||
      ctx.sending ||
      !ctx.messages.some((item) => item.role === "assistant" || item.role === "user"),
  }),
  icon: RotateCcw,
  id: "composer-reroll",
  labelKey: "im.action.reroll",
  order: 50,
  slot: "composer-left",
};

export default composerRerollController;
