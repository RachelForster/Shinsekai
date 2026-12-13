import type { LlmRoutingMessageKey } from "../en/llmRouting";

export const llmRoutingJaMessages: Record<LlmRoutingMessageKey, string> = {
  "api.schema.llmRouting.title": "Flex 節約モードと機能別モデル",
  "api.schema.llmRouting.description":
    "以下の AI 機能はそれぞれ別のモデルを設定できます。「メイン会話に従う」ではメイン会話のモデルを使い、他のプロバイダーを選ぶとその機能に入力した API キー・エンドポイント・モデルを使います（メイン会話のキーは使いません）。Flex の切り替えは項目ごとに独立しています。",
  "api.schema.llmRouting.mainFlex": "メイン会話 · Flex 節約モード",
  "api.schema.llmRouting.mainFlexDesc":
    "メイン会話で安価だが遅い Flex 処理枠（service_tier: flex）を使います。応答が大きく遅くなる場合があります。対応プロバイダー（OpenAI、Gemini、OpenRouter など）でのみ使え、それ以外ではスイッチを操作できません。モデルが対応していない場合は通常枠で再試行します。",
  "api.schema.llmRouting.memoryTitle": "記憶抽出",
  "api.schema.llmRouting.memoryDesc": "会話から長期記憶を整理するときに使うモデルです。",
  "api.schema.llmRouting.compactTitle": "履歴圧縮 / 要約",
  "api.schema.llmRouting.compactDesc": "コンテキストが長くなったときに古い会話を圧縮・要約するモデルです。",
  "api.schema.llmRouting.proactiveTitle": "能動発話（ハートビート / 知覚）",
  "api.schema.llmRouting.proactiveDesc":
    "キャラクターから話しかけるとき（ハートビートプラグイン、画面知覚の問いかけ）に使うモデルです。",
  "api.schema.llmRouting.perceptionTitle": "画面知覚の要約",
  "api.schema.llmRouting.perceptionDesc": "共有画面の認識結果を要約するときに使うモデルです。",
  "api.schema.llmRouting.provider": "プロバイダー",
  "api.schema.llmRouting.providerDesc":
    "「メイン会話に従う」ではメイン会話のモデルを使います。他のプロバイダーでは下に専用のキーとモデルを入力してください。",
  "api.schema.llmRouting.followMain": "メイン会話に従う",
  "api.schema.llmRouting.model": "モデル",
  "api.schema.llmRouting.modelPlaceholder": "空欄でプロバイダーの既定モデル",
  "api.schema.llmRouting.apiKey": "API キー",
  "api.schema.llmRouting.apiKeyPlaceholder": "この機能専用の API キー",
  "api.schema.llmRouting.baseUrl": "エンドポイント URL",
  "api.schema.llmRouting.baseUrlPlaceholder": "空欄でプロバイダーの既定エンドポイント",
  "api.schema.llmRouting.fetchMissing":
    "モデル一覧を取得する前に、この項目の API キー（既定以外ならベース URL も）を入力してください。",
  "api.schema.llmRouting.flexUnsupported":
    "このサービスの公式 API は Flex 枠（service_tier=flex）に対応していないため、スイッチは使えません。Flex 対応のサービスに切り替えるとオンにできます。",
  "api.schema.llmRouting.flexStandardFallback": "容量不足時は通常料金を許可",
  "api.schema.llmRouting.flexStandardFallbackDesc":
    "Flex が混雑している場合は、待機しながら Flex で 2 回再試行します。それでも失敗したとき、オンにすると通常料金（標準枠）で 1 回送信してログに記録します。オフ（既定）の場合は通常料金で課金せずエラーにします。",
  "api.schema.llmRouting.flex": "Flex 節約モード",
  "api.schema.llmRouting.flexDesc":
    "この機能で安価だが遅い Flex 処理枠（service_tier: flex）を使います。メイン会話や他の機能の設定とは独立しています。対応プロバイダー（OpenAI、Gemini、OpenRouter など）でのみ使え、それ以外ではスイッチを操作できません。",
};
