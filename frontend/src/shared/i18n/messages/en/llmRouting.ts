import type { llmRoutingZhCNMessages } from "../zh_CN/llmRouting";

export type LlmRoutingMessageKey = keyof typeof llmRoutingZhCNMessages;

export const llmRoutingEnMessages: Record<LlmRoutingMessageKey, string> = {
  "api.schema.llmRouting.title": "Main chat · Flex saving",
  "api.schema.llmRouting.description":
    "The main chat model is set above. This only controls whether the main chat uses the cheaper, slower Flex processing tier.",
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
    "\"Reuse the main chat model\" uses the main chat's model and key, with only the Flex switches below being separate; another provider needs this secondary model's own key and model.",
  "api.schema.llmRouting.followMain": "Reuse the main chat model",
  "api.schema.llmRouting.model": "Model",
  "api.schema.llmRouting.modelPlaceholder": "Empty = the provider's default model",
  "api.schema.llmRouting.apiKey": "API key",
  "api.schema.llmRouting.apiKeyPlaceholder": "API key for this secondary model only",
  "api.schema.llmRouting.baseUrl": "Endpoint URL",
  "api.schema.llmRouting.baseUrlPlaceholder": "Empty = the provider's default endpoint",
  "api.schema.llmRouting.fetchMissing":
    "Enter this secondary model's API key (and endpoint, if not the default) before fetching its models.",
  "api.schema.llmRouting.flexUnsupported":
    "This provider's official API does not support the Flex tier (service_tier=flex), so the switch is unavailable. Pick a provider that supports Flex to turn it on.",
  "api.schema.llmRouting.flexStandardFallback": "Allow standard price when capacity is short",
  "api.schema.llmRouting.flexStandardFallbackDesc":
    "When Flex is out of capacity, the request is retried on Flex twice with a wait. If it still fails, turning this on sends it once at the standard price (logged); when off (default) it fails instead of being billed at the standard price.",
  "api.schema.llmRouting.flex": "Flex saving mode",
  "api.schema.llmRouting.flexDesc":
    "The features this secondary model serves use the cheaper but slower Flex processing tier (service_tier: flex), independently of the main chat and of other secondary models. Only on supporting providers.",
  "api.schema.llmRouting.secondaryTitle": "Secondary models & features",
  "api.schema.llmRouting.secondaryDescription":
    "Fill in a secondary model once, then tick the features it serves. A feature can belong to one secondary model only; a feature no secondary model ticks uses the main chat model. The model list is fetched on its own once the API key is filled in.",
  "api.schema.llmRouting.secondaryList": "Secondary models",
  "api.schema.llmRouting.secondaryAdd": "New secondary model",
  "api.schema.llmRouting.secondaryEmpty": "No secondary models yet; every feature uses the main chat model.",
  "api.schema.llmRouting.secondaryName": "Secondary model name",
  "api.schema.llmRouting.secondaryDefaultName": "Secondary model {index}",
  "api.schema.llmRouting.secondaryRemove": "Remove {name}",
  "api.schema.llmRouting.secondaryFeatures": "Features this secondary model serves",
  "api.schema.llmRouting.secondaryFeatureTaken": '(used by "{name}")',
};
