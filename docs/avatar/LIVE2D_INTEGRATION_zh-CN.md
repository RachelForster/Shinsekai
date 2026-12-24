# Live2D 集成说明

> **状态**：生效（现行 `l2d` 格式集成与用户侧 Cubism 5-r.4 运行时安装规范）
> **对应源码目录**：`core/media/avatar/{l2d.py,l2d_sdk.py,state_dependencies.py}`、`frontend/src/modules/character-visual/adapters/l2d/`、`frontend_bridge_core/routes/avatar_runtime_routes.py`
> **单一事实源（SSOT）**：高层跨格式契约与 `.char` 打包见 [`CHARACTER_AVATAR_HIGH_LEVEL_DESIGN_zh-CN.md`](CHARACTER_AVATAR_HIGH_LEVEL_DESIGN_zh-CN.md)；同体系的 MMD 与 VRM 分别见 [`MMD_INTEGRATION_zh-CN.md`](MMD_INTEGRATION_zh-CN.md) 与 [`VRM_INTEGRATION_zh-CN.md`](VRM_INTEGRATION_zh-CN.md)。
> **关联架构守卫测试**：`frontend/src/test/architecture/characterVisualBoundaries.test.ts`、`test/unit/core/media/`

本文档说明 `l2d` 格式的官方 Cubism SDK 5-r.4 用户安装/本地准备、模型与状态校验、生命周期过渡及口型微动实现细节。`l2d` 适配器声明 `capabilities = { mouth: true, blink: true, motion: true, sampling: "none" }`（同体系中 `vrm` 已支持 `"single"` 单帧预览采样，详见 [`VRM_INTEGRATION_zh-CN.md`](VRM_INTEGRATION_zh-CN.md)）。

## SDK 与样例

