import { CirclePlus } from "lucide-react";

import type { ImActionController } from "../../types";

const headerConversationSettingsController: ImActionController = {
  execute: (ctx) => {
    ctx.openThreadSettings();
  },
  getState: (ctx) => ({
    disabled: !ctx.activeThread,
  }),
  icon: CirclePlus,
  id: "header-conversation-settings",
  labelKey: "im.action.conversationSettings",
  order: 50,
  slot: "header",
};

export default headerConversationSettingsController;
