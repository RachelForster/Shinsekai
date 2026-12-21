import type { MessageKey } from "../messages";
import { agentJaMessages } from "./ja/agent";
import { characterJaMessages } from "./ja/character";
import { chatJaMessages } from "./ja/chat";
import { instantMessageJaMessages } from "./ja/instantMessage";
import { knowledgeJaMessages } from "./ja/knowledge";
import { llmRoutingJaMessages } from "./ja/llmRouting";
import { onboardingJaMessages } from "./ja/onboarding";
import { operationsJaMessages } from "./ja/operations";
import { perceptionJaMessages } from "./ja/perception";
import { platformJaMessages } from "./ja/platform";
import { pluginsJaMessages } from "./ja/plugins";
import { relationJaMessages } from "./ja/relation";
import { remoteJaMessages } from "./ja/remote";
import { settingsJaMessages } from "./ja/settings";
import { shellJaMessages } from "./ja/shell";
import { spritesJaMessages } from "./ja/sprites";
import { novelJaMessages } from "./ja/novel";
import { storyJaMessages } from "./ja/story";
import { subscriptionJaMessages } from "./ja/subscription";
import { workspaceJaMessages } from "./ja/workspace";

export const jaMessageSlices = {
  shell: shellJaMessages,
  settings: settingsJaMessages,
  llmRouting: llmRoutingJaMessages,
  chat: chatJaMessages,
  instantMessage: instantMessageJaMessages,
  perception: perceptionJaMessages,
  character: characterJaMessages,
  relation: relationJaMessages,
  sprites: spritesJaMessages,
  novel: novelJaMessages,
  story: storyJaMessages,
  knowledge: knowledgeJaMessages,
  agent: agentJaMessages,
  subscription: subscriptionJaMessages,
  plugins: pluginsJaMessages,
  workspace: workspaceJaMessages,
  onboarding: onboardingJaMessages,
  operations: operationsJaMessages,
  platform: platformJaMessages,
  remote: remoteJaMessages,
};

export const jaMessages: Record<MessageKey, string> = {
  ...shellJaMessages,
  ...settingsJaMessages,
  ...llmRoutingJaMessages,
  ...chatJaMessages,
  ...instantMessageJaMessages,
  ...perceptionJaMessages,
  ...characterJaMessages,
  ...relationJaMessages,
  ...spritesJaMessages,
  ...novelJaMessages,
  ...storyJaMessages,
  ...knowledgeJaMessages,
  ...agentJaMessages,
  ...subscriptionJaMessages,
  ...pluginsJaMessages,
  ...workspaceJaMessages,
  ...onboardingJaMessages,
  ...operationsJaMessages,
  ...platformJaMessages,
  ...remoteJaMessages,
};
