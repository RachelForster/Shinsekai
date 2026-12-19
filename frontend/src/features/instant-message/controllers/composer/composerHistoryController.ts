import { Clock } from "lucide-react";

import type { ImActionController } from "../../types";

const composerHistoryController: ImActionController = {
  execute: (ctx) => {
    ctx.openHistory();
  },
  getState: (ctx) => ({
    disabled: !ctx.activeThread,
  }),
  icon: Clock,
  id: "composer-history",
  labelKey: "im.action.history",
  order: 10,
  slot: "composer-right",
};

export default composerHistoryController;
