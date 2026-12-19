import { MonitorOff, MonitorUp } from "lucide-react";

import type { ImActionController } from "../../types";

const headerScreenShareController: ImActionController = {
  activeIcon: MonitorOff,
  execute: (ctx) => {
    ctx.toggleScreenShare();
  },
  getState: (ctx) => ({
    active: ctx.screenSharing,
    disabled: !ctx.activeThread || ctx.screenShareStarting,
    labelKey: ctx.screenSharing ? "im.action.stopScreenShare" : "im.action.screenShare",
    loading: ctx.screenShareStarting,
  }),
  icon: MonitorUp,
  id: "header-screen-share",
  labelKey: "im.action.screenShare",
  order: 30,
  slot: "header",
};

export default headerScreenShareController;
