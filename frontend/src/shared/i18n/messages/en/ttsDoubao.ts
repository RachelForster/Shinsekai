import type { ttsDoubaoZhCNMessages } from "../zh_CN/ttsDoubao";

export type TtsDoubaoMessageKey = keyof typeof ttsDoubaoZhCNMessages;

export const ttsDoubaoEnMessages: Record<TtsDoubaoMessageKey, string> = {
  "api.tts.cloud.extra.emotionCueStyle.tone_segments":
    "Tone spans (the line cut where its tone turns, each span with a short tone description; at most two spans per request, then joined)",
  "api.tts.cloud.extra.tts3SimilarityBoost": "Closer to the original voice",
  "api.tts.cloud.extra.tts3SimilarityBoostDesc": "Keeps a cloned voice nearer to its recording. Cloned voices only.",
  "api.tts.cloud.extra.tts3SharedContext": "Lines share context",
  "api.tts.cloud.extra.tts3SharedContextDesc":
    "Lines in a row with the same voice carry on from the one before, so they flow better.",
  "api.tts.cloud.extra.tts3FidelityBoost": "Quality first",
  "api.tts.cloud.extra.tts3FidelityBoostDesc":
    "On: steadier audio. Off: more emotion tags work (about 82 instead of about 36).",
  "api.tts.cloud.extra.tts3SpeedScale": "3.0 speed",
  "api.tts.cloud.extra.tts3SpeedScaleDesc":
    "Multiplies the global speed; 1 (no change) by default. 3.0 speaks a little fast, so try 0.9 if it feels rushed.",
  "api.tts.cloud.extra.tts3Pitch": "Pitch",
  "api.tts.cloud.extra.tts3PitchDesc": "-12 to 12 semitones; 0 keeps the voice as is.",
  "api.tts.cloud.extra.tts3Volume": "Volume",
  "api.tts.cloud.extra.tts3VolumeDesc": "0.5× to 2×; 1 keeps the volume as is.",
  "api.tts.cloud.fetchModels": "Find usable models",
  "api.tts.cloud.fetchingModels": "Trying each model…",
  "api.tts.cloud.fetchModelsTitle": "Voice model",
  "api.tts.cloud.fetchModelsDone":
    "This API key and voice can use {count}: {models} (each model was asked to say one character).",
  "api.tts.cloud.fetchModelsEmpty":
    "All {count} models were tried and none works with this API key and voice. Check the voice ID and the services enabled in the console.",
  "api.tts.cloud.fetchModelsFailed": "Could not find the usable models.",
};
