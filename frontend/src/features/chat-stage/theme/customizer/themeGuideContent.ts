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
      "theme.json：全部设置。必填 schema（固定为 1）、id、name（zh_CN / en / ja）、tokens；建议填 author、version、description、preview；可选 previewText（预览里的示例台词）。",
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
    title: "设计标准：以星海琉璃为准",
    intro:
      "下面几节是现行的视觉和交互标准，以星海琉璃（gemini-hydrogen-starglass）为样板。新主题可以换颜色、换装饰，但结构和交互要守这些规则。",
    items: [],
  },
  {
    title: "视觉：颜色",
    items: [
      "一个主题只定一个主色 themeColor（星海琉璃是 #7B8CFF）和一个面板底色 surfaceColor（#10143A）。其余颜色都从这两个推出来，不另起一套。",
      "对白框、输入栏、工具栏标签用同一组渐变玻璃色：蓝到紫，透明度 0.6 到 0.75。文字用接近白的浅色（#F4F7FF），加一层很轻的深色文字阴影。",
      "强调色只用在三处：发送按钮、按下的工具按钮、选中的选项。金色（#E8C97A）只做点缀，不做大面积底色。",
      "开关、滑块、勾选、面板里的强调文字一律跟主题色，不允许出现程序默认的粉色或暖棕色。",
      "状态提示各有固定色：普通跟主色，语音淡紫，媒体紫，工具蓝，系统金，出错粉红。出错用柔和的色调，不用刺眼的大红。",
    ],
  },
  {
    title: "视觉：玻璃与一体化底座",
    items: [
      "对白框压在输入栏上，两者同宽，合成一个底座。上下两块必须用同一条横向渐变，接缝两侧颜色完全一致。",
      "接缝处不留任何线：没有边框、没有高光、没有分隔线、没有缝隙。输入栏和对白框用同样的背景模糊（16px）。",
      "圆角只留在不接触别的东西的角上：对白框左上、名牌、工具栏标签顶部、输入栏底部。互相贴着的角一律是直角。",
      "面板（历史、设置、导出、手机整页）用深色不透明玻璃，边框是主色的浅色，带很淡的主色外发光。面板后面不加灰蒙层，也不加模糊。",
      "底座要矮：标准对白框高约 118px，留出大面积给立绘。",
    ],
  },
  {
    title: "视觉：装饰与动效",
    items: [
      "装饰图（星花、藤蔓、花瓣、流星）画在对白框文字下面，不挡字。在底座里，装饰图是铺在对白框和输入栏上的同一张画布，会动的东西要能越过接缝，不能在接缝处被切断。",
      "装饰素材用 900×130 的 SVG，preserveAspectRatio 用 slice；动画写在 SVG 里。",
      "流光、拟人状态文案、状态小动效都是主题开关（status.flow、status.wording），默认关。",
      "所有动画在系统开启“减少动画”时停掉。动画要轻：周期 1 到 3 秒的缓动，不闪烁，不抢对白的注意力。",
    ],
  },
  {
    title: "交互：桌面工具栏",
    items: [
      "工具栏是贴在对白框上沿右侧的一个标签，和名牌等高，鼠标移到底座上才出现（reveal: hover）。",
      "顺序固定：锁定、历史、自动、服装排最前，这四个优先级最高；后面是重试、语音、共享屏幕、视频通话、聊天设置、界面设置、关闭。",
      "放不下整排时先去掉文字只留图标；还放不下，就只留前四个图标，其余收进“更多”菜单。",
      "出选项时全部收成一个“更多”按钮，贴在输入栏上沿靠右。",
      "按下会保持的按钮（锁定、自动、共享屏幕、视频通话、打开中的面板）按下后要明显发亮：主色渐变填充、亮边、底部一条亮线。预览里和真实窗口里必须是同一个样子。",
      "锁定按钮不加额外的描边。",
    ],
  },
  {
    title: "交互：输入栏与对白框",
    items: [
      "输入框起始是一行，和按钮等高；打的字多了自动升高，最多三行，再多就在框内滚动。删掉文字要能缩回去。",
      "对白框随回复内容向上升高，最多六行，再多就在框内滚动。升高时输入栏位置不动。",
      "回车发送，Shift+回车换行，上方向键取回上一条。",
      "附件显示成输入框上方的一排小条，可以逐个移除。",
    ],
  },
  {
    title: "交互：手机",
    items: [
      "手机下方是两行：第一行只有输入框和发送；第二行常驻六个等宽图标，依次是语音、图片、拍照、历史、自动、更多。",
      "每个图标的可点区域不小于 44px 高，图标 24px，不带文字。开着的功能（语音、自动）用主色高亮。",
      "“更多”打开的是一整页，里面是服装、文件、重试、聊天设置、界面设置、共享屏幕、视频通话、关闭。",
      "手机上所有从舞台打开的面板都是整页：顶部一条标题栏带返回，内容占满屏幕，配色跟主题面板色。",
      "手机上对白框上方不再有工具栏标签。键盘弹出时两行一起贴着键盘上移。",
    ],
  },
  {
    title: "交互：右上角状态",
    items: [
      "右上角标签和状态提示条同一种玻璃样式：深色玻璃、主色细边、右侧一条主色竖线。",
      "状态文案有两套。plain 是普通说明文字，所有主题默认用这一套。character 是角色口吻，只有主题把 status.wording 设成 character 才用。",
      "character 口吻的写法：空闲“随时都在哦”，聆听“我在听呢”，思考“让我想想…”，说话中“听我说呀…”，朗读时不显示文字、只显示跳动的声波，暂停“等我一下下”，回放“翻翻我们的聊天”，出错“走神啦”。每条不超过七个汉字。",
      "character 口吻下每个状态配一个小动效：空闲是呼吸的小点，聆听是向外扩散的圆环，思考是三个轮流跳的点，说话中是字上流过的光，暂停变淡，回放前面有回转箭头，出错用柔和色调。",
    ],
  },
  {
    title: "预览要和实际一致",
    items: [
      "预览用的是真实聊天窗口的同一套组件。不要为预览单独写一套外观；预览专用的样式只能用来隔离设置页的样式，不能改变舞台本来的样子。",
      "主题可以用顶层的 previewText（{语言: 文本}）写自己的预览示例台词，不写就用内置的那句。",
      "预览里看不出来的东西（真实立绘、你的界面设置叠加、手机键盘）要在打包好的程序里再看一遍。",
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
    title: "Design standard: Starglass is the reference",
    intro:
      "The next sections are the current visual and interaction standard, modelled on Starglass (gemini-hydrogen-starglass). A new theme may change colours and decoration, but keeps this structure and behaviour.",
    items: [],
  },
  {
    title: "Visual: colour",
    items: [
      "One accent (themeColor, #7B8CFF in Starglass) and one surface colour (surfaceColor, #10143A). Every other colour derives from these two.",
      "Dialog, input bar and toolbar tab share one glass gradient, blue to violet, at 0.6–0.75 opacity. Text is near-white (#F4F7FF) with a light dark shadow.",
      "The accent is for three things only: the send button, pressed toolbar buttons and the selected choice. Gold (#E8C97A) is a highlight, never a fill.",
      "Switches, sliders, checkboxes and emphasised panel text follow the theme colour. The app's default pink or warm brown must not show.",
      "Each kind of status has its colour: plain follows the accent, voice pale violet, media violet, tool blue, system gold, error pink. Errors are tinted gently, not alarm red.",
    ],
  },
  {
    title: "Visual: glass and the one-piece dock",
    items: [
      "The dialog rests on the input bar at the same width; together they are one dock. Both use the same horizontal gradient so the colours match on each side of the seam.",
      "Nothing marks the seam: no border, highlight, divider or gap. Both parts use the same backdrop blur (16px).",
      "Only corners that touch nothing are rounded: the dialog's top left, the name tag, the top of the toolbar tab, the bottom of the input bar. Corners that meet are square.",
      "Panels (history, settings, export, phone pages) are dark opaque glass with a light accent border and a faint accent glow. Nothing dims or blurs the stage behind them.",
      "Keep the dock low: a standard dialog is about 118px tall, leaving the sprite most of the stage.",
    ],
  },
  {
    title: "Visual: decoration and motion",
    items: [
      "Decoration (star flowers, vines, petals, meteors) is drawn under the dialog text. In the dock it is one canvas over dialog and input bar, so anything that moves crosses the seam instead of being cut at it.",
      "Decoration assets are 900×130 SVGs with preserveAspectRatio slice; the animation lives in the SVG.",
      "Flow light, character wording and the per-state signs are theme switches (status.flow, status.wording), off by default.",
      "All motion stops under reduced motion. Keep it light: eased cycles of 1–3 seconds, no flashing, nothing that competes with the dialogue.",
    ],
  },
  {
    title: "Interaction: desktop toolbar",
    items: [
      "The toolbar is a tab on the right of the dialog's top edge, as tall as the name tag, shown when the pointer is over the dock (reveal: hover).",
      "Fixed order: lock, history, auto and outfit first, the four with the highest priority; then retry, voice, screen share, video call, chat settings, appearance settings, close.",
      "When the row does not fit, labels go first; if it still does not fit, only the first four stay as icons and the rest fold into the “more” menu.",
      "While choices are shown everything folds into one “more” button resting on the right of the input bar's top edge.",
      "Buttons that stay pressed (lock, auto, screen share, video call, an open panel) must clearly light up: accent gradient fill, bright rim, a bright bar along the bottom. The preview and the live window must look the same.",
      "The lock button has no extra outline.",
    ],
  },
  {
    title: "Interaction: input bar and dialog",
    items: [
      "The field starts as one line, as tall as the buttons, and grows with the text up to three lines, then scrolls. It shrinks again when text is deleted.",
      "The dialog grows upwards with the reply up to six lines, then scrolls. The input bar does not move.",
      "Enter sends, Shift+Enter breaks the line, Arrow Up recalls the previous message.",
      "Attachments are a row of chips above the field, each removable.",
    ],
  },
  {
    title: "Interaction: phone",
    items: [
      "Two rows at the bottom: the field and send on the first; six evenly spaced icons always on the second: voice, picture, camera, history, auto, more.",
      "Each icon is a touch target at least 44px tall with a 24px icon and no label. Active ones (voice, auto) are highlighted in the accent.",
      "“More” opens a full page: outfit, file, retry, chat settings, appearance settings, screen share, video call, close.",
      "On a phone every panel opened from the stage is a full page: a title bar with a way back, the whole screen for the content, in the theme's panel colours.",
      "There is no toolbar tab above the dialog on a phone. When the keyboard opens both rows move up with it.",
    ],
  },
  {
    title: "Interaction: status at the top right",
    items: [
      "The top-right pill and the status rail share one glass style: dark glass, a thin accent border and an accent bar on the right.",
      "There are two wordings. plain is ordinary descriptive text and is the default for every theme. character speaks as the character and is used only when a theme sets status.wording to character.",
      "The character wording is short and warm: idle “I'm right here”, listening “I'm listening”, generating “Let me think…”, streaming “Listen…”, speaking shows a moving sound wave instead of words, paused “Just a moment”, replaying “Looking back”, error “Lost my train of thought”.",
      "With the character wording each state has a small sign: a breathing dot, rings spreading out, three hopping dots, light running through the words, a faded pause, a replay arrow, a gentle error tint.",
    ],
  },
  {
    title: "The preview must match the real thing",
    items: [
      "The preview renders the same components as the live chat window. Do not give the preview a look of its own; preview-only styles may isolate it from the settings page, never change how the stage looks.",
      "A theme may set a top-level previewText ({language: text}) as its own sample line; without it the built-in line is shown.",
      "What the preview cannot show (real sprites, your own appearance settings on top, the phone keyboard) has to be checked in the packaged app.",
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
    title: "デザイン基準：星硝子を手本に",
    intro:
      "以下は現行の見た目と操作の基準で、星硝子（gemini-hydrogen-starglass）を手本にしています。新しいテーマは色や装飾を変えても、この構造と操作は守ってください。",
    items: [],
  },
  {
    title: "見た目：色",
    items: [
      "主色 themeColor（星硝子は #7B8CFF）と面の色 surfaceColor（#10143A）を一つずつ決め、他の色はこの二つから作ります。",
      "対話欄・入力欄・ツールバーのタブは同じガラスのグラデーション（青から紫、不透明度 0.6〜0.75）。文字はほぼ白（#F4F7FF）に薄い影。",
      "強調色は送信ボタン、押されたツールボタン、選択中の選択肢の三か所だけ。金色（#E8C97A）は差し色で、面には使いません。",
      "スイッチ、スライダー、チェック、パネルの強調文字はテーマ色に従います。既定のピンクや暖色の茶は出してはいけません。",
      "状態ごとに色を固定：通常は主色、音声は淡い紫、メディアは紫、ツールは青、システムは金、エラーはピンク。エラーは柔らかい色合いにします。",
    ],
  },
  {
    title: "見た目：ガラスと一体のドック",
    items: [
      "対話欄は入力欄の上に同じ幅で載り、一つのドックになります。上下とも同じ横方向のグラデーションを使い、継ぎ目の両側の色を一致させます。",
      "継ぎ目には何も置きません：枠線、ハイライト、区切り線、隙間なし。背景ぼかしも同じ値（16px）。",
      "角丸は何にも接しない角だけ：対話欄の左上、名札、ツールバータブの上、入力欄の下。接する角は直角。",
      "パネル（履歴、設定、書き出し、スマホの全画面）は暗い不透明ガラス、主色の淡い枠、ごく薄い発光。後ろのステージを暗くもぼかしもしません。",
      "ドックは低く：標準の対話欄は約 118px、立ち絵に広い面積を残します。",
    ],
  },
  {
    title: "見た目：装飾と動き",
    items: [
      "装飾（星花、蔓、花びら、流星）は対話文字の下に描きます。ドックでは対話欄と入力欄にまたがる一枚のキャンバスで、動くものは継ぎ目を越えて流れます。",
      "装飾素材は 900×130 の SVG、preserveAspectRatio は slice。アニメーションは SVG 内に書きます。",
      "流光、キャラクター口調、状態ごとの小さな演出はテーマのスイッチ（status.flow、status.wording）で、既定はオフ。",
      "「視差効果を減らす」設定では全ての動きを止めます。動きは軽く：1〜3 秒のゆるやかな周期、点滅なし。",
    ],
  },
  {
    title: "操作：デスクトップのツールバー",
    items: [
      "ツールバーは対話欄の上辺右側のタブで、名札と同じ高さ。ポインターがドックに乗ると現れます（reveal: hover）。",
      "順番は固定：ロック、履歴、オート、衣装が先頭で最優先。続いて再試行、音声、画面共有、ビデオ通話、チャット設定、外観設定、閉じる。",
      "一列に収まらないときはまず文字を消してアイコンだけに。それでも収まらなければ先頭の四つだけ残し、残りは「その他」メニューへ。",
      "選択肢の表示中は全て一つの「その他」ボタンにまとめ、入力欄の上辺右側に付けます。",
      "押したままになるボタン（ロック、オート、画面共有、ビデオ通話、開いているパネル）ははっきり光らせます：主色のグラデーション、明るい縁、下辺の光る線。プレビューと実際の画面で同じ見た目に。",
      "ロックボタンに余分な枠線は付けません。",
    ],
  },
  {
    title: "操作：入力欄と対話欄",
    items: [
      "入力欄は最初は一行でボタンと同じ高さ。文字が増えると最大三行まで伸び、それ以上は欄内でスクロール。消せば縮みます。",
      "対話欄は返答に合わせて上へ伸び、最大六行。それ以上は欄内でスクロール。入力欄は動きません。",
      "Enter で送信、Shift+Enter で改行、上矢印で前のメッセージを呼び戻します。",
      "添付は入力欄の上に並ぶ小さな札で、一つずつ外せます。",
    ],
  },
  {
    title: "操作：スマホ",
    items: [
      "下部は二行：一行目は入力欄と送信だけ。二行目は等幅の六つのアイコンを常時表示：音声、画像、撮影、履歴、オート、その他。",
      "各アイコンのタッチ範囲は高さ 44px 以上、アイコンは 24px、文字なし。オンの機能（音声、オート）は主色で強調。",
      "「その他」は全画面で開き、衣装、ファイル、再試行、チャット設定、外観設定、画面共有、ビデオ通話、閉じるが並びます。",
      "スマホではステージから開くパネルは全て全画面：戻るボタン付きのタイトルバー、内容は画面いっぱい、色はテーマのパネル色。",
      "スマホでは対話欄の上にツールバーのタブはありません。キーボードが出ると二行ともキーボードに付いて上がります。",
    ],
  },
  {
    title: "操作：右上の状態表示",
    items: [
      "右上のピルと状態レールは同じガラス：暗いガラス、主色の細い枠、右側に主色の縦線。",
      "文言は二種類。plain は普通の説明文で、全テーマの既定。character はキャラクターの口調で、テーマが status.wording を character にしたときだけ使います。",
      "character の文言：待機「いつでもいるよ」、聞き取り「聞いてるよ」、考え中「考えさせて…」、返答中「聞いてね…」、読み上げ中は文字の代わりに動く音波、一時停止「ちょっと待ってね」、再生「思い出をめくるね」、エラー「ぼんやりしちゃった」。",
      "character では状態ごとに小さな演出：呼吸する点、広がる輪、順に跳ねる三つの点、文字を流れる光、薄くなる一時停止、巻き戻しの矢印、柔らかいエラー色。",
    ],
  },
  {
    title: "プレビューは実物と一致させる",
    items: [
      "プレビューは実際のチャット画面と同じコンポーネントを描きます。プレビュー専用の見た目を作らないこと。プレビュー用のスタイルは設定ページからの隔離だけに使い、ステージの見た目を変えてはいけません。",
      "テーマは最上位の previewText（{言語: 文}）で独自のサンプル台詞を指定できます。無ければ内蔵の台詞を表示します。",
      "プレビューで分からないもの（実際の立ち絵、自分の外観設定の重ね合わせ、スマホのキーボード）はパッケージ版で確認します。",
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
