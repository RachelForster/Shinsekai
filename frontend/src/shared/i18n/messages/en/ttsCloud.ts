import type { TtsCloudMessageKey } from "../zh_CN/ttsCloud";

export const ttsCloudEnMessages: Record<TtsCloudMessageKey, string> = {
  "api.tts.cloud.extra.reuseLlmKey": "Reuse matching LLM API key",
  "api.tts.cloud.extra.apiKey": "TTS API Key",
  "api.tts.cloud.extra.sampleRate": "Sample rate",
  "api.tts.cloud.extra.baseUrl": "API Base URL",
  "api.tts.cloud.extra.model": "TTS Model",
  "api.tts.cloud.extra.doubaoModelDesc":
    "seed-tts-2.0: official 2.0 voices; seed-icl-2.0: voices cloned for 2.0; doubao-seed-tts-3.0: 3.0 (official 3.0 voices and voices cloned for 3.0; reads Doubao emotion tags). “Find usable models” shows which ones this voice can use.",
  "api.tts.deepseek.stella": "Stella (female) · stella",
  "api.tts.deepseek.tide": "Tide (male) · tide",
  "api.tts.deepseek.filterMarkdown": "Strip Markdown",
  "api.tts.deepseek.notice": "Text is sent to DeepSeek and billed by character.",
  "api.tts.cloud.extra.voice": "Default Voice ID",
  "api.tts.cloud.extra.voiceDesc":
    "Default voice preset or ID; overridden by per-character voice mappings when matched.",
  "api.tts.cloud.extra.mossModelDesc":
    "2.0 Pro is the most expressive; 2.0 Flash starts sooner; 1.5 Flash speaks Cantonese; 1.0 Pro cannot be told the language.",
  "api.tts.cloud.extra.mossVoiceDesc":
    "Copy the ID with the copy icon on a card in the MOSS voice library. To use your own voice, register it on the MOSS site first.",
  "api.tts.cloud.extra.characterVoices": "Character Voice Map",
  "api.tts.cloud.extra.characterVoicesDesc":
    "Assign dedicated voice IDs per character; click Edit to configure them in a table dialog.",
  "api.tts.cloud.extra.groupId": "Group ID",
  "api.tts.cloud.extra.groupIdDesc": "Optional Group ID for legacy MiniMax API keys; leave blank for standard keys.",
  "api.tts.cloud.extra.responseFormat": "Audio Format",
  "api.tts.cloud.extra.enableZeroShot": "Enable zero-shot voice cloning with character reference audio",
  "api.tts.cloud.extra.enableVoiceInstruction": "Send emotion tags as speech style instructions",
  "api.tts.cloud.extra.emotionCueStyle": "Emotion cue style",
  "api.tts.cloud.extra.emotionCueStyleDesc":
    "Only the styles the current model can use are listed. Written by a separate request, not by the main reply.",
  "api.tts.cloud.extra.emotionCueStyle.inline_tags":
    "Doubao emotion tags (like [sighs] or [happy], placed in the line; one request)",
  "api.tts.cloud.extra.emotionCueStyle.voice_instruction":
    "Voice direction (one phrase on the tone, like “soft chuckle”)",
  "api.tts.cloud.extra.emotionCueStyle.off": "None",
  "api.tts.cloud.extra.stability": "Voice Stability",
  "api.tts.cloud.extra.stabilityDesc":
    "Controls ElevenLabs voice consistency (0.0-1.0); higher values produce steadier delivery with less variation.",
  "api.tts.cloud.extra.similarityBoost": "Similarity Boost",
  "api.tts.cloud.extra.similarityBoostDesc":
    "Controls how closely ElevenLabs output matches the target speaker characteristics (0.0-1.0).",
  "api.tts.cloud.extra.requestTimeout": "Request Timeout",
  "api.tts.cloud.extra.requestTimeoutDesc": "Maximum wait time in seconds for a single cloud TTS HTTP request.",
};
