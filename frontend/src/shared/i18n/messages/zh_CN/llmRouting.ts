export const llmRoutingZhCNMessages = {
  "api.schema.llmRouting.title": "分功能模型与 Flex 节能",
  "api.schema.llmRouting.description":
    "为各项 AI 功能单独指定模型；服务商选「跟随主对话」且模型留空时沿用主对话模型。所选服务商需已在上方填好 API Key。",
  "api.schema.llmRouting.followMain": "跟随主对话",
  "api.schema.llmRouting.modelPlaceholder": "留空使用该服务商已配置的模型",
  "api.schema.llmRouting.flexMode": "Flex 节能模式",
  "api.schema.llmRouting.flexModeDesc":
    "后台任务（记忆提取、历史压缩、感知摘要）改用更便宜但更慢的 Flex 处理档位（service_tier: flex）。仅对支持的服务商（如 OpenAI）生效，其余服务商自动忽略；主对话与主动发言不受影响。",
  "api.schema.llmRouting.memoryProvider": "记忆提取 · 服务商",
  "api.schema.llmRouting.memoryModel": "记忆提取 · 模型",
  "api.schema.llmRouting.compactProvider": "历史压缩 / 摘要 · 服务商",
  "api.schema.llmRouting.compactModel": "历史压缩 / 摘要 · 模型",
  "api.schema.llmRouting.proactiveProvider": "主动发言（心跳 / 感知主动提问）· 服务商",
  "api.schema.llmRouting.proactiveModel": "主动发言（心跳 / 感知主动提问）· 模型",
  "api.schema.llmRouting.perceptionProvider": "屏幕感知摘要 · 服务商",
  "api.schema.llmRouting.perceptionModel": "屏幕感知摘要 · 模型",
} as const satisfies Record<string, string>;
