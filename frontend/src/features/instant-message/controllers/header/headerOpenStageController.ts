import { AppWindow } from "lucide-react";

import type { ImActionController } from "../../types";

const headerOpenStageController: ImActionController = {
  execute: (ctx) => {
    ctx.openTemplateStudio();
  },
  getState: (ctx) => ({
    disabled: !ctx.activeThread,
  }),
  icon: AppWindow,
  id: "header-open-stage",
  labelKey: "im.create.manageTemplates",
  order: 40,
  slot: "header",
};

export default headerOpenStageController;
