// The theme development guide (customizer page): long-form prose, one entry per paragraph.
export const chatThemeGuideJaMessages = {
  "chat.theme.guide.s01.title": "この説明の対象",
  "chat.theme.guide.s01.intro":
    "チャット画面のテーマを新しく作る人、直す人向けです。テーマは「値の集まり」で、特定のテーマ専用のコードはアプリに入れません。",
  "chat.theme.guide.s02.title": "テーマの構成",
  "chat.theme.guide.s02.intro": "テーマは data/chat_ui_themes/<テーマ id>/ のフォルダーです：",
  "chat.theme.guide.s02.item1":
    "theme.json：すべての設定。必須は schema（常に 1）、id、name（zh_CN / en / ja）、tokens。author、version、description、preview も書いてください。",
  "chat.theme.guide.s02.item2":
    "素材：枠画像、装飾、フォント、効果音、プレビュー画像は同じフォルダーに置き、相対ファイル名で参照します。",
  "chat.theme.guide.s02.item3":
    "id は小文字・数字・アンダースコア・ハイフンのみ、最大 64 文字で、フォルダー名と同じにします。",
  "chat.theme.guide.s03.title": "tokens のブロック",
  "chat.theme.guide.s03.intro": "ブロックごとに画面の一部を担当します。書かない項目はアプリの既定値のままです：",
  "chat.theme.guide.s03.item1":
    "global：テーマ色 themeColor、パネルの下地色 surfaceColor、フォント fontFamily、上下の暗がり scrimOpacity。",
  "chat.theme.guide.s03.item2":
    "dialog / name / options / input：セリフ枠、名札、選択肢、入力欄の背景・枠・角丸・影・文字・サイズ・位置。",
  "chat.theme.guide.s03.item3": "toolbar / send / typewriter：ツールバーの位置と出し方、送信ボタン、タイプ速度と音。",
  "chat.theme.guide.s03.item4":
    "topTools：右上の接続ラベル。status：状態ピル。種類ごとの色、流れる光（flow）、状態文の口調（wording）。",
  "chat.theme.guide.s03.item5":
    "panel：ステージから開くすべてのウィンドウ（メニュー、履歴、設定、トークン、タスク、ステータス）の背景・枠・角丸・タイトルバー・ボタン。",
  "chat.theme.guide.s03.item6": "tiers：サイズ別の上書き。次の節を参照。",
  "chat.theme.guide.s04.title": "サイズ段階",
  "chat.theme.guide.s04.intro": "ステージには五つの段階があり、tokens.tiers で段階ごとに差分だけ上書きできます：",
  "chat.theme.guide.s04.item1":
    "roomy：1280×760 以上。standard：960×560 以上。compact：720×430 以上。tiny：それ未満。phone：縦長の狭い画面。",
  "chat.theme.guide.s04.item2":
    "編集側で段階を選ぶと、右のプレビューもその段階に切り替わります。「すべて」は基本値の編集です。",
  "chat.theme.guide.s04.item3": "全段階を確認し、phone は必ず個別に確認してください。",
  "chat.theme.guide.s05.title": "デザイン基準：星硝子を手本に",
  "chat.theme.guide.s05.intro":
    "以下は現行の見た目と操作の基準で、星硝子（gemini-hydrogen-starglass）を手本にしています。新しいテーマは色や装飾を変えても、この構造と操作は守ってください。",
  "chat.theme.guide.s06.title": "見た目：色",
  "chat.theme.guide.s06.item1":
    "主色 themeColor（星硝子は #7B8CFF）と面の色 surfaceColor（#10143A）を一つずつ決め、他の色はこの二つから作ります。",
  "chat.theme.guide.s06.item2":
    "対話欄・入力欄・ツールバーのタブは同じガラスのグラデーション（青から紫、不透明度 0.6〜0.75）。文字はほぼ白（#F4F7FF）に薄い影。",
  "chat.theme.guide.s06.item3":
    "強調色は送信ボタン、押されたツールボタン、選択中の選択肢の三か所だけ。金色（#E8C97A）は差し色で、面には使いません。",
  "chat.theme.guide.s06.item4":
    "スイッチ、スライダー、チェック、パネルの強調文字はテーマ色に従います。既定のピンクや暖色の茶は出してはいけません。",
  "chat.theme.guide.s06.item5":
    "状態ごとに色を固定：通常は主色、音声は淡い紫、メディアは紫、ツールは青、システムは金、エラーはピンク。エラーは柔らかい色合いにします。",
  "chat.theme.guide.s07.title": "見た目：ガラスと一体のドック",
  "chat.theme.guide.s07.item1":
    "対話欄は入力欄の上に同じ幅で載り、一つのドックになります。上下とも同じ横方向のグラデーションを使い、継ぎ目の両側の色を一致させます。",
  "chat.theme.guide.s07.item2":
    "継ぎ目には何も置きません：枠線、ハイライト、区切り線、隙間なし。背景ぼかしも同じ値（16px）。",
  "chat.theme.guide.s07.item3":
    "角丸は何にも接しない角だけ：対話欄の左上、名札、ツールバータブの上、入力欄の下。接する角は直角。",
  "chat.theme.guide.s07.item4":
    "パネル（履歴、設定、書き出し、スマホの全画面）は暗い不透明ガラス、主色の淡い枠、ごく薄い発光。後ろのステージを暗くもぼかしもしません。",
  "chat.theme.guide.s07.item5": "ドックは低く：標準の対話欄は約 118px、立ち絵に広い面積を残します。",
  "chat.theme.guide.s08.title": "見た目：装飾と動き",
  "chat.theme.guide.s08.item1":
    "装飾（星花、蔓、花びら、流星）は対話文字の下に描きます。ドックでは対話欄と入力欄にまたがる一枚のキャンバスで、動くものは継ぎ目を越えて流れます。",
  "chat.theme.guide.s08.item2":
    "装飾素材は 900×130 の SVG、preserveAspectRatio は slice。アニメーションは SVG 内に書きます。",
  "chat.theme.guide.s08.item3":
    "流光、キャラクター口調、状態ごとの小さな演出はテーマのスイッチ（status.flow、status.wording）で、既定はオフ。",
  "chat.theme.guide.s08.item4":
    "「視差効果を減らす」設定では全ての動きを止めます。動きは軽く：1〜3 秒のゆるやかな周期、点滅なし。",
  "chat.theme.guide.s09.title": "操作：デスクトップのツールバー",
  "chat.theme.guide.s09.item1":
    "ツールバーは対話欄の上辺右側のタブで、名札と同じ高さ。ポインターがドックに乗ると現れます（reveal: hover）。",
  "chat.theme.guide.s09.item2":
    "並び順は固定で各操作に優先度があります：ロック、履歴、オート、衣装、再試行、チャット設定、外観設定が高優先度で、音声、画面共有、ビデオ通話、閉じる、プラグイン拡張が先に折りたたまれます。",
  "chat.theme.guide.s09.item3":
    "ツールバーは利用可能な幅と名札など隣接要素との重なりを自動検出し、収まるときはすべて表示します。余裕がないときは低優先度の操作から順に「その他」メニューへ収め、極端に狭いときだけアイコン表示に切り替わります。",
  "chat.theme.guide.s09.item4": "選択肢の表示中は全て一つの「その他」ボタンにまとめ、入力欄の上辺右側に付けます。",
  "chat.theme.guide.s09.item5":
    "押したままになるボタン（ロック、オート、画面共有、ビデオ通話、開いているパネル）ははっきり光らせます：主色のグラデーション、明るい縁、下辺の光る線。プレビューと実際の画面で同じ見た目に。",
  "chat.theme.guide.s09.item6": "ロックボタンに余分な枠線は付けません。",
  "chat.theme.guide.s10.title": "操作：入力欄と対話欄",
  "chat.theme.guide.s10.item1":
    "入力欄は最初は一行でボタンと同じ高さ。文字が増えると最大三行まで伸び、それ以上は欄内でスクロール。消せば縮みます。",
  "chat.theme.guide.s10.item2":
    "対話欄は返答に合わせて上へ伸び、最大六行。それ以上は欄内でスクロール。入力欄は動きません。",
  "chat.theme.guide.s10.item3": "Enter で送信、Shift+Enter で改行、上矢印で前のメッセージを呼び戻します。",
  "chat.theme.guide.s10.item4": "添付は入力欄の上に並ぶ小さな札で、一つずつ外せます。",
  "chat.theme.guide.s11.title": "操作：スマホ",
  "chat.theme.guide.s11.item1":
    "下部は二行：一行目は入力欄と送信だけ。二行目は等幅の六つのアイコンを常時表示：音声、画像、撮影、履歴、オート、その他。",
  "chat.theme.guide.s11.item2":
    "各アイコンのタッチ範囲は高さ 44px 以上、アイコンは 24px、文字なし。オンの機能（音声、オート）は主色で強調。",
  "chat.theme.guide.s11.item3":
    "「その他」は全画面で開き、衣装、ファイル、再試行、チャット設定、外観設定、画面共有、ビデオ通話、閉じるが並びます。",
  "chat.theme.guide.s11.item4":
    "スマホではステージから開くパネルは全て全画面：戻るボタン付きのタイトルバー、内容は画面いっぱい、色はテーマのパネル色。",
  "chat.theme.guide.s11.item5":
    "スマホでは対話欄の上にツールバーのタブはありません。キーボードが出ると二行ともキーボードに付いて上がります。",
  "chat.theme.guide.s12.title": "操作：右上の状態表示",
  "chat.theme.guide.s12.item1": "右上のピルと状態レールは同じガラス：暗いガラス、主色の細い枠、右側に主色の縦線。",
  "chat.theme.guide.s12.item2":
    "文言は二種類。plain は普通の説明文で、全テーマの既定。character はキャラクターの口調で、テーマが status.wording を character にしたときだけ使います。",
  "chat.theme.guide.s12.item3":
    "character の文言：待機「いつでもいるよ」、聞き取り「聞いてるよ」、考え中と返答の合間「ちょっと考えるね…」、読み上げ中は文字の代わりに動く音波、一時停止「ちょっと待ってね」、再生「思い出をめくるね」、エラー「ぼんやりしちゃった」。",
  "chat.theme.guide.s12.item4":
    "character では状態ごとに小さな演出：呼吸する点、広がる輪、順に跳ねる三つの点、薄くなる一時停止、巻き戻しの矢印、柔らかいエラー色。",
  "chat.theme.guide.s13.title": "プレビューは実物と一致させる",
  "chat.theme.guide.s13.item1":
    "プレビューは実際のチャット画面と同じコンポーネントを描きます。プレビュー専用の見た目を作らないこと。プレビュー用のスタイルは設定ページからの隔離だけに使い、ステージの見た目を変えてはいけません。",
  "chat.theme.guide.s13.item2":
    "テーマは最上位の previewText（{言語: 文}）で独自のサンプル台詞を指定できます。無ければ内蔵の台詞を表示します。",
  "chat.theme.guide.s13.item3":
    "プレビューで分からないもの（実際の立ち絵、自分の外観設定の重ね合わせ、スマホのキーボード）はパッケージ版で確認します。",
  "chat.theme.guide.s14.title": "守るべき規約",
  "chat.theme.guide.s14.item1":
    "色はすべてテーマから：スタイルに色を直書きしません。--stage-accent、--stage-glass、--chat-dialog-color などの変数を使い、スイッチ・スライダー・ボタン・パネル文字もテーマ色に従わせます。",
  "chat.theme.guide.s14.item2":
    "演出はテーマのもの：流れる光、キャラクター口調の状態文、装飾アニメはテーマのオプションで、既定はオフ。必要なテーマが自分の theme.json でオンにします。一つのテーマの都合で全テーマに効かせません。",
  "chat.theme.guide.s14.item3": "パネルでステージを覆わない：ステージから開くパネルの背後に暗幕やぼかしを置きません。",
  "chat.theme.guide.s14.item4": "すべての変数に既定値を：テーマが項目を省いても画面が崩れないようにします。",
  "chat.theme.guide.s14.item5": "「視差効果を減らす」を尊重：システム設定でアニメーションを止めます。",
  "chat.theme.guide.s14.item6":
    "文字の読みやすさ：セリフ文字と背景に十分なコントラストを。半透明の背景はぼかしと併用します。",
  "chat.theme.guide.s14.item7":
    "安全な CSS 値のみ：外部 url()、expression、javascript: は不可。保存時にバックエンドが検証して拒否します。",
  "chat.theme.guide.s15.title": "新しいテーマ項目を追加するとき",
  "chat.theme.guide.s15.intro": "未知の項目はバックエンドが拒否するため、次をまとめて変更します：",
  "chat.theme.guide.s15.item1": "バックエンド検証：sdk/chat_ui_theme/ の schema.py と対応する検証関数。",
  "chat.theme.guide.s15.item2": "フロントの型：frontend/src/shared/theme/chat-theme/types.ts。",
  "chat.theme.guide.s15.item3": "フロントの解決：同じ場所の resolve*.ts で --chat-* 変数にします。",
  "chat.theme.guide.s15.item4":
    "スタイル：var(--chat-xxx, 既定値) で読みます。ブロック単位の切り替えは @container style(--chat-xxx: 値)。",
  "chat.theme.guide.s15.item5":
    "エディター：features/chat-stage/theme/customizer/ に入力項目を足し、三言語の文言を追加します。",
  "chat.theme.guide.s15.item6": "テスト：バックエンドは test/unit/sdk/、フロントは src/test/shared/theme/。",
  "chat.theme.guide.s16.title": "引き渡し前の確認",
  "chat.theme.guide.s16.item1": "五つの段階とスマホの全画面パネルを確認し、既定のピンクや暖色の茶が残っていない。",
  "chat.theme.guide.s16.item2":
    "セリフ、選択肢、入力欄、ツールバー、右上ラベル、状態ピル、履歴・設定パネルが一つのセットに見える。",
  "chat.theme.guide.s16.item3": "明るい背景でも暗い背景でも文字が読める。",
  "chat.theme.guide.s16.item4": "テーマの演出オプションをオフにしても画面が完全に使える。",
  "chat.theme.guide.s16.item5": "JSON ボタンで書き出し、再び読み込める。プレビュー画像も更新済み。",
} satisfies Record<string, string>;
