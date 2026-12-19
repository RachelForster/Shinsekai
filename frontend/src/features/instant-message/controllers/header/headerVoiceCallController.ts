import { Phone, PhoneOff } from "lucide-react";

import type { ImActionController } from "../../types";

const headerVoiceCallController: ImActionController = {
  activeIcon: PhoneOff,
  execute: async (ctx) => {
    if (!ctx.activeThread) return;
    if (ctx.callState.status === "ringing" && ctx.callState.mode === "voice") {
      await ctx.acceptIncomingCall();
      return;
    }
    if (ctx.callState.status === "active" && ctx.callState.mode === "voice") {
      await ctx.hangUpCall("ended");
      return;
    }
    await ctx.startCall("voice");
  },
  getState: (ctx) => {
    const active = ctx.callState.status === "active" && ctx.callState.mode === "voice";
    const ringing = ctx.callState.status === "ringing" && ctx.callState.mode === "voice";
    return {
      active: active || ringing,
      disabled: !ctx.activeThread,
      labelKey: active ? "im.action.stopVoiceCall" : ringing ? "im.call.accept" : "im.action.voiceCall",
      loading: false,
    };
  },
  icon: Phone,
  id: "header-voice-call",
  labelKey: "im.action.voiceCall",
  order: 10,
  slot: "header",
};

export default headerVoiceCallController;
