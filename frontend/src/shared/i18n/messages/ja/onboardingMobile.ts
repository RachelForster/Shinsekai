/** The guide's wording on the phone, where the pages have other names than in the sidebar. */
export const onboardingMobileJaMessages = {
  // English in every language, so it can be found by someone who cannot read the current one.
  "onboarding.mobile.language": "Language",
  "onboarding.mobile.skip": "スキップ",
  "onboarding.mobile.finish": "チャットへ",
  "onboarding.mobile.backToSummary": "一覧に戻る",
  "onboarding.mobile.api.title": "AI サービスに接続",
  "onboarding.mobile.api.description":
    "キャラクターは AI モデルを使って話します。まず 1 つ接続しましょう。入力内容は自動で保存されます。",
  "onboarding.mobile.api.sectionBody":
    "API キーを入力すると使えるモデルが一覧に出ます。続けて「接続テスト」で確認してください。",
  "onboarding.mobile.plugins.description": "プラグインがなくてもチャットできます。そのまま次へ進めます。",
  "onboarding.mobile.plugins.more": "ほかのプラグインは「設定 → プラグイン」の「発見」にあります。",
  "onboarding.mobile.characters.title": "キャラクターを追加",
  "onboarding.mobile.characters.description": "配布されているキャラクターを読み込むか、自分で作成します。",
  "onboarding.mobile.characters.missingWarning":
    "キャラクターがまだいないため、チャットする相手がいません。スキップしますか？",
  "onboarding.mobile.characters.createBody":
    "一から作る場合は「キャラ」で作成します。組み込みの「自設」はあなた自身で、チャットの相手ではありません。",
  "onboarding.mobile.characters.create": "キャラクターを作成",
  "onboarding.mobile.backgrounds.title": "背景を追加",
  "onboarding.mobile.backgrounds.description": "追加しなくてもかまいません。あとから「素材」でも読み込めます。",
  "onboarding.mobile.complete.readyTitle": "準備ができました",
  "onboarding.mobile.complete.readyBody":
    "「チャット」で「新規チャット」をタップし、キャラクターを選ぶと始められます。",
  "onboarding.mobile.complete.pendingTitle": "チャットまであと {count} 項目",
  "onboarding.mobile.complete.pendingBody":
    "未完了の項目をタップして設定してください。このガイドは「設定」からもう一度開けます。",
  "onboarding.mobile.complete.pluginsNone": "おすすめプラグインは未インストールです",
  "onboarding.mobile.complete.backgroundsNone": "背景は読み込まれていません",
} as const satisfies Record<string, string>;
