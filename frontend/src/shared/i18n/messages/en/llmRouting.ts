import type { llmRoutingZhCNMessages } from "../zh_CN/llmRouting";

export type LlmRoutingMessageKey = keyof typeof llmRoutingZhCNMessages;

export const llmRoutingEnMessages: Record<LlmRoutingMessageKey, string> = {
  "api.schema.llmRouting.title": "Flex saving & per-feature models",
  "api.schema.llmRouting.description":
    'Each AI feature below can use its own model. "Follow main chat" reuses the main chat model; any other provider uses the API key, endpoint and model entered for that feature, never the main chat key. Every Flex switch is independent.',
  "api.schema.llmRouting.mainFlex": "Main chat · Flex saving mode",
  "api.schema.llmRouting.mainFlexDesc":
    "The main chat uses the cheaper but slower Flex processing tier (service_tier: flex); replies may be noticeably slower. Only available on supporting providers such as OpenAI, Gemini and OpenRouter; if the model rejects it, the request is retried on the default tier.",
  "api.schema.llmRouting.memoryTitle": "Memory extraction",
  "api.schema.llmRouting.memoryDesc": "Model used to distill long-term memories from conversations.",
  "api.schema.llmRouting.compactTitle": "History compaction / summary",
  "api.schema.llmRouting.compactDesc":
    "Model used to compact old turns and write summaries when the context gets long.",
  "api.schema.llmRouting.proactiveTitle": "Proactive speech (heartbeat / perception)",
  "api.schema.llmRouting.proactiveDesc":
    "Model used when the character speaks first (heartbeat plugin, screen perception questions).",
  "api.schema.llmRouting.perceptionTitle": "Screen perception summary",
  "api.schema.llmRouting.perceptionDesc": "Model used to summarize what was recognized on the shared screen.",
  "api.schema.llmRouting.provider": "Provider",
  "api.schema.llmRouting.providerDesc":
    '"Follow main chat" uses the main chat model; another provider needs its own key and model below.',
  "api.schema.llmRouting.followMain": "Follow main chat",
  "api.schema.llmRouting.model": "Model",
  "api.schema.llmRouting.modelPlaceholder": "Empty = the provider's default model",
  "api.schema.llmRouting.apiKey": "API key",
  "api.schema.llmRouting.apiKeyPlaceholder": "API key for this feature only",
  "api.schema.llmRouting.baseUrl": "Endpoint URL",
  "api.schema.llmRouting.baseUrlPlaceholder": "Empty = the provider's default endpoint",
  "api.schema.llmRouting.fetchMissing":
    "Enter this slot's API key (and base URL, if not the default) before fetching its models.",
  "api.schema.llmRouting.flexUnsupported":
    "This provider's official API does not support the Flex tier (service_tier=flex), so the switch is unavailable. Pick a provider that supports Flex to turn it on.",
  "api.schema.llmRouting.flexStandardFallback": "Allow standard price when capacity is short",
  "api.schema.llmRouting.flexStandardFallbackDesc":
    "When Flex is out of capacity, the request is retried on Flex twice with a wait. If it still fails, turning this on sends it once at the standard price (logged); when off (default) it fails instead of being billed at the standard price.",
  "api.schema.llmRouting.flex": "Flex saving mode",
  "api.schema.llmRouting.flexDesc":
    "This feature uses the cheaper but slower Flex processing tier (service_tier: flex), independently of the main chat and other features. Only available on supporting providers such as OpenAI, Gemini and OpenRouter.",
};
