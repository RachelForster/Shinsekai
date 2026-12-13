export const llmRoutingZhCNMessages = {
  "api.schema.llmRouting.title": "Flex 节能与分功能模型",
  "api.schema.llmRouting.description":
    "下方每项 AI 功能都可以单独配置模型：服务商选「跟随主对话」时沿用主对话模型；选了其他服务商则使用该项自己填写的 API Key、接口地址和模型，不会使用主对话的 Key。每项的 Flex 开关互相独立。",
  "api.schema.llmRouting.mainFlex": "主对话 · Flex 节能模式",
  "api.schema.llmRouting.mainFlexDesc":
    "主对话使用更便宜但更慢的 Flex 处理档位（service_tier: flex），回复可能明显变慢。仅对支持的服务商（如 OpenAI、Gemini、OpenRouter）生效，其余服务商开关不可用；模型不支持时自动改用默认档位重试。",
  "api.schema.llmRouting.memoryTitle": "记忆提取",
  "api.schema.llmRouting.memoryDesc": "从对话中整理长期记忆时使用的模型。",
  "api.schema.llmRouting.compactTitle": "历史压缩 / 摘要",
  "api.schema.llmRouting.compactDesc": "上下文过长时压缩旧对话、生成摘要使用的模型。",
  "api.schema.llmRouting.proactiveTitle": "主动发言（心跳 / 感知主动提问）",
  "api.schema.llmRouting.proactiveDesc": "角色主动开口（心跳插件、屏幕感知主动提问）时使用的模型。",
  "api.schema.llmRouting.perceptionTitle": "屏幕感知摘要",
  "api.schema.llmRouting.perceptionDesc": "把共享屏幕的识别结果整理成摘要时使用的模型。",
  "api.schema.llmRouting.provider": "服务商",
  "api.schema.llmRouting.providerDesc": "选「跟随主对话」则使用主对话模型；选其他服务商需在下方填写独立的 Key 和模型。",
  "api.schema.llmRouting.followMain": "跟随主对话",
  "api.schema.llmRouting.model": "模型",
  "api.schema.llmRouting.modelPlaceholder": "留空使用该服务商的默认模型",
  "api.schema.llmRouting.apiKey": "API Key",
  "api.schema.llmRouting.apiKeyPlaceholder": "此项专用的 API Key",
  "api.schema.llmRouting.baseUrl": "接口地址",
  "api.schema.llmRouting.baseUrlPlaceholder": "留空使用该服务商的默认地址",
  "api.schema.llmRouting.fetchMissing": "请先为该项填写 API Key（以及非默认的基础地址），再获取模型列表。",
  "api.schema.llmRouting.flexUnsupported":
    "当前服务商的官方 API 不支持 Flex 档位（service_tier=flex），所以此开关不可用；换成支持 Flex 的服务商后即可开启。",
  "api.schema.llmRouting.flexStandardFallback": "容量不足时允许按原价",
  "api.schema.llmRouting.flexStandardFallbackDesc":
    "Flex 容量不足时会先用 Flex 等待重试 2 次；仍失败时，开启此项会按原价（标准档位）发送一次并在日志中标记，关闭（默认）时直接报错，不按原价计费。",
  "api.schema.llmRouting.flex": "Flex 节能模式",
  "api.schema.llmRouting.flexDesc":
    "此项使用更便宜但更慢的 Flex 处理档位（service_tier: flex），与主对话及其他功能的设置互不影响。仅对支持的服务商（如 OpenAI、Gemini、OpenRouter）生效，其余服务商开关不可用。",
} as const satisfies Record<string, string>;
