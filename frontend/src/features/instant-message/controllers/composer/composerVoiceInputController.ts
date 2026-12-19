import { Mic, MicOff } from "lucide-react";

import type { ImActionController } from "../../types";

const composerVoiceInputController: ImActionController = {
  activeIcon: MicOff,
  execute: async (ctx) => {
    await ctx.toggleVoiceInput();
  },
  getState: (ctx) => ({
    active: ctx.asrRecording,
    disabled: !ctx.activeThread || ctx.asrTranscribing,
    labelKey: ctx.asrRecording ? "im.action.stopVoiceInput" : "im.action.voiceInput",
    loading: ctx.asrTranscribing,
  }),
  icon: Mic,
  id: "composer-voice-input",
  labelKey: "im.action.voiceInput",
  order: 70,
  slot: "composer-left",
};

export default composerVoiceInputController;
