/**
 * The theme development guide shown from the customizer page. It is long-form prose for people who
 * build themes, so it lives here per language instead of in the message catalogue.
 */
export interface ThemeGuideSection {
  title: string;
  intro?: string;
  items: string[];
}

const zhCN: ThemeGuideSection[] = [
  {
    title: "这份说明给谁看",
    intro: "给以后要新做或修改聊天界面主题的人。先读完再动手：主题只是“一组数值”，程序不会为某个主题单独写代码。",
    items: [],
  },
  {
    title: "一个主题由什么组成",
    intro: "每个主题是 data/chat_ui_themes/<主题 id>/ 下的一个文件夹：",
    items: [
      "theme.json：全部设置。必填 schema（固定为 1）、id、name（zh_CN / en / ja）、tokens；建议填 author、version、description、preview。",
      "素材：边框图、装饰图、字体、音效、预览图，和 theme.json 放在同一个文件夹，用相对文件名引用。",
      "id 只能用小写字母、数字、下划线和连字符，最长 64 个字符，并且要和文件夹名一致。",
    ],
  },
  {
    title: "tokens 里有哪些块",
    intro: "每一块管界面的一部分，不写的字段保持程序默认：",
    items: [
      "global：主题色 themeColor、面板底色 surfaceColor、字体 fontFamily、上下暗角 scrimOpacity。",
      "dialog / name / options / input：对白框、名牌、选项、输入栏的底色、边框、圆角、阴影、文字、尺寸和位置。",
      "toolbar / send / typewriter：工具栏位置与出现方式、发送按钮、打字机速度与音效。",
      "topTools：右上角连接标签。status：右侧状态提示条，含各类提示的颜色、是否流光（flow）、状态文案口吻（wording）。",
      "panel：从舞台打开的面板（历史、设置等）的底色、边框、文字。",
      "tiers：按窗口大小单独覆盖，见下一节。",
    ],
  },
  {
    title: "尺寸档位",
    intro: "舞台按可用空间分五档，主题可以在 tokens.tiers 里给某一档单独写值，只写和基础值不同的字段：",
    items: [
      "宽敞 roomy：至少 1280×760。标准 standard：至少 960×560。紧凑 compact：至少 720×430。极小 tiny：更小。手机 phone：窄屏竖屏。",
      "在编辑区点某个档位，右侧预览会直接切到这一档；点“全部”改的是基础值。",
      "每一档都要看一遍，手机档必须单独检查。",
    ],
  },
  {
    title: "必须遵守的规范",
    items: [
      "配色全部来自主题：不要在样式里写死颜色。界面元素取 --stage-accent、--stage-glass、--chat-dialog-color 这类变量；开关、滑块、按钮、面板文字都跟主题色走。",
      "特效归主题所有：流光、拟人状态文案、装饰动画这类“有个性”的效果，一律做成主题开关，默认关闭。哪个主题想要，就在自己的 theme.json 里打开；不能因为一个主题需要就对所有主题生效。",
      "面板不遮挡舞台：从舞台打开的面板后面不加灰蒙层，也不加模糊。",
      "每个变量都要有默认值：主题没写某个字段时，界面仍然正常。",
      "尊重“减少动画”：所有动画在系统开启减少动画时要关闭。",
      "文字要读得清：对白文字和底色要有足够对比；半透明底配合模糊使用。",
      "只用安全的 CSS 值：不能出现 url() 外链、expression、javascript: 等，保存时后端会校验并拒绝。",
    ],
  },
  {
    title: "想加一个新的主题字段时",
    intro: "主题里没有的字段会被后端拒绝，所以新增字段要把这几处一起改：",
    items: [
      "后端校验：sdk/chat_ui_theme/ 下的 schema.py（允许的字段）和对应的校验函数。",
      "前端类型：frontend/src/shared/theme/chat-theme/types.ts。",
      "前端解析：同目录的 resolve*.ts，把字段变成一个 --chat-* 变量。",
      "样式：用 var(--chat-xxx, 默认值) 读取；需要整段开关时用 @container style(--chat-xxx: 值)。",
      "编辑器：在 features/chat-stage/theme/customizer/ 里给它加一个输入项，并补三种语言的文案。",
      "测试：后端 test/unit/sdk/，前端 src/test/shared/theme/。",
    ],
  },
  {
    title: "交付前自查",
    items: [
      "五个档位和手机整页面板都看过，没有残留的默认粉色或暖棕色。",
      "对白、选项、输入栏、工具栏、右上角标签、状态提示条、历史和设置面板风格一致。",
      "换一张亮背景、一张暗背景，文字都读得清。",
      "关掉主题里的特效开关后，界面仍然完整可用。",
      "用“JSON”按钮导出，确认能重新导入；预览图已更新。",
    ],
  },
];

