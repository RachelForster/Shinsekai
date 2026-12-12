import type { llmRoutingZhCNMessages } from "../zh_CN/llmRouting";

export type LlmRoutingMessageKey = keyof typeof llmRoutingZhCNMessages;

export const llmRoutingEnMessages: Record<LlmRoutingMessageKey, string> = {
  "api.schema.llmRouting.title": "Per-feature models & Flex saving",
  "api.schema.llmRouting.description":
    'Pick a model for each AI feature. With the provider set to "Follow main chat" and an empty model, the feature uses the main chat model. The chosen provider needs an API key configured above.',
  "api.schema.llmRouting.followMain": "Follow main chat",
  "api.schema.llmRouting.modelPlaceholder": "Empty = the provider's configured model",
  "api.schema.llmRouting.flexMode": "Flex saving mode",
  "api.schema.llmRouting.flexModeDesc":
    "Background tasks (memory extraction, history compaction, perception summaries) use the cheaper but slower Flex processing tier (service_tier: flex). Only applies to supporting providers such as OpenAI and is ignored elsewhere; main chat and proactive speech are unaffected.",
  "api.schema.llmRouting.memoryProvider": "Memory extraction · provider",
  "api.schema.llmRouting.memoryModel": "Memory extraction · model",
  "api.schema.llmRouting.compactProvider": "History compaction / summary · provider",
  "api.schema.llmRouting.compactModel": "History compaction / summary · model",
  "api.schema.llmRouting.proactiveProvider": "Proactive speech (heartbeat / perception) · provider",
  "api.schema.llmRouting.proactiveModel": "Proactive speech (heartbeat / perception) · model",
  "api.schema.llmRouting.perceptionProvider": "Screen perception summary · provider",
  "api.schema.llmRouting.perceptionModel": "Screen perception summary · model",
};
