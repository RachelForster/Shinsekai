// The theme development guide (customizer page): long-form prose, one entry per paragraph.
export const chatThemeGuideZhCNMessages = {
  "chat.theme.guide.s01.title": "这份说明给谁看",
  "chat.theme.guide.s01.intro":
    "给以后要新做或修改聊天界面主题的人。先读完再动手：主题只是“一组数值”，程序不会为某个主题单独写代码。",
  "chat.theme.guide.s02.title": "一个主题由什么组成",
  "chat.theme.guide.s02.intro": "每个主题是 data/chat_ui_themes/<主题 id>/ 下的一个文件夹：",
  "chat.theme.guide.s02.item1":
    "theme.json：全部设置。必填 schema（固定为 1）、id、name（zh_CN / en / ja）、tokens；建议填 author、version、description、preview；可选 previewText（预览里的示例台词）。",
  "chat.theme.guide.s02.item2":
    "素材：边框图、装饰图、字体、音效、预览图，和 theme.json 放在同一个文件夹，用相对文件名引用。",
  "chat.theme.guide.s02.item3": "id 只能用小写字母、数字、下划线和连字符，最长 64 个字符，并且要和文件夹名一致。",
  "chat.theme.guide.s03.title": "tokens 里有哪些块",
  "chat.theme.guide.s03.intro": "每一块管界面的一部分，不写的字段保持程序默认：",
  "chat.theme.guide.s03.item1":
    "global：主题色 themeColor、面板底色 surfaceColor、字体 fontFamily、上下暗角 scrimOpacity。",
  "chat.theme.guide.s03.item2":
    "dialog / name / options / input：对白框、名牌、选项、输入栏的底色、边框、圆角、阴影、文字、尺寸和位置。",
  "chat.theme.guide.s03.item3": "toolbar / send / typewriter：工具栏位置与出现方式、发送按钮、打字机速度与音效。",
  "chat.theme.guide.s03.item4":
    "topTools：右上角连接标签。status：右侧状态提示条，含各类提示的颜色、是否流光（flow）、状态文案口吻（wording）。",
  "chat.theme.guide.s03.item5":
    "panel：从舞台打开的所有窗口（菜单、历史、设置、Token、任务卡、状态卡）的底色、边框、圆角、标题栏和按钮。",
  "chat.theme.guide.s03.item6": "tiers：按窗口大小单独覆盖，见下一节。",
  "chat.theme.guide.s04.title": "尺寸档位",
  "chat.theme.guide.s04.intro":
    "舞台按可用空间分五档，主题可以在 tokens.tiers 里给某一档单独写值，只写和基础值不同的字段：",
  "chat.theme.guide.s04.item1":
    "宽敞 roomy：至少 1280×760。标准 standard：至少 960×560。紧凑 compact：至少 720×430。极小 tiny：更小。手机 phone：窄屏竖屏。",
  "chat.theme.guide.s04.item2": "在编辑区点某个档位，右侧预览会直接切到这一档；点“全部”改的是基础值。",
  "chat.theme.guide.s04.item3": "每一档都要看一遍，手机档必须单独检查。",
  "chat.theme.guide.s05.title": "设计标准：以星海琉璃为准",
  "chat.theme.guide.s05.intro":
    "下面几节是现行的视觉和交互标准，以星海琉璃（gemini-hydrogen-starglass）为样板。新主题可以换颜色、换装饰，但结构和交互要守这些规则。",
  "chat.theme.guide.s06.title": "视觉：颜色",
  "chat.theme.guide.s06.item1":
    "一个主题只定一个主色 themeColor（星海琉璃是 #7B8CFF）和一个面板底色 surfaceColor（#10143A）。其余颜色都从这两个推出来，不另起一套。",
  "chat.theme.guide.s06.item2":
    "对白框、输入栏、工具栏标签用同一组渐变玻璃色：蓝到紫，透明度 0.6 到 0.75。文字用接近白的浅色（#F4F7FF），加一层很轻的深色文字阴影。",
  "chat.theme.guide.s06.item3":
    "强调色只用在三处：发送按钮、按下的工具按钮、选中的选项。金色（#E8C97A）只做点缀，不做大面积底色。",
  "chat.theme.guide.s06.item4": "开关、滑块、勾选、面板里的强调文字一律跟主题色，不允许出现程序默认的粉色或暖棕色。",
  "chat.theme.guide.s06.item5":
    "状态提示各有固定色：普通跟主色，语音淡紫，媒体紫，工具蓝，系统金，出错粉红。出错用柔和的色调，不用刺眼的大红。",
  "chat.theme.guide.s07.title": "视觉：玻璃与一体化底座",
  "chat.theme.guide.s07.item1":
    "对白框压在输入栏上，两者同宽，合成一个底座。上下两块必须用同一条横向渐变，接缝两侧颜色完全一致。",
  "chat.theme.guide.s07.item2":
    "接缝处不留任何线：没有边框、没有高光、没有分隔线、没有缝隙。输入栏和对白框用同样的背景模糊（16px）。",
  "chat.theme.guide.s07.item3":
    "圆角只留在不接触别的东西的角上：对白框左上、名牌、工具栏标签顶部、输入栏底部。互相贴着的角一律是直角。",
  "chat.theme.guide.s07.item4":
    "面板（历史、设置、导出、手机整页）用深色不透明玻璃，边框是主色的浅色，带很淡的主色外发光。面板后面不加灰蒙层，也不加模糊。",
  "chat.theme.guide.s07.item5": "底座要矮：标准对白框高约 118px，留出大面积给立绘。",
  "chat.theme.guide.s08.title": "视觉：装饰与动效",
  "chat.theme.guide.s08.item1":
    "装饰图（星花、藤蔓、花瓣、流星）画在对白框文字下面，不挡字。在底座里，装饰图是铺在对白框和输入栏上的同一张画布，会动的东西要能越过接缝，不能在接缝处被切断。",
  "chat.theme.guide.s08.item2": "装饰素材用 900×130 的 SVG，preserveAspectRatio 用 slice；动画写在 SVG 里。",
  "chat.theme.guide.s08.item3": "流光、拟人状态文案、状态小动效都是主题开关（status.flow、status.wording），默认关。",
  "chat.theme.guide.s08.item4":
    "所有动画在系统开启“减少动画”时停掉。动画要轻：周期 1 到 3 秒的缓动，不闪烁，不抢对白的注意力。",
  "chat.theme.guide.s09.title": "交互：桌面工具栏",
  "chat.theme.guide.s09.item1":
    "工具栏是贴在对白框上沿右侧的一个标签，和名牌等高，鼠标移到底座上才出现（reveal: hover）。",
  "chat.theme.guide.s09.item2":
    "顺序固定，每个操作都有优先级：锁定、历史、自动、服装、重试、聊天设置、界面设置优先级较高，语音、共享屏幕、视频通话、关闭和插件扩展次之。",
  "chat.theme.guide.s09.item3":
    "工具栏会自动检测可用宽度与名牌等相邻元素的边界：不会挤压其他元素时全部展开；空间不足时按优先级渐进把放不下的低优先级操作收进“更多”菜单，极窄时再切为纯图标。",
  "chat.theme.guide.s09.item4": "出选项时全部收成一个“更多”按钮，贴在输入栏上沿靠右。",
  "chat.theme.guide.s09.item5":
    "按下会保持的按钮（锁定、自动、共享屏幕、视频通话、打开中的面板）按下后要明显发亮：主色渐变填充、亮边、底部一条亮线。预览里和真实窗口里必须是同一个样子。",
  "chat.theme.guide.s09.item6": "锁定按钮不加额外的描边。",
  "chat.theme.guide.s10.title": "交互：输入栏与对白框",
  "chat.theme.guide.s10.item1":
    "输入框起始是一行，和按钮等高；打的字多了自动升高，最多三行，再多就在框内滚动。删掉文字要能缩回去。",
  "chat.theme.guide.s10.item2": "对白框随回复内容向上升高，最多六行，再多就在框内滚动。升高时输入栏位置不动。",
  "chat.theme.guide.s10.item3": "回车发送，Shift+回车换行，上方向键取回上一条。",
  "chat.theme.guide.s10.item4": "附件显示成输入框上方的一排小条，可以逐个移除。",
  "chat.theme.guide.s11.title": "交互：手机",
  "chat.theme.guide.s11.item1":
    "手机下方是两行：第一行只有输入框和发送；第二行常驻六个等宽图标，依次是语音、图片、拍照、历史、自动、更多。",
  "chat.theme.guide.s11.item2":
    "每个图标的可点区域不小于 44px 高，图标 24px，不带文字。开着的功能（语音、自动）用主色高亮。",
  "chat.theme.guide.s11.item3":
    "“更多”打开的是一整页，里面是服装、文件、重试、聊天设置、界面设置、共享屏幕、视频通话、关闭。",
  "chat.theme.guide.s11.item4":
    "手机上所有从舞台打开的面板都是整页：顶部一条标题栏带返回，内容占满屏幕，配色跟主题面板色。",
  "chat.theme.guide.s11.item5": "手机上对白框上方不再有工具栏标签。键盘弹出时两行一起贴着键盘上移。",
  "chat.theme.guide.s12.title": "交互：右上角状态",
  "chat.theme.guide.s12.item1": "右上角标签和状态提示条同一种玻璃样式：深色玻璃、主色细边、右侧一条主色竖线。",
  "chat.theme.guide.s12.item2":
    "状态文案有两套。plain 是普通说明文字，所有主题默认用这一套。character 是角色口吻，只有主题把 status.wording 设成 character 才用。",
  "chat.theme.guide.s12.item3":
    "character 口吻的写法：空闲“随时都在哦”，聆听“我在听呢”，思考和还没说完时“让我想想…”，朗读时不显示文字、只显示跳动的声波，暂停“等我一下下”，回放“翻翻我们的聊天”，出错“走神啦”。每条不超过七个汉字。",
  "chat.theme.guide.s12.item4":
    "character 口吻下每个状态配一个小动效：空闲是呼吸的小点，聆听是向外扩散的圆环，思考和还没说完时是三个轮流跳的点，暂停变淡，回放前面有回转箭头，出错用柔和色调。",
  "chat.theme.guide.s13.title": "预览要和实际一致",
  "chat.theme.guide.s13.item1":
    "预览用的是真实聊天窗口的同一套组件。不要为预览单独写一套外观；预览专用的样式只能用来隔离设置页的样式，不能改变舞台本来的样子。",
  "chat.theme.guide.s13.item2":
    "主题可以用顶层的 previewText（{语言: 文本}）写自己的预览示例台词，不写就用内置的那句。",
  "chat.theme.guide.s13.item3":
    "预览里看不出来的东西（真实立绘、你的界面设置叠加、手机键盘）要在打包好的程序里再看一遍。",
  "chat.theme.guide.s14.title": "必须遵守的规范",
  "chat.theme.guide.s14.item1":
    "配色全部来自主题：不要在样式里写死颜色。界面元素取 --stage-accent、--stage-glass、--chat-dialog-color 这类变量；开关、滑块、按钮、面板文字都跟主题色走。",
  "chat.theme.guide.s14.item2":
    "特效归主题所有：流光、拟人状态文案、装饰动画这类“有个性”的效果，一律做成主题开关，默认关闭。哪个主题想要，就在自己的 theme.json 里打开；不能因为一个主题需要就对所有主题生效。",
  "chat.theme.guide.s14.item3": "面板不遮挡舞台：从舞台打开的面板后面不加灰蒙层，也不加模糊。",
  "chat.theme.guide.s14.item4": "每个变量都要有默认值：主题没写某个字段时，界面仍然正常。",
  "chat.theme.guide.s14.item5": "尊重“减少动画”：所有动画在系统开启减少动画时要关闭。",
  "chat.theme.guide.s14.item6": "文字要读得清：对白文字和底色要有足够对比；半透明底配合模糊使用。",
  "chat.theme.guide.s14.item7":
    "只用安全的 CSS 值：不能出现 url() 外链、expression、javascript: 等，保存时后端会校验并拒绝。",
  "chat.theme.guide.s15.title": "想加一个新的主题字段时",
  "chat.theme.guide.s15.intro": "主题里没有的字段会被后端拒绝，所以新增字段要把这几处一起改：",
  "chat.theme.guide.s15.item1": "后端校验：sdk/chat_ui_theme/ 下的 schema.py（允许的字段）和对应的校验函数。",
  "chat.theme.guide.s15.item2": "前端类型：frontend/src/shared/theme/chat-theme/types.ts。",
  "chat.theme.guide.s15.item3": "前端解析：同目录的 resolve*.ts，把字段变成一个 --chat-* 变量。",
  "chat.theme.guide.s15.item4":
    "样式：用 var(--chat-xxx, 默认值) 读取；需要整段开关时用 @container style(--chat-xxx: 值)。",
  "chat.theme.guide.s15.item5":
    "编辑器：在 features/chat-stage/theme/customizer/ 里给它加一个输入项，并补三种语言的文案。",
  "chat.theme.guide.s15.item6": "测试：后端 test/unit/sdk/，前端 src/test/shared/theme/。",
  "chat.theme.guide.s16.title": "交付前自查",
  "chat.theme.guide.s16.item1": "五个档位和手机整页面板都看过，没有残留的默认粉色或暖棕色。",
  "chat.theme.guide.s16.item2": "对白、选项、输入栏、工具栏、右上角标签、状态提示条、历史和设置面板风格一致。",
  "chat.theme.guide.s16.item3": "换一张亮背景、一张暗背景，文字都读得清。",
  "chat.theme.guide.s16.item4": "关掉主题里的特效开关后，界面仍然完整可用。",
  "chat.theme.guide.s16.item5": "用“JSON”按钮导出，确认能重新导入；预览图已更新。",
} satisfies Record<string, string>;
