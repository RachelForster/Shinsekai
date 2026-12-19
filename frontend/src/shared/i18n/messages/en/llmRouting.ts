import type { LlmRoutingMessageKey } from "../zh_CN/llmRouting";

export const llmRoutingEnMessages: Record<LlmRoutingMessageKey, string> = {
  "api.schema.llmRouting.trigger": "Model Routing",
  "api.schema.llmRouting.triggerTooltip":
    "Assign existing providers and Flex saving mode to memory, compaction, proactive turns, and screen perception",
  "api.schema.llmRouting.dialogTitle": "Feature Model Routing & Flex Saving",
  "api.schema.llmRouting.dialogSubtitle":
    "Pick from providers you have already configured for each AI feature without re-entering keys. Unassigned features follow the main chat model.",
  "api.schema.llmRouting.mainBadge": "Main chat",
  "api.schema.llmRouting.mainFlex": "Main chat · Flex saving mode",
  "api.schema.llmRouting.mainFlexDesc":
    "The main chat uses the cheaper but slower Flex processing tier (service_tier: flex); replies may be noticeably slower. Only applies on supporting providers such as OpenAI, Gemini and OpenRouter.",
  "api.schema.llmRouting.configuredPoolTitle": "Configured providers (ready to reuse with no re-entry)",
  "api.schema.llmRouting.mainTag": "Main",
  "api.schema.llmRouting.addProviderButton": "Add provider",
  "api.schema.llmRouting.addProviderTitle": "Add a reusable provider",
  "api.schema.llmRouting.addProviderConfirm": "Add",
  "api.schema.llmRouting.addProviderKeyRequired": "Enter an API key for this provider first.",
  "api.schema.llmRouting.batchAssignLabel": "Apply one provider to all features",
  "api.schema.llmRouting.batchAssignApply": "Apply to all",
  "api.schema.llmRouting.featuresListAria": "Per-feature model assignment",
  "api.schema.llmRouting.followMainOption": "Follow main chat ({main})",
  "api.schema.llmRouting.configuredGroup": "Configured providers",
  "api.schema.llmRouting.sameProviderAsMain": "{provider} (same as main, pick another model)",
  "api.schema.llmRouting.unconfiguredOption": "{provider} (missing credentials)",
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
  "api.schema.llmRouting.stageCuesTitle": "Voice cues and motion",
  "api.schema.llmRouting.stageCuesDesc":
    "The model that directs each voiced line before its voice is made: tone, expression and sprite motion. Pick a fast, cheap model and leave Flex off.",
  "api.schema.llmRouting.stageDirector": "Stage director",
  "api.schema.llmRouting.stageDirectorDesc":
    "When on, each voiced line gets one short request to the model chosen here before its voice is made; it reads the recent dialogue and picks the tone, expression and motion. A slow answer is skipped and the line plays as written. Off is compatibility mode: only two-step voices such as Doubao use it.",
  "api.schema.llmRouting.stageDirectorFollowsMain":
    "It currently uses the main chat model, one extra request per line. Giving it a fast, cheap model of its own is recommended.",
  "api.schema.llmRouting.agentMainTitle": "Task execution",
  "api.schema.llmRouting.agentMainDesc":
    "Model that plans and carries out multi-step work when running tasks. Tasks should finish promptly, so it does not follow the main chat's Flex by default.",
  "api.schema.llmRouting.agentQuickTitle": "Quick tasks",
  "api.schema.llmRouting.agentQuickDesc":
    "Model for light tasks such as read-only lookups and simple edits. Pick a fast, cheap model; it does not follow the main chat's Flex by default.",
  "api.schema.llmRouting.provider": "Provider",
  "api.schema.llmRouting.model": "Model",
  "api.schema.llmRouting.modelPlaceholder": "Empty = provider default model",
  "api.schema.llmRouting.modelDefaultHint": "Default: {model}",
  "api.schema.llmRouting.apiKey": "API key",
  "api.schema.llmRouting.apiKeyPlaceholder": "API key for this provider",
  "api.schema.llmRouting.baseUrl": "Endpoint URL",
  "api.schema.llmRouting.baseUrlPlaceholder": "Empty = default endpoint",
  "api.schema.llmRouting.fetchMissing":
    "Enter an API key (and check the endpoint URL) for this provider before fetching its models.",
  "api.schema.llmRouting.missingProviderKey":
    "This provider has no saved API key yet. Use Add provider above to supply credentials, or runtime calls will fall back to main chat.",
  "api.schema.llmRouting.flex": "Flex saving",
  "api.schema.llmRouting.flexUnsupported":
    "The current main chat provider does not support the Flex processing tier (service_tier=flex).",
  "api.schema.llmRouting.flexStandardFallback": "Allow standard price when capacity is short",
  "api.schema.llmRouting.flexStandardFallbackDesc":
    "When Flex is out of capacity, the request is retried on Flex twice with a wait. If it still fails, turning this on sends it once at the standard price (logged); when off (default) it fails instead.",
  "api.schema.llmRouting.resetAll": "Follow main for all",
  "api.schema.llmRouting.apply": "Apply",
};