- 官方 Cubism SDK for Web **5-r.4**，固定使用有内置着色器的版本，避免运行时 CDN 依赖。
- [Cubism Framework 5-r.4](https://github.com/Live2D/CubismWebFramework/blob/5-r.4/src/motion/cubismmotion.ts) 的动作效果列表使用 `csmVector`，当前 `SdkParameterIds` 只提供读取所需的 `getSize()` 和 `at()`。[5-r.5](https://github.com/Live2D/CubismWebFramework/blob/5-r.5/src/motion/cubismmotion.ts) 已改用原生数组。升级到 5-r.5 或更高版本时，须同步复核并调整 `SdkParameterIds`、`setEffectIds` 的入参及首帧播放测试。
- 官方 SDK 下载包 SHA-256：`d78904d908bd232b800219e01732e4ea2f0562b5e9f35a2670742a1c16d22942`。
- [SDK 下载与许可](https://www.live2d.com/en/sdk/download/web/)、[发行许可](https://www.live2d.com/en/sdk/license/)。开源应用自身的许可不覆盖 Cubism Core 或用户模型。
- [Haru 免费样例](https://www.live2d.com/en/learn/sample/haru/)、[样例使用条件](https://www.live2d.com/en/learn/sample/model-terms/)。免费不等于公共领域。
- Core 与 Haru 仅用于已授权的本地集成试验。`frontend/public/live2d/.gitignore` 排除 Core 脚本与 models，不随此分支提交。
- SDK 是显式准备的可选本地运行时，源码和类型检查不再引用被忽略的 vendor 产物。干净检出可以构建及运行单元测试；未安装 SDK 时加载 L2D 会明确报错，静态立绘不受影响。Core / Framework 的发布分发方案仍需单独许可审查。

### 用户安装

角色编辑器 → 形象类型选择 Live2D → **安装 SDK**。弹窗提供官方下载页和两份软件许可链接；在官网的历史版本中下载 **Cubism SDK for Web 5-r.4**，选择原始 ZIP 并明确勾选许可确认后点击“导入、安装并刷新”。**请先保存未提交的编辑**：安装成功后刷新整个当前页面，同时清除 SDK 模块与全局 Core 缓存，确保此前用过开发者 public 回退包的预览也切换到已安装的 bridge 运行时。已经打开的其他页面/聊天窗口也需要刷新。无需解压、Node 或 pnpm；版本不符、修改过的 ZIP、编译校验失败和磁盘写入失败均报错，不发布不完整运行时，也不刷新页面。不迁移或修改角色银行/状态。

ZIP 由后端核对固定 SHA-256，仅返回 Framework 的受控 TypeScript 源文件；前端懒加载固定 TypeScript 5.9.3，在浏览器中离线编译并复用 `scripts/l2d-sdk-bridge.mjs`。后端再次验证原始 ZIP 和确定性编译产物哈希，只保存 Core、Framework 编译产物及许可文件，不复制样例或模型。更新桥接模块/编译器/SDK 时必须重新运行下方真浏览器检查并复核、更新产物哈希，不能绕过完整性检查。

安装位置为当前数据根下 `data/runtime/avatars/l2d/`，不写只读安装目录。文件先写入带租约和恢复标记的隐藏批次并 fsync，POSIX 同步批次目录及新建父目录；`current.json` 通过跨平台 durable rename 发布（POSIX 同步父目录，Windows 使用 write-through replace），完成后才清除批次标记。发布前失败回滚；重命名后同步失败向上传播，并保留已被 manifest 引用的批次/标记供恢复。进程中断后下次状态检查/安装会清理未发布批次，已发布批次不删除。资源通过带 bridge 鉴权的 `/api/avatar/runtime/file` 精确白名单提供，保留桌面/移动端令牌，不从模型目录或 CDN 加载 SDK。共享编排只依赖可选运行时能力及其刷新策略，不认识 Cubism；ZIP 校验和编译留在 L2D adapter 内，已有 MMD/插件无需实现该能力。

用户自行安装 SDK **不代表**应用发布方不需要 Live2D 的发布许可/可扩展应用审核；发布方案仍需单独确认。不应把本地测试用的忽略文件或生成运行时打包上传。

### 开发者本地准备（保留兼容）

开发者也可以对自行下载并解压的 SDK 显式运行（不会自动下载 SDK 或复制模型）：

```powershell
cd frontend
pnpm prepare:l2d --sdk-dir <解压后的SDK目录> --accept-sdk-license
```

脚本核对 SDK 的 CHANGELOG 首个版本为 `5-r.4`，使用已声明的 Vite 依赖将官方 Framework 和本项目的窄桥接模块编译成 `public/live2d/cubism-sdk.js`，同时复制 Core 与许可说明；这些生成文件均被忽略，不随 PR 分发。加载器优先使用用户安装的 bridge 运行时，未安装时仍兼容开发者显式准备的同源 public 资源。`sdk.ts` 定义本应用所需的窄运行时接口，不引用或分发 Core 的专有类型文件。升级 SDK 必须复核桥接模块，不能仅修改版本字符串。

真浏览器安装检查（已授权本地 SDK 与 Haru，先 `pnpm build`）：

```powershell
node scripts/verify-l2d-import.mjs --sdk-zip <官方5-r.4.zip> --python <shinsekai环境python.exe>
```

检查生产构建中的懒加载编译器、浏览器/重复编译哈希一致、实际后端持久化安装，以及先加载 public 回退后刷新页面、仅从安装路径加载 Core/Framework 和 Haru 的路径。测试数据隔离在 `.tmp/l2d-import-verify-*`，不改用户当前数据或联网下载 SDK。

## 模型与状态

角色先保存。导入必须明确选择 `model3.json` 入口，依赖逐个校验并复制到 `data/sprite/<sprite_prefix>/avatars/l2d/<包目录>/`。若 `model3.json` 声明了内置 `Expressions`（`.exp3.json`）或 `Motions`（`.motion3.json`），导入时自动生成默认状态及对应的开箱预设（上限 32 条）；对于不含表情/动作文件的纯参数模型，可在编辑器中点击「自动生成基础预设」，由已加载实例按实际 Cubism 参数范围合成标准情绪预设并经后端校验保存。模型包外引用、网络 URL、路径穿越、缺失纹理等均拒绝。`/api/avatar/file` 沿用 bridge 媒体鉴权，仅开放已配置模型的声明依赖和保存的状态，不放宽 `/api/media` 的扩展名政策。

静态“删除全部立绘”保留 `avatars/` 模型子目录及各类型配置。显式替换模型会清空该类型的活动状态和标签，旧模型及状态文件保留在旧包目录供手动恢复，不再进入提示词、聊天资源候选或编辑器活动列表；在新模型上重新保存的状态才可用，不自动迁移旧编号。`.char` 导入后的模型、状态和语音使用绝对项目路径，导出仅在配置副本中转换为包内相对路径。配置通过同目录临时文件及原子替换提交，写入失败向上传播，模型导入或状态保存回滚新增文件与内存银行。

模型状态保存及 `.char` 导入时，宿主通过格式 adapter 完整校验并生成受控依赖索引；资源路由只查该索引，不逐条重解析银行。索引绑定模型、状态内容和依赖文件信息，外部包提供的索引会重新生成。较早试验版中缺少索引的状态需要通过 `.char` 导出再导入补齐；状态 JSON 和角色配置格式不变，模型入口及声明贴图不受缺失状态索引影响。这一机制复用于 MMD 与插件格式，不在共享层解释 Live2D 参数或 MMD 动作。

状态格式由 L2D 模块解释：

角色编辑器复用 `shared/ui` 的 `Select`、`FilePicker`、`TextInput`、`Button` / `AsyncButton` 和 `Switch`，沿用角色编辑页的 section / field-row 布局及中英日 i18n。Live2D 描述符声明 `.model3.json` 入口过滤，文件选择沿用桌面原生对话框与浏览器降级机制，并保留手输路径。角色导入 / 保存走既有 character repository，模型 URL 和不透明状态读取分别归 files / character/modelStateRepository；格式专属 Editor 与状态类型仍留在设计指定的 adapter 目录。

模型导入成功时将该类型与资源银行一并持久化，失败同时回滚，不再因刷新返回静态立绘。默认查看区复用 `ImageAssetGallery` 的编号 / 标签卡片、既有 inspector 布局与 `CharacterVisual` 的真实模型预览；卡片不伪造动态缩略图。点击“新建状态”（或已有条目的“编辑状态”）才挂载临时编辑实例，复用 `Dialog`，桌面左侧滚动参数、右侧固定模型预览，窄屏改为上下排列。只有保存成功才提交并选中对应条目；取消释放实例、不保存草稿，保存失败保留草稿供重试。

```json
{"parameters":{"ParamAngleX":12},"expressions":[],"motion":""}
```

参数与资源通过真实 SDK controls 校验；后端只验证文件/结构/有限数值，不假装能从 JSON 得知 moc3 参数范围。新条目以 `sprite_index=-1, path=""` 追加；覆盖同时核对模型路径、下标和原状态路径，保留条目语音。状态文件不覆盖旧文件，配置保存失败不改变原银行。

## 格式扩展与共享边界

- 前端渲染已独立到 `modules/character-visual`：契约、注册表、公共宿主与格式 adapter 不依赖角色实体或业务页面；业务消费者经 `index.ts` 使用渲染 API，`app/avatarFormats.ts` 统一发现格式。`entities/character` 只承担资源银行规则与状态 repository，默认资源银行不再由格式描述符创建。
- 前端 architecture 测试禁止实体/共享层依赖渲染、渲染反向依赖业务层、公共代码直连具体格式、格式间交叉依赖及描述符提前加载 SDK；移除 L2D 注册后，独立 `demo` 格式仍可使用通用编辑器完成选择、导入、新建及保存不透明状态。
- 该分层调整已通过 434 项相关前端回归、类型检查和生产构建；新目录下真实 Haru 冒烟测试保持连续中间姿态、采样帧无空白、资源重载 0 次及销毁后 canvas 为 0。不修改后端协议、角色配置结构或状态文件格式。
- `config.sprites.assets.get_character_assets(character)` 默认读取当前形象银行；静态图片保留原存储结构。初始资源选择、对话资源解析均复用此入口。识别旧启动路径时可遍历所有银行，但非当前银行的路径只用于判断失效，不能作为当前状态下标使用。
- `application.chat.presentation.character_visual.resolve_character_visual` 是舞台资源投影入口。初始快照与实时事件共用它；事件累计出的重连快照保留同一组形象字段。共享层只处理模型入口和状态引用，不解释具体格式的状态内容。
- `application.media.resource_urls.ResourceUrls` 是独立于事件发送的资源地址接口，通过运行时组装注入展示层。`BridgeResourceUrls` 统一实现鉴权、普通媒体地址及模型目录内的资源地址；HTTP bridge 和 WebSocket producer 复用同一实现。传输类原有 URL 方法仅作兼容委托。
- `StreamingUIUpdateManager` 明确要求完整的资源地址接口，不再用 `hasattr` 将缺失的模型能力静默降为图片 URL。尚未组装传输的默认地址实现只支持本地静态图片，模型请求会明确报错。
- 前端 `entities/character/assets.ts` 负责通用银行选择，启动路径检查、模型查看与编辑弹窗共用它；`CharacterVisual` 与通用状态编辑器继续通过 registry 加载格式模块。

在现有模型包、JSON 状态及能力契约内增加格式，需要实现后端 `ModelAssetAdapter` 并在内置或插件组装入口注册，前端添加 `adapters/<format>/format.ts` 及其模块（由 `app/avatarFormats.ts` 自动发现）。无需修改舞台、事件传输、通用编辑器或资源路由。若格式引入契约尚未表达的能力，再单独扩展契约。

回归验证包含一个 `demo` 格式，其状态为 `{"pose":[1,2,3]}`，复用模型导入、状态保存、初始显示、实时事件、重连快照和受控资源读取；不依赖 Cubism 的参数、动作或表情字段。

本次共享边界重构验证：`shinsekai` conda 环境下应用层、配置、bridge、core 和架构边界测试共 1659 项通过、5 项跳过；前端形象模块、角色编辑器、聊天启动及舞台测试 407 项通过，类型检查与生产构建通过。本地包内 Python 的 `desktop-core` 启动自检通过；未完成更新后运行实例的鉴权模型请求及真实舞台渲染复验。

## 生命周期与嘴眼

- 日常微动复用共享 `TalkingHeadMotion`、`BreathingMotion`、`GazeMotion` 与 `BlinkMotion`，并叠加 Live2D 专调头身自然律动（`adapters/l2d/idleMotion.ts`）：
  - L2D adapter 仅映射模型实际存在且未被当前 `.motion3.json` 动作占用的标准参数：`ParamAngleX/Y/Z`（待机柔缓头摆 + 说话头部微动 + 呼吸微随 + 视线大跳延迟跟随）、`ParamBodyAngleX/Y/Z`（随呼吸与头部协同的轻幅上身晃动与倾斜，按半幅比例缩放，兼顾 `[-10, 10]` 与 `[-30, 30]` 模型）、`ParamBreath`（连续自然呼吸）、`ParamEyeBallX/Y`（空闲偶发视线偏移与 `setAttention` 思考/回复聚焦），全部按真实参数范围缩放并钳制；缺少可选参数时安全跳过，不虚构绑定；
  - 针对 VTube Studio 等带物理缓动代理的模型（`physics3.json` 中存在满权重 `Weight >= 100` 的单输入稳态透传链，例如 `AngleX/Y/Z -> ParamAngleX/Y/Z`、`PositionX -> ParamBodyAngleX`），`adapters/l2d/physics.ts` 解析上游代理参数并将头部/身体微动、受代理口型及对应显式保存参数路由至上游输入；对身体等混合次级惯性或微量呼吸输入的多输入物理链路（如 `PositionZ(Angle) + PositionX(X) -> ParamBodyAngleZ`、`LeanInput + PositionY + ParamBreath -> ParamBodyAngleY`），`resolveAmbientDriver` 仅在日常微动通道选取主导的非语义 `Angle` 代理输入，避免劫持标准语义参数，同时使物理演算自然驱动头身及头发/服饰/配饰次级摆动，并在 `.motion3.json` 占用目标参数或代理参数任一侧时让权；对被物理满权重（`Weight >= 100`）覆写但无独立代理的显式保存参数（如多输入混合的 `ParamBrowLAngle/RAngle`），在 `model.physics(dt)` 之后按过渡值保真恢复，确保聊天舞台表现与编辑态一致，同时保留部分权重（`Weight < 100`）原本的物理混合效果，不侵入未显式保存的物理参数与 `readState`；
  - `setAttention`、`notifySpeechEvent` 与视线大跳共用 `BlinkMotion` 上下文眨眼调度，普通表情切换不重置眨眼计时与部件透明度；
  - 微动在基础姿态过渡之后、物理之前叠加，不进入 `readState`；编辑模式与系统减少动态效果设置下停用瞬态微动（减少动态效果下保留最简自动单次眨眼），语音结束后平滑回到基础姿态，不新增 SDK 或状态字段。

- 同一模型实例反复 apply，换模型或离场才 dispose。
- 舞台使用角色身份而非快照的资源 ID 作为组件 key，避免初始快照（例如 `Alice-0`）与实时事件（`Alice`）切换时销毁同一模型。
- 首次应用、`restore` 与 `edit` 立即恢复目标状态；后续 `play` 用 300ms `smoothstep` 混合上一次实际显示的基础姿态与本帧目标参数。连续切换从当前中间姿态接续，不从旧目标或默认值重新开始；遵循系统减少动态效果设置。过渡在 L2D adapter 内完成，不新增共享状态字段或渲染依赖。
- 过渡覆盖参数及 Add / Multiply / Overwrite 表情的计算结果，结束时精确落到新状态；被新状态移除的参数回到默认值，不累积残留。自动眨眼、语音和物理在混合之后计算，不进入过渡起点或 `readState`；普通表情切换也不重置眨眼计时与部件透明度。
- `play` 播放所选动作一次；`restore` 不重播动作；`edit` 停用自动嘴眼和物理瞬态。
- 每个模型实例按实际参数筛选 `Groups`，分别对 `EyeBlink` 和 `LipSync` 去重。首次加载每个动作时，在播放前调用 `setEffectIds`，依次传入该实例的眨眼和口型句柄列表。缺失或无效的绑定使用空列表，避免 Cubism 首帧读取未初始化的列表。重播缓存动作时沿用已有绑定。
- 动作的模型级 `EyeBlink` 曲线控制全部已绑定的眼部参数，单独的参数曲线只控制对应参数。播放期间宿主暂停这些参数的自动眨眼，动作结束后恢复。
- 每帧从默认参数开始，按动作、基础参数/表情、自动眨眼、语音嘴型、物理的顺序处理。口型与眨眼优先采用 `model3.json` 声明的 `LipSync` / `EyeBlink` 分组，若模型漏配分组则自动回退到标准参数 `ParamMouthOpenY` 与 `ParamEyeLOpen` / `ParamEyeROpen`；已有动作控制眼部时不叠加自动眨眼，基础闭眼保持闭眼。多嘴型 Viseme 信号在基础口型之外仅对未显式保存且未被动作占用的 `ParamMouthForm` 做轻度圆唇/展唇微调，不会改写已保存的微笑参数。
- `readState` 返回保存草稿副本，不捕获当前口型、眨眼或物理瞬态。
- WebAudio 只分析实际播放的 voice；队列保留 characterName，背景音乐/音效不驱动嘴型。`VoiceAnalyser` 对短窗 RMS 能量采用低噪底软压缩曲线（静音及静音播放保持 `0`，低音量 TTS 语音可稳定抬升到可见口型幅度），暂停、等待缓冲、失败、跳过和结束撤去驱动。
- 帧循环、请求、纹理、GPU 上下文、观察器和事件监听随实例释放。R4 的 shader manager 没有单上下文移除 API，本地编译的 `scripts/l2d-sdk-bridge.mjs` 含固定版本清理兼容代码，必须随 SDK 升级复核。
- 多实例加载保护（`adapters/l2d/coreHeapSync.ts`）：当同一页面中存在多个 Live2D 模型实例（例如主舞台保持挂载的同时打开小图标模式、对话头像或同屏多角色），后续 `model.loadModel()` 可能触发 `Live2DCubismCore` 底层线性内存扩容并切换新的 `ArrayBuffer`，导致既有模型缓存的 `parameters` / `parts` / `drawables` 与裁剪遮罩 TypedArray 视图仍指向扩容前的旧内存而画面冻结。每次加载模型（含加载失败路径）后自动检测堆缓冲区变化并重绑全部在世模型的 Core 视图，无需重装 SDK。
- 裁剪遮罩缓冲按模型实际独立遮罩组合数动态分配（`adapters/l2d/clipping.ts`）：≤ 36 组保持默认 1 张遮罩缓冲；超过 36 组按 `Math.ceil(maskCount / 32)` 分配多张缓冲（上限 8 张 / 256 组），超限极端模型自动回退到 `useHighPrecisionMask(true)`，避免触发 Cubism 5-r.4 单缓冲 36 遮罩溢出导致全模型遮罩串位；全部调用复用既有 5-r.4 运行时 API，无需改动桥接或重装 SDK。

## 验证

共享状态 fixtures：`test/fixtures/avatar/l2d_states.json`，Python/TypeScript 均读取同一份。

本地真实模型冒烟页面：开发服务器下 `/e2e/fixtures/l2d-smoke.html`（不进入生产入口）。测试 Haru 实际渲染、嘴型开合、编辑状态读取、动作 play/restore 和重复销毁。本地截图在 `.tmp/l2d-evidence/`，不得作为模型再分发素材。

说话头部微动的本地真实 SDK 检查：准备好授权的 Core / Framework 与上述 Haru 样例、启动 Vite 后，设置 `SHINSEKAI_L2D_SMOKE=1` 并执行 `pnpm exec playwright test e2e/l2d-local-smoke.spec.ts`。检查实际头部参数变化、语音停止归位、保存状态不变、编辑/减少动态效果降级和实例释放；无授权资源的 CI 默认跳过。MMD 使用相同共享语音入口，真实 PMX 检查见 [MMD 支持](MMD_INTEGRATION_zh-CN.md)。

2026-09-29 本地验证：Edge WebGL 加载 Haru，识别 42 个参数、8 个表情、6 个动作；上述冒烟操作后无浏览器错误，重复销毁后 canvas 数量为 0。类型检查与格式检查通过。Python 全量结果为 2906 通过、9 跳过、1 个失败（现有 memory queue 测试遇到 Windows `os.replace` 权限错误）；单独重跑该测试文件 4 项通过。前端全量其余 1011 项通过，新增下拉框导致的 2 个旧选择器失败已修复，角色编辑器及页头 20 项重跑通过。并非完整的发布矩阵验收，也未验证真实 TTS 音频到模型的端到端链路。

PR 368 合并 main 后的追加验证：不含 Core / Framework 产物的 Git 源码快照通过强制类型检查和生产构建；前端完整覆盖率检查通过，行和语句覆盖率均为 90.28%（门槛保持 85%）。本地 SDK 改为显式编译后，Edge 再次实际渲染 Haru（51,422 个非透明像素、42 个参数），编辑读回、动作 play / restore、三次创建与释放无浏览器错误，最终 canvas 数量为 0。SDK 的动态入口使用同源绝对 URL，避免开发服务器把可选 public 资源改写为 `?import` 而加载失败。这些结果仍不包含真实 TTS 到模型的端到端验收。

后续待完成：SDK 的发布许可/打包分发方案；会话选择与资源列表冻结；动态条目完整增删、语音编辑与标签工作流；取消/多实例/受控 bridge 的端到端验收。不能把本地样例成功等同于全部设计验收通过。

表情过渡追加验证：形象模块与聊天舞台相关单元测试 321 项通过，类型检查及生产构建通过。使用本地已授权 Haru 样例与真实 Cubism 5-r.4，在无头 Edge WebGL 中观察到角度 0 → 25 的连续中间值，快速反向切换后到达最新目标；采样帧最少 16795 个非透明像素，模型资源重载 0 次，销毁后 canvas 为 0，无浏览器错误。该检查使用独立本地样例页，不代表当前用户聊天实例或真实 TTS 链路的端到端验收。