const en: ThemeGuideSection[] = [
  {
    title: "Who this is for",
    intro:
      "Anyone making or changing a chat UI theme. A theme is a set of values; the app never carries code for one particular theme.",
    items: [],
  },
  {
    title: "What a theme is made of",
    intro: "Each theme is a folder at data/chat_ui_themes/<theme id>/:",
    items: [
      "theme.json: every setting. Required: schema (always 1), id, name (zh_CN / en / ja), tokens. Recommended: author, version, description, preview.",
      "Assets: frame art, decorations, fonts, sounds and the preview image sit in the same folder and are referenced by relative file name.",
      "The id uses lowercase letters, digits, underscores and hyphens, up to 64 characters, and matches the folder name.",
    ],
  },
  {
    title: "The token blocks",
    intro: "Each block covers one part of the UI; fields you leave out keep the app defaults:",
    items: [
      "global: themeColor, surfaceColor (base of panels), fontFamily, scrimOpacity.",
      "dialog / name / options / input: background, border, radius, shadow, text, size and position of the dialog box, name tag, choices and input bar.",
      "toolbar / send / typewriter: toolbar placement and reveal, send button, typing speed and sound.",
      "topTools: the top-right connection pill. status: the status pills, with a colour per kind, flowing light (flow) and the wording of the state line (wording).",
      "panel: panels opened from the stage (history, settings): background, border, text.",
      "tiers: per-size overrides, see the next section.",
    ],
  },
  {
    title: "Size tiers",
    intro:
      "The stage has five tiers; a theme may override values for one tier under tokens.tiers, writing only what differs:",
    items: [
      "roomy: at least 1280×760. standard: at least 960×560. compact: at least 720×430. tiny: smaller. phone: narrow portrait screens.",
      'Picking a tier in the editor moves the live preview to that tier; "All" edits the base values.',
      "Check every tier, and check phone on its own.",
    ],
  },
  {
    title: "Rules",
    items: [
      "Colours come from the theme: no hard-coded colours in styles. Use variables such as --stage-accent, --stage-glass and --chat-dialog-color; switches, sliders, buttons and panel text follow the theme colour.",
      "Effects belong to a theme: flowing light, character-voiced status wording and decorative motion are theme options that default to off. A theme turns them on in its own theme.json; one theme wanting an effect never changes the others.",
      "Panels do not cover the stage: no dimming and no blur behind a panel opened from the stage.",
      "Every variable has a default, so the UI is whole when a theme leaves a field out.",
      "Respect reduced motion: every animation stops when the system asks for less motion.",
      "Text stays readable: enough contrast between dialog text and its background; pair translucent backgrounds with blur.",
      "Safe CSS values only: no external url(), expression or javascript:. The backend validates on save and rejects them.",
    ],
  },
  {
    title: "Adding a new theme field",
    intro: "Unknown fields are rejected by the backend, so a new field touches all of these:",
    items: [
      "Backend validation: schema.py and the matching validator under sdk/chat_ui_theme/.",
      "Frontend types: frontend/src/shared/theme/chat-theme/types.ts.",
      "Frontend resolving: the resolve*.ts files beside it turn the field into a --chat-* variable.",
      "Styles: read it with var(--chat-xxx, default); use @container style(--chat-xxx: value) to switch a whole block.",
      "Editor: add an input under features/chat-stage/theme/customizer/ with text in all three languages.",
      "Tests: test/unit/sdk/ for the backend, src/test/shared/theme/ for the frontend.",
    ],
  },
  {
    title: "Before you hand it over",
    items: [
      "All five tiers and the full-page phone panels were checked; no default pink or warm brown is left.",
      "Dialog, choices, input bar, toolbar, top-right pill, status pills, history and settings panels look like one set.",
      "Text is readable on a bright background and on a dark one.",
      "With the theme's effect options off, the UI is still complete.",
      "The theme exports with the JSON button and imports again; the preview image is up to date.",
    ],
  },
];

