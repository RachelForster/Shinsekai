import type { LlmRoutingMessageKey } from "../en/llmRouting";

export const llmRoutingJaMessages: Record<LlmRoutingMessageKey, string> = {
  "api.schema.llmRouting.title": "機能別モデルと Flex 節約モード",
  "api.schema.llmRouting.description":
    "AI 機能ごとに使用するモデルを指定します。プロバイダーが「メイン会話に従う」でモデルが空欄の場合はメイン会話のモデルを使います。選択したプロバイダーの API キーを上で設定してください。",
  "api.schema.llmRouting.followMain": "メイン会話に従う",
  "api.schema.llmRouting.modelPlaceholder": "空欄でプロバイダーの設定済みモデルを使用",
  "api.schema.llmRouting.flexMode": "Flex 節約モード",
  "api.schema.llmRouting.flexModeDesc":
    "バックグラウンド処理（記憶抽出・履歴圧縮・知覚要約）で、安価だが遅い Flex 処理枠（service_tier: flex）を使います。対応プロバイダー（OpenAI など）でのみ有効で、それ以外では自動的に無視されます。メイン会話と能動発話には影響しません。",
  "api.schema.llmRouting.memoryProvider": "記憶抽出 · プロバイダー",
  "api.schema.llmRouting.memoryModel": "記憶抽出 · モデル",
  "api.schema.llmRouting.compactProvider": "履歴圧縮 / 要約 · プロバイダー",
  "api.schema.llmRouting.compactModel": "履歴圧縮 / 要約 · モデル",
  "api.schema.llmRouting.proactiveProvider": "能動発話（ハートビート / 知覚）· プロバイダー",
  "api.schema.llmRouting.proactiveModel": "能動発話（ハートビート / 知覚）· モデル",
  "api.schema.llmRouting.perceptionProvider": "画面知覚の要約 · プロバイダー",
  "api.schema.llmRouting.perceptionModel": "画面知覚の要約 · モデル",
};
