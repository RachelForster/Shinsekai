export const ttsCloudZhCNMessages = {
  "api.tts.cloud.extra.reuseLlmKey": "复用对应 LLM 的 API Key",
  "api.tts.cloud.extra.apiKey": "TTS API Key",
  "api.tts.cloud.extra.sampleRate": "采样率",
  "api.tts.cloud.extra.baseUrl": "API Base URL",
  "api.tts.cloud.extra.model": "语音模型",
  "api.tts.cloud.extra.doubaoModelDesc":
    "seed-tts-2.0：2.0 官方音色；seed-icl-2.0：2.0 复刻音色；doubao-seed-tts-3.0：3.0（官方 3.0 音色和训练过 3.0 版本的复刻音色都用它，支持豆包情感标记）。点「获取可用模型」可查这个音色能用哪些。",
  "api.tts.deepseek.stella": "海星（女声） · stella",
  "api.tts.deepseek.tide": "暗潮（男声） · tide",
  "api.tts.deepseek.filterMarkdown": "过滤 Markdown 标记",
  "api.tts.deepseek.notice": "朗读文本将发送至 DeepSeek，按字符计费。",
  "api.tts.cloud.extra.voice": "默认音色",
  "api.tts.cloud.extra.voiceDesc": "各服务商默认音色名或音色 ID；若配置了按角色映射则会优先匹配角色。",
  "api.tts.cloud.extra.mossModelDesc":
    "2.0 Pro 最有表现力；2.0 Flash 出声更快；1.5 Flash 能说粤语；1.0 Pro 不能指定语言。",
  "api.tts.cloud.extra.mossVoiceDesc":
    "在 MOSS 音色库的音色卡片上点复制图标，把 ID 贴到这里。想用自己的声音，先在 MOSS 网站注册音色。",
  "api.tts.cloud.extra.characterVoices": "按角色音色映射",
  "api.tts.cloud.extra.characterVoicesDesc": "为不同角色分配专属音色 ID；点击编辑可在表格弹窗中按角色配置。",
  "api.tts.cloud.extra.groupId": "Group ID",
  "api.tts.cloud.extra.groupIdDesc": "MiniMax 旧版 API Key 若需指定 Group ID 可在此填写；新版一般留空。",
  "api.tts.cloud.extra.responseFormat": "返回音频格式",
  "api.tts.cloud.extra.enableZeroShot": "有角色参考音频时尝试零样本音色克隆",
  "api.tts.cloud.extra.enableVoiceInstruction": "发送情绪标签作为语音演绎指令",
  "api.tts.cloud.extra.emotionCueStyle": "情感描写方式",
  "api.tts.cloud.extra.emotionCueStyleDesc": "只列出当前模型能用的方式。由单独的补充请求来写，不占用主回复。",
  "api.tts.cloud.extra.emotionCueStyle.inline_tags": "豆包情感标记（如 [sighs]、[happy]，插在句中，一次合成）",
  "api.tts.cloud.extra.emotionCueStyle.voice_instruction": "语音演绎指令（一句话描述语气，如“低声轻笑”）",
  "api.tts.cloud.extra.emotionCueStyle.off": "不使用",
  "api.tts.cloud.extra.stability": "语音稳定性",
  "api.tts.cloud.extra.stabilityDesc": "控制 ElevenLabs 合成声线的稳定与一致性（0.0-1.0），数值越高越平稳、变化越少。",
  "api.tts.cloud.extra.similarityBoost": "音色相似度增强",
  "api.tts.cloud.extra.similarityBoostDesc": "控制 ElevenLabs 输出音色贴近原说话人特征的程度（0.0-1.0）。",
  "api.tts.cloud.extra.requestTimeout": "请求超时",
  "api.tts.cloud.extra.requestTimeoutDesc": "单次云端语音合成 HTTP 请求等待超时时间（单位：秒）。",
} as const;

export type TtsCloudMessageKey = keyof typeof ttsCloudZhCNMessages;
