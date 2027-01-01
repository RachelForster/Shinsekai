import type { TtsCloudMessageKey } from "../zh_CN/ttsCloud";

export const ttsCloudJaMessages: Record<TtsCloudMessageKey, string> = {
  "api.tts.cloud.extra.reuseLlmKey": "対応する LLM の API キーを再利用",
  "api.tts.cloud.extra.apiKey": "TTS API キー",
  "api.tts.cloud.extra.sampleRate": "サンプリングレート",
  "api.tts.cloud.extra.baseUrl": "API Base URL",
  "api.tts.cloud.extra.model": "音声モデル",
  "api.tts.cloud.extra.doubaoModelDesc":
    "seed-tts-2.0：2.0 公式音色、seed-icl-2.0：2.0 クローン音色、doubao-seed-tts-3.0：3.0（3.0 公式音色と 3.0 用に学習したクローン音色。Doubao 感情タグに対応）。「使えるモデルを取得」でこの音色が使えるモデルを確認できます。",
  "api.tts.deepseek.stella": "海星（女性） · stella",
  "api.tts.deepseek.tide": "暗潮（男性） · tide",
  "api.tts.deepseek.filterMarkdown": "Markdown 記号を除去",
  "api.tts.deepseek.notice": "読み上げるテキストは DeepSeek に送信され、文字数に応じて課金されます。",
  "api.tts.cloud.extra.voice": "デフォルト音色",
  "api.tts.cloud.extra.voiceDesc":
    "既定のボイス名または ID。キャラクター別マッピングが一致する場合はそちらが優先されます。",
  "api.tts.cloud.extra.mossModelDesc":
    "2.0 Pro は表現力が最も高く、2.0 Flash は再生開始が速め。1.5 Flash は広東語に対応し、1.0 Pro は言語を指定できません。",
  "api.tts.cloud.extra.mossVoiceDesc":
    "MOSS の音色ライブラリでカードのコピーアイコンを押し、ID をここに貼り付けます。自分の声を使うには、先に MOSS のサイトで音色を登録してください。",
  "api.tts.cloud.extra.characterVoices": "キャラクター別音色マップ",
  "api.tts.cloud.extra.characterVoicesDesc":
    "キャラクターごとに専用ボイス ID を割り当てます。編集からテーブル形式で設定できます。",
  "api.tts.cloud.extra.groupId": "Group ID",
  "api.tts.cloud.extra.groupIdDesc": "旧式 MiniMax API キー用の Group ID（通常は空欄のままで問題ありません）。",
  "api.tts.cloud.extra.responseFormat": "出力音声フォーマット",
  "api.tts.cloud.extra.enableZeroShot": "参照音声がある場合はゼロショット音色クローンを試行",
  "api.tts.cloud.extra.enableVoiceInstruction": "感情タグを発話スタイル指示として送信",
  "api.tts.cloud.extra.emotionCueStyle": "感情の表し方",
  "api.tts.cloud.extra.emotionCueStyleDesc":
    "今のモデルで使える方法だけを表示します。メインの返信ではなく、別の補足リクエストが書きます。",
  "api.tts.cloud.extra.emotionCueStyle.inline_tags":
    "Doubao 感情タグ（[sighs]、[happy] など、セリフ内に挿入。1 回で合成）",
  "api.tts.cloud.extra.emotionCueStyle.voice_instruction": "音声演技の指示（「小さく笑う」など口調を一言で）",
  "api.tts.cloud.extra.emotionCueStyle.off": "使わない",
  "api.tts.cloud.extra.stability": "音声の安定性",
  "api.tts.cloud.extra.stabilityDesc":
    "ElevenLabs 音声の安定性（0.0-1.0）を制御します。高いほど落ち着いた一貫した発話になります。",
  "api.tts.cloud.extra.similarityBoost": "声質の類似度ブースト",
  "api.tts.cloud.extra.similarityBoostDesc":
    "ElevenLabs の出力がターゲット話者の声質にどれだけ近づくか（0.0-1.0）を制御します。",
  "api.tts.cloud.extra.requestTimeout": "リクエストタイムアウト",
  "api.tts.cloud.extra.requestTimeoutDesc": "クラウド音声合成の 1 リクエストあたりの最大待機時間（秒）。",
};
