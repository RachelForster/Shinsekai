import { Video, VideoOff } from "lucide-react";

import type { ImActionController } from "../../types";

const headerVideoCallController: ImActionController = {
  activeIcon: VideoOff,
  execute: async (ctx) => {
    if (!ctx.activeThread) return;
    if (ctx.callState.status === "ringing" && ctx.callState.mode === "video") {
      await ctx.acceptIncomingCall();
      return;
    }
    if (ctx.callState.status === "active" && ctx.callState.mode === "video") {
      await ctx.hangUpCall("ended");
      return;
    }
    await ctx.startCall("video");
  },
  getState: (ctx) => {
    const active = ctx.callState.status === "active" && ctx.callState.mode === "video";
    const ringing = ctx.callState.status === "ringing" && ctx.callState.mode === "video";
    return {
      active: active || ringing,
      disabled: !ctx.activeThread,
      labelKey: active ? "im.action.stopVideoCall" : ringing ? "im.call.accept" : "im.action.videoCall",
      loading: false,
    };
  },
  icon: Video,
  id: "header-video-call",
  labelKey: "im.action.videoCall",
  order: 20,
  slot: "header",
};

export default headerVideoCallController;
