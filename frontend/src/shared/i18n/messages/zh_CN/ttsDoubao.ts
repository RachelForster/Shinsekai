export const ttsDoubaoZhCNMessages = {
  "api.tts.cloud.extra.emotionCueStyle.tone_segments":
    "语气分段（按语气转折分段，每段配一句语气描述，每次最多合成两段再拼接）",
  "api.tts.cloud.extra.tts3SimilarityBoost": "更像原声",
  "api.tts.cloud.extra.tts3SimilarityBoostDesc": "让复刻音色更贴近录音原声，只对复刻音色有效。",
  "api.tts.cloud.extra.tts3SharedContext": "多句共用上下文",
  "api.tts.cloud.extra.tts3SharedContextDesc": "同一个音色的连续几句接着上一句的语气说，前后更连贯。",
  "api.tts.cloud.extra.tts3FidelityBoost": "音质优先",
  "api.tts.cloud.extra.tts3FidelityBoostDesc": "开启时音质更稳；关闭后能用的情感标记更多（约 82 个，开启时约 36 个）。",
  "api.tts.cloud.extra.tts3SpeedScale": "3.0 语速",
  "api.tts.cloud.extra.tts3SpeedScaleDesc":
    "在全局语速上再乘的倍数，默认 1（不变）。3.0 本身偏快，觉得快可以调到 0.9。",
  "api.tts.cloud.extra.tts3Pitch": "音调",
  "api.tts.cloud.extra.tts3PitchDesc": "-12 到 12 个半音，0 为原调。",
  "api.tts.cloud.extra.tts3Volume": "音量",
  "api.tts.cloud.extra.tts3VolumeDesc": "0.5 到 2 倍，1 为原音量。",
  "api.tts.cloud.fetchModels": "获取可用模型",
  "api.tts.cloud.fetchingModels": "正在逐个试…",
  "api.tts.cloud.fetchModelsTitle": "语音模型",
  "api.tts.cloud.fetchModelsDone": "这个 API Key 和音色能用 {count} 个：{models}（每个模型试合成了 1 个字）。",
  "api.tts.cloud.fetchModelsEmpty":
    "{count} 个模型都试过了，这个 API Key 和音色都用不了。请检查音色 ID 和控制台里开通的服务。",
  "api.tts.cloud.fetchModelsFailed": "获取可用模型失败。",
} as const;
