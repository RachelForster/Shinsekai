import type { LlmRoutingMessageKey } from "../zh_CN/llmRouting";

export const llmRoutingJaMessages: Record<LlmRoutingMessageKey, string> = {
  "api.schema.llmRouting.trigger": "モデル割当",
  "api.schema.llmRouting.triggerTooltip":
    "記憶抽出・履歴圧縮・能動発話・画面知覚に対して既存のプロバイダーと Flex 節約を割り当てます",
  "api.schema.llmRouting.dialogTitle": "機能別モデル割当と Flex 節約",
  "api.schema.llmRouting.dialogSubtitle":
    "設定済みのプロバイダーとモデルを機能ごとに選べます。API キーの再入力は不要です。未指定の機能はメイン会話のモデルを使います。",
  "api.schema.llmRouting.mainBadge": "メイン会話",
  "api.schema.llmRouting.mainFlex": "メイン会話 · Flex 節約モード",
  "api.schema.llmRouting.mainFlexDesc":
    "メイン会話で安価だが遅い Flex 処理枠（service_tier: flex）を使います。応答が遅くなる場合があります。OpenAI、Gemini、OpenRouter など対応プロバイダーでのみ有効です。",
  "api.schema.llmRouting.configuredPoolTitle": "設定済みプロバイダー（キーの再入力なしでそのまま利用可能）",
  "api.schema.llmRouting.mainTag": "メイン",
  "api.schema.llmRouting.addProviderButton": "プロバイダー追加",
  "api.schema.llmRouting.addProviderTitle": "再利用できるプロバイダーを追加",
  "api.schema.llmRouting.addProviderConfirm": "追加",
  "api.schema.llmRouting.addProviderKeyRequired": "先にこのプロバイダーの API キーを入力してください。",
  "api.schema.llmRouting.batchAssignLabel": "すべての機能に一括適用",
  "api.schema.llmRouting.batchAssignApply": "すべてに適用",
  "api.schema.llmRouting.featuresListAria": "機能別のモデル割当",
  "api.schema.llmRouting.followMainOption": "メイン会話に従う（{main}）",
  "api.schema.llmRouting.configuredGroup": "設定済みプロバイダー",
  "api.schema.llmRouting.sameProviderAsMain": "{provider}（メインと同じ・別モデル選択可）",
  "api.schema.llmRouting.unconfiguredOption": "{provider}（認証情報未設定）",
  "api.schema.llmRouting.memoryTitle": "記憶抽出",
  "api.schema.llmRouting.memoryDesc": "会話から長期記憶を整理するときに使うモデルです。",
  "api.schema.llmRouting.compactTitle": "履歴圧縮 / 要約",
  "api.schema.llmRouting.compactDesc": "コンテキストが長くなったときに古い会話を圧縮・要約するモデルです。",
  "api.schema.llmRouting.proactiveTitle": "能動発話（ハートビート / 知覚）",
  "api.schema.llmRouting.proactiveDesc":
    "キャラクターから話しかけるとき（ハートビートプラグイン、画面知覚の問いかけ）に使うモデルです。",
  "api.schema.llmRouting.perceptionTitle": "画面知覚の要約",
  "api.schema.llmRouting.perceptionDesc": "共有画面の認識結果を要約するときに使うモデルです。",
  "api.schema.llmRouting.stageCuesTitle": "音声タグと動き",
  "api.schema.llmRouting.stageCuesDesc":
    "音声付きの各セリフについて、音声を作る前に口調・表情・立ち絵の動きを決める（演出）モデルです。速くて安いモデルを選び、Flex はオフのままにしてください。",
  "api.schema.llmRouting.stageDirector": "演出モード",
  "api.schema.llmRouting.stageDirectorDesc":
    "オンにすると、音声付きの各セリフごとに音声を作る前にここで選んだモデルへ短い依頼を一度送り、直近の会話から口調・表情・動きを決めます。応答が遅いときはそのまま再生します。オフは互換モードで、Doubao のような二段階の音声だけが使います。",
  "api.schema.llmRouting.stageDirectorFollowsMain":
    "今はメイン会話のモデルを使っており、セリフごとに依頼が一回増えます。速くて安いモデルを個別に選ぶことをおすすめします。",
  "api.schema.llmRouting.agentMainTitle": "タスク実行",
  "api.schema.llmRouting.agentMainDesc":
    "タスク実行で計画と複数ステップの作業を担うモデルです。タスクは速やかに終える必要があるため、既定ではメイン会話の Flex に従いません。",
  "api.schema.llmRouting.agentQuickTitle": "簡単なタスク",
  "api.schema.llmRouting.agentQuickDesc":
    "読み取り専用の確認や簡単な修正など軽いタスクに使うモデルです。速くて安いモデルを選んでください。既定ではメイン会話の Flex に従いません。",
  "api.schema.llmRouting.provider": "プロバイダー",
  "api.schema.llmRouting.model": "モデル",
  "api.schema.llmRouting.modelPlaceholder": "空欄で既定のモデルを使用",
  "api.schema.llmRouting.modelDefaultHint": "既定：{model}",
  "api.schema.llmRouting.apiKey": "API キー",
  "api.schema.llmRouting.apiKeyPlaceholder": "このプロバイダーの API キー",
  "api.schema.llmRouting.baseUrl": "エンドポイント URL",
  "api.schema.llmRouting.baseUrlPlaceholder": "空欄で既定の URL を使用",
  "api.schema.llmRouting.fetchMissing":
    "モデル一覧を取得する前に、このプロバイダーの API キー（および URL）を入力してください。",
  "api.schema.llmRouting.missingProviderKey":
    "このプロバイダーには API キーが未設定です。上の「プロバイダー追加」から設定してください（未設定時はメイン会話にフォールバックします）。",
  "api.schema.llmRouting.flex": "Flex 節約",
  "api.schema.llmRouting.flexUnsupported":
    "現在のメイン会話プロバイダーは Flex 処理枠（service_tier=flex）に対応していません。",
  "api.schema.llmRouting.flexStandardFallback": "容量不足時は通常料金を許可",
  "api.schema.llmRouting.flexStandardFallbackDesc":
    "Flex が混雑している場合は Flex で 2 回再試行します。それでも失敗したとき、オンにすると通常料金（標準枠）で 1 回送信してログに記録し、オフ（既定）の場合はエラーにします。",
  "api.schema.llmRouting.resetAll": "すべてメインに従う",
  "api.schema.llmRouting.apply": "適用",
};
