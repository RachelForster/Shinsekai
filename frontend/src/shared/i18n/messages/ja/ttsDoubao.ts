import type { TtsDoubaoMessageKey } from "../en/ttsDoubao";

export const ttsDoubaoJaMessages: Record<TtsDoubaoMessageKey, string> = {
  "api.tts.cloud.extra.emotionCueStyle.tone_segments":
    "口調の区切り（口調が変わる所で区切り、区間ごとに口調の説明を付ける。1 回に 2 区間まで合成してつなぐ）",
  "api.tts.cloud.extra.tts3SimilarityBoost": "元の声に近づける",
  "api.tts.cloud.extra.tts3SimilarityBoostDesc": "クローン音色を録音した声により近づけます。クローン音色のみ有効です。",
  "api.tts.cloud.extra.tts3SharedContext": "複数のセリフで文脈を共有",
  "api.tts.cloud.extra.tts3SharedContextDesc":
    "同じ音色で続くセリフが前のセリフの口調を引き継ぎ、つながりが自然になります。",
  "api.tts.cloud.extra.tts3FidelityBoost": "音質優先",
  "api.tts.cloud.extra.tts3FidelityBoostDesc":
    "オンで音質が安定します。オフにすると使える感情タグが増えます（オン時約 36 個、オフ時約 82 個）。",
  "api.tts.cloud.extra.tts3SpeedScale": "3.0 の話速",
  "api.tts.cloud.extra.tts3SpeedScaleDesc":
    "全体の話速にかける倍率で、既定は 1（変更なし）。3.0 はやや速めなので、速いと感じたら 0.9 にしてください。",
  "api.tts.cloud.extra.tts3Pitch": "ピッチ",
  "api.tts.cloud.extra.tts3PitchDesc": "-12〜12 半音。0 で元の高さです。",
  "api.tts.cloud.extra.tts3Volume": "音量",
  "api.tts.cloud.extra.tts3VolumeDesc": "0.5〜2 倍。1 で元の音量です。",
  "api.tts.cloud.fetchModels": "使えるモデルを取得",
  "api.tts.cloud.fetchingModels": "順に試しています…",
  "api.tts.cloud.fetchModelsTitle": "音声モデル",
  "api.tts.cloud.fetchModelsDone":
    "この API キーと音色で使えるのは {count} 個：{models}（各モデルで 1 文字だけ試しに合成しました）。",
  "api.tts.cloud.fetchModelsEmpty":
    "{count} 個のモデルをすべて試しましたが、この API キーと音色で使えるものはありません。音色 ID とコンソールで有効にしたサービスを確認してください。",
  "api.tts.cloud.fetchModelsFailed": "使えるモデルを取得できませんでした。",
};
