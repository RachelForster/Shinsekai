import { FolderOpen } from "lucide-react";

import type { ImActionController } from "../../types";

const composerFileController: ImActionController = {
  execute: (ctx) => {
    ctx.pickAttachments("file");
  },
  getState: (ctx) => ({
    disabled: !ctx.activeThread || ctx.sending,
  }),
  icon: FolderOpen,
  id: "composer-file",
  labelKey: "im.action.attachFile",
  order: 30,
  slot: "composer-left",
};

export default composerFileController;
