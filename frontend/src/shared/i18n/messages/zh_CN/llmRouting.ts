export const llmRoutingZhCNMessages = {
  "api.schema.llmRouting.trigger": "模型分配",
  "api.schema.llmRouting.triggerTooltip": "为记忆提取、摘要压缩、主动发言和屏幕感知分配已有模型与 Flex 节能模式",
  "api.schema.llmRouting.dialogTitle": "功能模型分配与 Flex 节能",
  "api.schema.llmRouting.dialogSubtitle":
    "直接为各项 AI 功能挑选已经配置好的服务商与模型，无需重复填写 Key；未单独指定的项目默认跟随主对话模型。",
  "api.schema.llmRouting.mainBadge": "主对话",
  "api.schema.llmRouting.mainFlex": "主对话 · Flex 节能模式",
  "api.schema.llmRouting.mainFlexDesc":
    "主对话使用更便宜但更慢的 Flex 处理档位（service_tier: flex），回复可能明显变慢。仅对支持的服务商（如 OpenAI、Gemini、OpenRouter）生效。",
  "api.schema.llmRouting.configuredPoolTitle": "已配置的服务商（可直接复用，无需重填 Key）",
  "api.schema.llmRouting.mainTag": "主",
  "api.schema.llmRouting.addProviderButton": "添加服务商",
  "api.schema.llmRouting.addProviderTitle": "新增可复用的服务商",
  "api.schema.llmRouting.addProviderConfirm": "添加",
  "api.schema.llmRouting.addProviderKeyRequired": "请先填写该服务商的 API Key。",
  "api.schema.llmRouting.batchAssignLabel": "一键分配给所有功能",
  "api.schema.llmRouting.batchAssignApply": "应用到全部功能",
  "api.schema.llmRouting.featuresListAria": "按功能分配模型",
  "api.schema.llmRouting.followMainOption": "跟随主对话（{main}）",
  "api.schema.llmRouting.configuredGroup": "已配置的服务商",
  "api.schema.llmRouting.sameProviderAsMain": "{provider}（同主服务商，可选其他模型）",
  "api.schema.llmRouting.unconfiguredOption": "{provider}（未配置凭据）",
  "api.schema.llmRouting.memoryTitle": "记忆提取",
  "api.schema.llmRouting.memoryDesc": "从对话中整理长期记忆时使用的模型。",
  "api.schema.llmRouting.compactTitle": "历史压缩 / 摘要",
  "api.schema.llmRouting.compactDesc": "上下文过长时压缩旧对话、生成摘要使用的模型。",
  "api.schema.llmRouting.proactiveTitle": "主动发言（心跳 / 感知主动提问）",
  "api.schema.llmRouting.proactiveDesc": "角色主动开口（心跳插件、屏幕感知主动提问）时使用的模型。",
  "api.schema.llmRouting.perceptionTitle": "屏幕感知摘要",
  "api.schema.llmRouting.perceptionDesc": "把共享屏幕的识别结果整理成摘要时使用的模型。",
  "api.schema.llmRouting.stageCuesTitle": "配音标记与动作",
  "api.schema.llmRouting.stageCuesDesc":
    "每句有配音的台词在合成语音前，用来决定语气、表情和立绘动作（导演）的模型。建议选快速便宜的模型，不要开 Flex。",
  "api.schema.llmRouting.stageDirector": "导演模式",
  "api.schema.llmRouting.stageDirectorDesc":
    "开启时，每句有配音的台词在合成语音前都会单独请求一次这里选的模型，结合最近的对话决定语气、表情和动作；回应太慢时这句按原样播放。关闭为兼容模式：只有豆包这类需要两步标记的语音才使用它。",
  "api.schema.llmRouting.stageDirectorFollowsMain":
    "现在用的是主模型，每句台词多一次请求。建议给它单独选一个快速便宜的模型。",
  "api.schema.llmRouting.agentMainTitle": "执行任务",
  "api.schema.llmRouting.agentMainDesc":
    "执行任务时负责规划和多步骤工作的模型。任务需要及时完成，默认不跟随主对话的 Flex。",
  "api.schema.llmRouting.agentQuickTitle": "快速小任务",
  "api.schema.llmRouting.agentQuickDesc":
    "执行只读查询和简单修改等轻量任务的模型。建议选快速便宜的模型，默认不跟随主对话的 Flex。",
  "api.schema.llmRouting.provider": "服务商",
  "api.schema.llmRouting.model": "模型",
  "api.schema.llmRouting.modelPlaceholder": "留空使用默认模型",
  "api.schema.llmRouting.modelDefaultHint": "默认：{model}",
  "api.schema.llmRouting.apiKey": "API Key",
  "api.schema.llmRouting.apiKeyPlaceholder": "填写该服务商的 API Key",
  "api.schema.llmRouting.baseUrl": "接口地址",
  "api.schema.llmRouting.baseUrlPlaceholder": "留空使用默认地址",
  "api.schema.llmRouting.fetchMissing": "请先填写该服务商的 API Key（或检查接口地址），再获取模型列表。",
  "api.schema.llmRouting.missingProviderKey":
    "该服务商尚未填写 API Key，请点击上方「添加服务商」补充凭据，否则运行时会回退到主对话模型。",
  "api.schema.llmRouting.flex": "Flex 节能",
  "api.schema.llmRouting.flexUnsupported": "当前主对话服务商不支持 Flex 处理档位（service_tier=flex）。",
  "api.schema.llmRouting.flexStandardFallback": "容量不足时允许按原价",
  "api.schema.llmRouting.flexStandardFallbackDesc":
    "Flex 容量不足时会先用 Flex 等待重试 2 次；仍失败时，开启此项会按原价（标准档位）发送一次并在日志中标记，关闭（默认）时直接报错。",
  "api.schema.llmRouting.resetAll": "全部跟随主对话",
  "api.schema.llmRouting.apply": "应用",
} as const satisfies Record<string, string>;

export type LlmRoutingMessageKey = keyof typeof llmRoutingZhCNMessages;