const ja: ThemeGuideSection[] = [
  {
    title: "この説明の対象",
    intro:
      "チャット画面のテーマを新しく作る人、直す人向けです。テーマは「値の集まり」で、特定のテーマ専用のコードはアプリに入れません。",
    items: [],
  },
  {
    title: "テーマの構成",
    intro: "テーマは data/chat_ui_themes/<テーマ id>/ のフォルダーです：",
    items: [
      "theme.json：すべての設定。必須は schema（常に 1）、id、name（zh_CN / en / ja）、tokens。author、version、description、preview も書いてください。",
      "素材：枠画像、装飾、フォント、効果音、プレビュー画像は同じフォルダーに置き、相対ファイル名で参照します。",
      "id は小文字・数字・アンダースコア・ハイフンのみ、最大 64 文字で、フォルダー名と同じにします。",
    ],
  },
  {
    title: "tokens のブロック",
    intro: "ブロックごとに画面の一部を担当します。書かない項目はアプリの既定値のままです：",
    items: [
      "global：テーマ色 themeColor、パネルの下地色 surfaceColor、フォント fontFamily、上下の暗がり scrimOpacity。",
      "dialog / name / options / input：セリフ枠、名札、選択肢、入力欄の背景・枠・角丸・影・文字・サイズ・位置。",
      "toolbar / send / typewriter：ツールバーの位置と出し方、送信ボタン、タイプ速度と音。",
      "topTools：右上の接続ラベル。status：状態ピル。種類ごとの色、流れる光（flow）、状態文の口調（wording）。",
      "panel：ステージから開くパネル（履歴、設定など）の背景・枠・文字。",
      "tiers：サイズ別の上書き。次の節を参照。",
    ],
  },
  {
    title: "サイズ段階",
    intro: "ステージには五つの段階があり、tokens.tiers で段階ごとに差分だけ上書きできます：",
    items: [
      "roomy：1280×760 以上。standard：960×560 以上。compact：720×430 以上。tiny：それ未満。phone：縦長の狭い画面。",
      "編集側で段階を選ぶと、右のプレビューもその段階に切り替わります。「すべて」は基本値の編集です。",
      "全段階を確認し、phone は必ず個別に確認してください。",
    ],
  },
  {
    title: "守るべき規約",
    items: [
      "色はすべてテーマから：スタイルに色を直書きしません。--stage-accent、--stage-glass、--chat-dialog-color などの変数を使い、スイッチ・スライダー・ボタン・パネル文字もテーマ色に従わせます。",
      "演出はテーマのもの：流れる光、キャラクター口調の状態文、装飾アニメはテーマのオプションで、既定はオフ。必要なテーマが自分の theme.json でオンにします。一つのテーマの都合で全テーマに効かせません。",
      "パネルでステージを覆わない：ステージから開くパネルの背後に暗幕やぼかしを置きません。",
      "すべての変数に既定値を：テーマが項目を省いても画面が崩れないようにします。",
      "「視差効果を減らす」を尊重：システム設定でアニメーションを止めます。",
      "文字の読みやすさ：セリフ文字と背景に十分なコントラストを。半透明の背景はぼかしと併用します。",
      "安全な CSS 値のみ：外部 url()、expression、javascript: は不可。保存時にバックエンドが検証して拒否します。",
    ],
  },
  {
    title: "新しいテーマ項目を追加するとき",
    intro: "未知の項目はバックエンドが拒否するため、次をまとめて変更します：",
    items: [
      "バックエンド検証：sdk/chat_ui_theme/ の schema.py と対応する検証関数。",
      "フロントの型：frontend/src/shared/theme/chat-theme/types.ts。",
      "フロントの解決：同じ場所の resolve*.ts で --chat-* 変数にします。",
      "スタイル：var(--chat-xxx, 既定値) で読みます。ブロック単位の切り替えは @container style(--chat-xxx: 値)。",
      "エディター：features/chat-stage/theme/customizer/ に入力項目を足し、三言語の文言を追加します。",
      "テスト：バックエンドは test/unit/sdk/、フロントは src/test/shared/theme/。",
    ],
  },
  {
    title: "引き渡し前の確認",
    items: [
      "五つの段階とスマホの全画面パネルを確認し、既定のピンクや暖色の茶が残っていない。",
      "セリフ、選択肢、入力欄、ツールバー、右上ラベル、状態ピル、履歴・設定パネルが一つのセットに見える。",
      "明るい背景でも暗い背景でも文字が読める。",
      "テーマの演出オプションをオフにしても画面が完全に使える。",
      "JSON ボタンで書き出し、再び読み込める。プレビュー画像も更新済み。",
    ],
  },
];

export function themeGuideSections(language: string): ThemeGuideSection[] {
  if (language.startsWith("zh")) return zhCN;
  if (language.startsWith("ja")) return ja;
  return en;
}
