import type { llmRoutingZhCNMessages } from "../zh_CN/llmRouting";

export type LlmRoutingMessageKey = keyof typeof llmRoutingZhCNMessages;

export const llmRoutingEnMessages: Record<LlmRoutingMessageKey, string> = {
  "api.schema.llmRouting.trigger": "Model Routing",
  "api.schema.llmRouting.triggerTooltip":
    "Assign models by tier (main, saver, fast, strong). Memory, proactive speech, screen perception, voice cues and task execution run on the tier they belong to; Flex saving is set here too",
  "api.schema.llmRouting.dialogTitle": "Model routing",
  "api.schema.llmRouting.dialogSubtitle":
    "Pick one model per tier; each feature runs on the tier it belongs to. A tier without a model uses the main chat model.",
  "api.schema.llmRouting.mainFlex": "Main chat · Flex saving mode",
  "api.schema.llmRouting.mainFlexDesc":
    "The main chat uses the cheaper but slower Flex processing tier (service_tier: flex); replies may be noticeably slower. Only applies on supporting providers such as OpenAI, Gemini and OpenRouter.",
  "api.schema.llmRouting.configuredPoolTitle": "Configured providers (ready to reuse with no re-entry)",
  "api.schema.llmRouting.mainTag": "Main",
  "api.schema.llmRouting.addProviderButton": "Add provider",
  "api.schema.llmRouting.addProviderTitle": "Add a reusable provider",
  "api.schema.llmRouting.addProviderConfirm": "Add",
  "api.schema.llmRouting.addProviderKeyRequired": "Enter an API key for this provider first.",
  "api.schema.llmRouting.tierMain": "Main",
  "api.schema.llmRouting.tierMainDesc": "The main chat model; change it under LLM API",
  "api.schema.llmRouting.tierSave": "Saver",
  "api.schema.llmRouting.tierSaveDesc": "Cheap first; slower is fine",
  "api.schema.llmRouting.tierFast": "Fast",
  "api.schema.llmRouting.tierFastDesc": "Small jobs that need an answer right away",
  "api.schema.llmRouting.tierStrong": "Strong",
  "api.schema.llmRouting.tierStrongDesc": "Hard tasks; quality first",
  "api.schema.llmRouting.tierProviderLabel": "Provider of the {tier} tier",
  "api.schema.llmRouting.tierFeatures": "Features",
  "api.schema.llmRouting.tierNoFeatures": "No feature belongs to this tier yet",
  "api.schema.llmRouting.tierOwnKey": "This tier uses a key saved just for it; changing the provider clears that key.",
  "api.schema.llmRouting.tierFollowsMainFlex": "Uses the main chat model; {features} also follow its Flex setting.",
  "api.schema.llmRouting.moveFeatureHere": "Move here…",
  "api.schema.llmRouting.moveFeatureHereLabel": "Move a feature to the {tier} tier",
  "api.schema.llmRouting.moveFeatureOption": "{feature} (now: {tier})",
  "api.schema.llmRouting.moveFeatureToMain": "Move {feature} to the {tier} tier",
  "api.schema.llmRouting.detailsTitle": "Detailed assignment",
  "api.schema.llmRouting.detailsDesc": "Choose the tier of each feature",
  "api.schema.llmRouting.keptTitle": "Saved models no tier is using",
  "api.schema.llmRouting.keptDesc":
    "They differ from the models picked for the tiers, so they are kept here and never called. Put one on a tier or delete it.",
  "api.schema.llmRouting.keptUsedBy": "Previously used for {features}",
  "api.schema.llmRouting.keptOwnKey": "has its own key",
  "api.schema.llmRouting.keptPlace": "Use on a tier…",
  "api.schema.llmRouting.keptPlaceLabel": "Use {model} on a tier",
  "api.schema.llmRouting.keptRemove": "Delete {model}",
  "api.schema.llmRouting.listSeparator": ", ",
  "api.schema.llmRouting.resetAssignment": "Restore default assignment",
  "api.schema.llmRouting.followMainOption": "Use the main model ({main})",
  "api.schema.llmRouting.configuredGroup": "Configured providers",
  "api.schema.llmRouting.sameProviderAsMain": "{provider} (same as main)",
  "api.schema.llmRouting.unconfiguredOption": "{provider} (missing credentials)",
  "api.schema.llmRouting.memoryTitle": "Memory extraction",
  "api.schema.llmRouting.memoryDesc": "Model used to distill long-term memories from conversations.",
  "api.schema.llmRouting.compactTitle": "History compaction / summary",
  "api.schema.llmRouting.compactDesc":
    "Model used to compact old turns and write summaries when the context gets long.",
  "api.schema.llmRouting.proactiveTitle": "Proactive speech",
  "api.schema.llmRouting.proactiveDesc":
    "Model used when the character speaks up while nobody is talking (e.g. heartbeat plugin prompts). Replies triggered by screen perception use the main chat model.",
  "api.schema.llmRouting.perceptionTitle": "Screen perception summary",
  "api.schema.llmRouting.perceptionDesc": "Model used to summarize what was recognized on the shared screen.",
  "api.schema.llmRouting.stageCuesTitle": "Voice cues and motion",
  "api.schema.llmRouting.stageCuesDesc":
    "The model that directs each voiced line before its voice is made: tone, expression and sprite motion. Pick a fast, cheap model and leave Flex off.",
  "api.schema.llmRouting.stageDirector": "Stage director",
  "api.schema.llmRouting.stageDirectorDesc":
    "When on, each voiced line gets one short request to this tier's model before its voice is made; it reads the recent dialogue and picks the tone, expression and motion. A slow answer is skipped and the line plays as written. Off is compatibility mode: only two-step voices such as Doubao use it.",
  "api.schema.llmRouting.stageDirectorFollowsMain":
    "Voice cues and motion currently uses the main chat model, one extra request per line. Keeping it on the Fast tier with a fast, cheap model is recommended.",
  "api.schema.llmRouting.agentMainTitle": "Task execution",
  "api.schema.llmRouting.agentMainDesc":
    "Model that plans and carries out multi-step work when running tasks. Tasks should finish promptly, so it does not follow the main chat's Flex by default.",
  "api.schema.llmRouting.agentQuickTitle": "Quick tasks",
  "api.schema.llmRouting.agentQuickDesc":
    "Model for light tasks such as read-only lookups and simple edits. Pick a fast, cheap model; it does not follow the main chat's Flex by default.",
  "api.schema.llmRouting.permissionCheckTitle": "Permission check",
  "api.schema.llmRouting.permissionCheckDesc":
    "At the Auto permission level, this model evaluates whether an action of the assistant may run directly or requires your approval first. A fast, low-cost model is sufficient. It does not follow the main chat's Flex by default.",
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
    "This provider has no saved API key yet. Use Add provider below to supply credentials, or runtime calls will fall back to main chat.",
  "api.schema.llmRouting.flexUnsupported":
    "The current main chat provider does not support the Flex processing tier (service_tier=flex).",
  "api.schema.llmRouting.flexStandardFallback": "Allow standard price when capacity is short",
  "api.schema.llmRouting.flexStandardFallbackDesc":
    "When Flex is out of capacity, the request is retried on Flex twice with a wait. If it still fails, turning this on sends it once at the standard price (logged); when off (default) it fails instead.",
  "api.schema.llmRouting.apply": "Apply",
};
