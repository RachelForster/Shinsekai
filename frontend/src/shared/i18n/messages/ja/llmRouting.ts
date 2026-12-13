import type { LlmRoutingMessageKey } from "../en/llmRouting";

export const llmRoutingJaMessages: Record<LlmRoutingMessageKey, string> = {
  "api.schema.llmRouting.title": "メイン会話 · Flex 節約",
  "api.schema.llmRouting.description":
    "メイン会話のモデルは上で設定します。ここではメイン会話で安価だが遅い Flex 処理枠を使うかどうかだけを切り替えます。",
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
    "「メイン会話のモデルを使う」ではメイン会話のモデルとキーを使い、下の Flex スイッチだけが独立します。他のプロバイダーを選ぶ場合は、このサブモデル専用のキーとモデルを入力してください。",
  "api.schema.llmRouting.followMain": "メイン会話のモデルを使う",
  "api.schema.llmRouting.model": "モデル",
  "api.schema.llmRouting.modelPlaceholder": "空欄でプロバイダーの既定モデル",
  "api.schema.llmRouting.apiKey": "API キー",
  "api.schema.llmRouting.apiKeyPlaceholder": "このサブモデル専用の API キー",
  "api.schema.llmRouting.baseUrl": "エンドポイント URL",
  "api.schema.llmRouting.baseUrlPlaceholder": "空欄でプロバイダーの既定エンドポイント",
  "api.schema.llmRouting.fetchMissing":
    "モデル一覧を取得する前に、このサブモデルの API キー（既定以外の場合はエンドポイントも）を入力してください。",
  "api.schema.llmRouting.flexUnsupported":
    "このサービスの公式 API は Flex 枠（service_tier=flex）に対応していないため、スイッチは使えません。Flex 対応のサービスに切り替えるとオンにできます。",
  "api.schema.llmRouting.flexStandardFallback": "容量不足時は通常料金を許可",
  "api.schema.llmRouting.flexStandardFallbackDesc":
    "Flex が混雑している場合は、待機しながら Flex で 2 回再試行します。それでも失敗したとき、オンにすると通常料金（標準枠）で 1 回送信してログに記録します。オフ（既定）の場合は通常料金で課金せずエラーにします。",
  "api.schema.llmRouting.flex": "Flex 節約モード",
  "api.schema.llmRouting.flexDesc":
    "このサブモデルが担当する機能で、安価だが遅い Flex 処理枠（service_tier: flex）を使います。メイン会話や他のサブモデルの設定とは独立しています。対応プロバイダーでのみ有効です。",
  "api.schema.llmRouting.secondaryTitle": "サブモデルと機能の割り当て",
  "api.schema.llmRouting.secondaryDescription":
    "サブモデルは一度入力すれば、担当する機能にチェックを入れるだけで使えます。1 つの機能を担当できるサブモデルは 1 つだけで、どのサブモデルにもチェックされていない機能はメイン会話のモデルを使います。API キーを入力すると利用可能なモデルを自動で取得します。",
  "api.schema.llmRouting.secondaryList": "サブモデル一覧",
  "api.schema.llmRouting.secondaryAdd": "サブモデルを追加",
  "api.schema.llmRouting.secondaryEmpty": "サブモデルはまだありません。すべての機能がメイン会話のモデルを使います。",
  "api.schema.llmRouting.secondaryName": "サブモデル名",
  "api.schema.llmRouting.secondaryDefaultName": "サブモデル {index}",
  "api.schema.llmRouting.secondaryRemove": "{name} を削除",
  "api.schema.llmRouting.secondaryFeatures": "このサブモデルが担当する機能",
  "api.schema.llmRouting.secondaryFeatureTaken": "（「{name}」が使用中）",
};
