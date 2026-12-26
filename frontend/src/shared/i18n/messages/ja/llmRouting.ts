import type { LlmRoutingMessageKey } from "../en/llmRouting";

export const llmRoutingJaMessages: Record<LlmRoutingMessageKey, string> = {
  "api.schema.llmRouting.trigger": "モデル割当",
  "api.schema.llmRouting.triggerTooltip":
    "メイン・節約・高速・高性能の 4 段階でモデルを割り当てます。記憶、能動発話、画面知覚、音声タグ、タスク実行は属する段階のモデルを使います。Flex 節約もここで設定します",
  "api.schema.llmRouting.dialogTitle": "モデル割当",
  "api.schema.llmRouting.dialogSubtitle":
    "段階ごとにモデルを 1 つ選びます。各機能は属する段階のモデルを使います。モデル未選択の段階はメイン会話のモデルを使います。",
  "api.schema.llmRouting.mainFlex": "メイン会話 · Flex 節約モード",
  "api.schema.llmRouting.mainFlexDesc":
    "メイン会話で安価だが遅い Flex 処理枠（service_tier: flex）を使います。応答が遅くなる場合があります。OpenAI、Gemini、OpenRouter など対応プロバイダーでのみ有効です。",
  "api.schema.llmRouting.configuredPoolTitle": "設定済みプロバイダー（キーの再入力なしでそのまま利用可能）",
  "api.schema.llmRouting.mainTag": "メイン",
  "api.schema.llmRouting.addProviderButton": "プロバイダー追加",
  "api.schema.llmRouting.addProviderTitle": "再利用できるプロバイダーを追加",
  "api.schema.llmRouting.addProviderConfirm": "追加",
  "api.schema.llmRouting.addProviderKeyRequired": "先にこのプロバイダーの API キーを入力してください。",
  "api.schema.llmRouting.tierMain": "メイン",
  "api.schema.llmRouting.tierMainDesc": "メイン会話のモデル。「LLM API」で変更します",
  "api.schema.llmRouting.tierSave": "節約",
  "api.schema.llmRouting.tierSaveDesc": "安さ優先。遅くても問題ない用途",
  "api.schema.llmRouting.tierFast": "高速",
  "api.schema.llmRouting.tierFastDesc": "すぐに結果が要る小さな処理",
  "api.schema.llmRouting.tierStrong": "高性能",
  "api.schema.llmRouting.tierStrongDesc": "難しいタスク。品質優先",
  "api.schema.llmRouting.tierProviderLabel": "「{tier}」のプロバイダー",
  "api.schema.llmRouting.tierFeatures": "担当する機能",
  "api.schema.llmRouting.tierNoFeatures": "この段階に属する機能はまだありません",
  "api.schema.llmRouting.tierOwnKey":
    "この段階は専用に保存したキーを使っています。プロバイダーを変えるとキーは消えます。",
  "api.schema.llmRouting.tierFollowsMainFlex": "メイン会話のモデルを使い、{features}はメイン会話の Flex にも従います。",
  "api.schema.llmRouting.moveFeatureHere": "ここへ移す…",
  "api.schema.llmRouting.moveFeatureHereLabel": "機能を「{tier}」へ移す",
  "api.schema.llmRouting.moveFeatureOption": "{feature}（現在：{tier}）",
  "api.schema.llmRouting.moveFeatureToMain": "{feature}を「{tier}」へ移す",
  "api.schema.llmRouting.detailsTitle": "詳細な割り当て",
  "api.schema.llmRouting.detailsDesc": "機能ごとに段階を選びます",
  "api.schema.llmRouting.keptTitle": "保存済みで今は使われていないモデル",
  "api.schema.llmRouting.keptDesc":
    "各段階で選んだモデルと異なるため、ここに残してあり、呼び出されません。どれかの段階で使うか、削除してください。",
  "api.schema.llmRouting.keptUsedBy": "以前は{features}で使用",
  "api.schema.llmRouting.keptOwnKey": "専用キーあり",
  "api.schema.llmRouting.keptPlace": "段階で使う…",
  "api.schema.llmRouting.keptPlaceLabel": "{model} を段階で使う",
  "api.schema.llmRouting.keptRemove": "{model} を削除",
  "api.schema.llmRouting.listSeparator": "、",
  "api.schema.llmRouting.resetAssignment": "既定の割り当てに戻す",
  "api.schema.llmRouting.followMainOption": "メインのモデルを使う（{main}）",
  "api.schema.llmRouting.configuredGroup": "設定済みプロバイダー",
  "api.schema.llmRouting.sameProviderAsMain": "{provider}（メインと同じ）",
  "api.schema.llmRouting.unconfiguredOption": "{provider}（認証情報未設定）",
  "api.schema.llmRouting.memoryTitle": "記憶抽出",
  "api.schema.llmRouting.memoryDesc": "会話から長期記憶を整理するときに使うモデルです。",
  "api.schema.llmRouting.compactTitle": "履歴圧縮 / 要約",
  "api.schema.llmRouting.compactDesc": "コンテキストが長くなったときに古い会話を圧縮・要約するモデルです。",
  "api.schema.llmRouting.proactiveTitle": "能動発話",
  "api.schema.llmRouting.proactiveDesc":
    "誰も話していないときにキャラクターから話しかける場合（ハートビートプラグインの問いかけなど）に使うモデルです。画面知覚から始まる発話はメイン会話のモデルを使います。",
  "api.schema.llmRouting.perceptionTitle": "画面知覚の要約",
  "api.schema.llmRouting.perceptionDesc": "共有画面の認識結果を要約するときに使うモデルです。",
  "api.schema.llmRouting.stageCuesTitle": "音声タグと動き",
  "api.schema.llmRouting.stageCuesDesc":
    "音声付きの各セリフについて、音声を作る前に口調・表情・立ち絵の動きを決める（演出）モデルです。速くて安いモデルを選び、Flex はオフのままにしてください。",
  "api.schema.llmRouting.stageDirector": "演出モード",
  "api.schema.llmRouting.stageDirectorDesc":
    "オンにすると、音声付きの各セリフごとに音声を作る前にこの段階のモデルへ短い依頼を一度送り、直近の会話から口調・表情・動きを決めます。応答が遅いときはそのまま再生します。オフは互換モードで、Doubao のような二段階の音声だけが使います。",
  "api.schema.llmRouting.stageDirectorFollowsMain":
    "「音声タグと動き」は今メイン会話のモデルを使っており、セリフごとに依頼が一回増えます。「高速」に置き、そこに速くて安いモデルを選ぶことをおすすめします。",
  "api.schema.llmRouting.agentMainTitle": "タスク実行",
  "api.schema.llmRouting.agentMainDesc":
    "タスク実行で計画と複数ステップの作業を担うモデルです。タスクは速やかに終える必要があるため、既定ではメイン会話の Flex に従いません。",
  "api.schema.llmRouting.agentQuickTitle": "簡単なタスク",
  "api.schema.llmRouting.agentQuickDesc":
    "読み取り専用の確認や簡単な修正など軽いタスクに使うモデルです。速くて安いモデルを選んでください。既定ではメイン会話の Flex に従いません。",
  "api.schema.llmRouting.permissionCheckTitle": "権限の判断",
  "api.schema.llmRouting.permissionCheckDesc":
    "権限レベルが「自動」のとき、アシスタントの操作を直接実行できるか、先に承認が必要かをこのモデルが評価します。高速で低コストのモデルで十分です。既定ではメイン会話の Flex に従いません。",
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
    "このプロバイダーには API キーが未設定です。下の「プロバイダー追加」から設定してください（未設定時はメイン会話にフォールバックします）。",
  "api.schema.llmRouting.flexUnsupported":
    "現在のメイン会話プロバイダーは Flex 処理枠（service_tier=flex）に対応していません。",
  "api.schema.llmRouting.flexStandardFallback": "容量不足時は通常料金を許可",
  "api.schema.llmRouting.flexStandardFallbackDesc":
    "Flex が混雑している場合は Flex で 2 回再試行します。それでも失敗したとき、オンにすると通常料金（標準枠）で 1 回送信してログに記録し、オフ（既定）の場合はエラーにします。",
  "api.schema.llmRouting.apply": "適用",
};
