import type { chatConfigResetZhCNMessages } from "../zh_CN/chatConfigReset";

export type ChatConfigResetMessageKey = keyof typeof chatConfigResetZhCNMessages;

export const chatConfigResetEnMessages: Record<ChatConfigResetMessageKey, string> = {
  "chat.config.resetAll": "Reset all",
  "chat.config.resetAllDone":
    "Everything is back to default. Undo brings your settings back until you close this panel.",
  "chat.config.resetAllHelp":
    "Restores the defaults for everything in this panel: appearance, fonts, layout, sprites, window, shortcut, and sending options. The chat language stays as it is.",
  "chat.config.resetAllTitle": "Reset settings",
  "chat.config.resetAllUndo": "Undo",
};
