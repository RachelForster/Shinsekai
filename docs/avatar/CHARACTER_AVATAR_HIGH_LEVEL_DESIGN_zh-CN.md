# Shinsekai 多形态角色：高层设计与协作契约

> **状态**：生效（现行多形态形象架构基准；已完整支持静态图片、MP4/WebM 动态立绘、Live2D、MMD/PMX 与 VRM/VRMA）
> **对应源码目录**：`sdk/adapters/avatar.py`、`config/models/character.py`、`config/sprites/{assets,mouth}.py`、`core/media/avatar/`、`core/sprite/{mouth,transition_presentation}.py`、`core/packaging/character_package*.py`、`application/characters/`、`frontend/src/modules/character-visual/`、`frontend/src/app/avatarFormats.ts`
> **单一事实源（SSOT）**：
> - 后端格式注册表：`core/media/avatar/registry.py`（内置 `l2d`、`mmd`、`vrm` + 插件动态格式）
> - 前端格式发现根：`frontend/src/app/avatarFormats.ts`（`import.meta.glob("../modules/character-visual/adapters/*/format.ts")`）
> - 角色形象资源选择：`config/sprites/assets.py:get_character_assets()`
> - 角色包打包契约：`core/packaging/character_package_export.py`（`RESERVED_CHARACTER_PACKAGE_FIELDS`）
> **关联架构守卫测试**：
> - `frontend/src/test/architecture/characterVisualBoundaries.test.ts`
> - `test/unit/architecture/test_import_boundaries.py`
> - `test/unit/core/media/`、`test/unit/core/packaging/`、`test/unit/core/sprite/`

---

## 1. 核心职责与非目标（Non-goals）

### 核心职责

1. **“格式是数据，而非字段”的可扩展内核**：共享层只理解“当前激活哪个格式 ID、选择第几条资源、该格式声明了哪些能力标志（`mouth`/`blink`/`motion`/`sampling`）”，不理解任何特定格式的内部参数、骨骼或表达式。新增一个动态形象格式只需新增后端 `core/media/avatar/<fmt>.py` 与前端 `modules/character-visual/adapters/<fmt>/`，无需修改 `Character` 数据模型、编号/标签/语音查找、舞台事件或通用编辑器。
2. **前后端严格边界隔离**：前端渲染完全封装在独立模块 `frontend/src/modules/character-visual/`（仅经 `index.ts` 对外暴露）；后端依赖校验、受控路径授权（`/api/avatar/file`、`/api/avatar/runtime/file`）与 `.dependencies.json` 索引生成统一在宿主层完成，绝不放宽普通 `/api/media` 扩展名策略。
3. **跨格式统一演出链路**：通过统一语音路由（`voiceRoute.ts`）、静态/视频口型补丁（`SpriteMouthMedia`）、共享微动原语（`TalkingHeadMotion`、`BreathingMotion`、`GazeMotion`、`BlinkMotion`）、过渡视频端点校准（`TransitionMedia`）与 `.char` 角色包往返契约，让全部 5 类形象（静态图、MP4/WebM、Live2D、MMD、VRM）共享一致的舞台演出与导入导出体验。

### 非目标（Non-goals）

- **不在共享层解析格式专属状态**：动态条目的状态文件对共享层保持不透明（`dict` / `unknown`），由各格式适配器独立校验与渲染。
- **不建立跨类型编号映射**：`static` 与各动态格式在 `avatars[format_id]` 中独立编号、独立标注（例如静态 3 号与 L2D 3 号无语义绑定关系）。
- **不在 `modules/character-visual/` 中引用业务层**：禁止导入 `app/`、`features/`、`entities/`、`shared/platform/` 或 `shared/desktop/`。

---

## 2. 总体架构与五类支持形态

```mermaid
flowchart LR
    Model["config/models/character.py\nCharacter(id, avatar_type, sprites, avatars, avatar_state_history)"]
    Assets["config/sprites/assets.py\nget_character_assets(character, avatar_type)"]
    RegPy["core/media/avatar/registry.py\nl2d (Live2DAdapter) / mmd (MmdAdapter) / vrm (VrmAssetAdapter) + 插件"]
    Routes["frontend_bridge_core/\n/api/characters/model/* & /api/avatar/{file,runtime/*}"]
    RegFe["frontend/src/app/avatarFormats.ts\n自动发现 adapters/{l2d,mmd,vrm}/format.ts"]
    Visual["modules/character-visual/\nCharacterVisual -> StaticVisual (图/MP4/WebM) 或懒加载 AvatarSession"]
    Voice["voiceRoute.ts\nrouteAvatarVoice() -> SpriteMouthMedia / TalkingHeadMotion / setMouthOpen"]

    Model --> Assets --> Routes
    RegPy --> Routes
    Routes --> Visual
    RegFe --> Visual
    Voice --> Visual
```

| 格式 ID | 类型与引擎 | 能力标志 (`capabilities`) | 运行时来源与预设支持 |
| --- | --- | --- | --- |
| `static` | 静态图片（PNG/JPG/WebP/GIF）与动态视频（MP4/WebM） | 内置 `StaticVisual` + `SpriteMouthMedia` + `TransitionMedia` | 零额外运行时；支持口型补丁包（`mouth-sync/`）与桥接过渡视频（`transitions/`）。详参见 [`MP4_MEDIA_zh-CN.md`](MP4_MEDIA_zh-CN.md)。 |
| `l2d` | Live2D Cubism（`.model3.json`） | `mouth: true, blink: true, motion: true, sampling: "none"` | 通过 `ModelRuntimeInstaller` 由用户在界面离线导入并编译官方 Cubism SDK for Web 5-r.4 至 `data/runtime/avatars/l2d/`。详参见 [`LIVE2D_INTEGRATION_zh-CN.md`](LIVE2D_INTEGRATION_zh-CN.md)。 |
| `mmd` | MMD / PMX（`@babylonjs/core` + `babylon-mmd` 懒加载） | `mouth: true, blink: true, motion: true, sampling: "none"` | 内置 npm 依赖懒加载；支持 `.vpd`/`.vmd` 批量预设导入（最多 100 条/批）与呼吸/微风/视线/说话头部微动。详参见 [`MMD_INTEGRATION_zh-CN.md`](MMD_INTEGRATION_zh-CN.md)。 |
| `vrm` | VRM（`three` + `@pixiv/three-vrm` + `@pixiv/three-vrm-animation` 懒加载） | `mouth: true, blink: true, motion: true, sampling: "single"` | 内置 npm 依赖懒加载；支持 `.vrma` 预设动作导入与队列化播放、单帧预览采样配合视觉自动标注。详参见 [`VRM_INTEGRATION_zh-CN.md`](VRM_INTEGRATION_zh-CN.md)。 |

---

## 3. 数据契约与后端/前端核心协议

### 3.1 `Character` 与 `ModelSprites`（`config/models/character.py`）

- 角色使用稳定不可变主键 **`Character.id: str`**（UUID 十六进制，内置自设为 `"__self__"`）持久化于 `shinsekai.db`；对外兼容 `name` / `sprite_prefix`。
- `Sprite.path` 为纯字符串 `str`（已去除 `pydantic.FilePath`，不在校验期触发磁盘 `os.stat`）。
- 顶层形象字段：
  - `avatar_type: str = "static"`（当前启用格式 ID）；
  - `avatars: Dict[str, ModelSprites]`（键为格式 ID，值包含 `model_path`、`sprites`、`emotion_tags`；`static` 仍保留于根级 `sprites` / `emotion_tags`，不进入 `avatars`）；
  - `avatar_state_history: Dict[str, List[str]]`（记录历史/回放仍需授权访问的旧模型状态路径，避免更新状态后历史回放 403）。
- 未知格式 ID（由插件或未来版本写入）加载与保存时原样保留，UI 标记不可用且不静默篡改或回退到静态同编号立绘。

### 3.2 后端适配器与 HTTP 契约（`sdk/adapters/avatar.py` & Bridge 路由）

- **`ModelAssetAdapter(ABC)`**：定义 `inspect(model_path)`、`parse_state(state_path)`、`state_files(model, state)`、可选批量预设导入 `import_state(model, source, relative_path, base_state)`、可选开箱预设自动探测 `default_states(model_path) -> tuple[ModelBootstrapState, ...]`，以及可选类属性 `runtime_installer: ClassVar[ModelRuntimeInstaller | None]`（供需要用户自装 SDK 的格式如 `l2d` 声明安装与完整性校验逻辑）。
- **受控资源索引（`core/media/avatar/state_dependencies.py`）**：保存模型状态、导入自动生成初始预设或导入 `.char` 包时，宿主调用对应适配器验证全部依赖并生成 `.dependencies.json` 边车索引；`/api/avatar/file` 仅校验该索引与受管目录白名单，拒绝包外引用、网络 URL 与路径穿越。
- **现行 Bridge API**：
  - 模型与状态管理（`frontend_bridge_core/routes/character_routes.py`）：`POST /api/characters/model/import`（导入模型并按格式 `default_states()` 自动生成基础情绪预设）、`POST /api/characters/model/state`、`POST /api/characters/model/states/import`（批量导入 `.vpd`/`.vmd`/`.vrma`）、`POST /api/characters/model/states/bootstrap`（一键补齐缺失基础预设，支持去重与前端纯参数回退校验）、`POST /api/characters/model/states/delete`；
  - 可选运行时安装（`avatar_runtime_routes.py`）：`POST /api/avatar/runtime/{format}/{status,prepare,install}`；
  - 受控静态资源读取（`routes/file_transport.py`）：`GET /api/avatar/file`、`GET /api/avatar/runtime/file`。

### 3.3 前端契约（`frontend/src/modules/character-visual/contracts.ts`）

- **`AvatarFormat`**：轻量同步描述符（禁止在 `format.ts` 中静态导入 3D/Live2D 引擎），声明 `id`、`capabilities`、`modelExtensions`、`stateExtensions`、`presetImportHintKey`、可选 `runtime`（SDK 名称/版本/下载与许可链接/`reloadAfterInstall`/`compile()`）及懒加载工厂 `load(): Promise<AvatarModule>`。
- **`AvatarSession`**：支持 `apply(state, mode: "play" | "restore" | "edit", options?: { restartMotion?: boolean })`、`stopMotion?()`、`setMouthOpen(level)`、`setSpeechLevel?(level)`、`setAttention?(attention: "idle" | "thinking" | "responding")`、`notifySpeechEvent?(event: "started" | "finished")`、`readState()`、`dispose()`；`AvatarMount` 注入 `assetUrl` 与可选 `runtimeAssetUrl`。
- **`CharacterVisualAsset`**：统一携带图片/视频 URL、模型与状态引用、`mouthSync` 清单 URL 与 `transitions` 过渡边集合。

---

## 4. 口型同步、过渡校准与 `.char` 打包契约

### 4.1 双轨口型同步与说话微动（`voiceRoute.ts`）

所有形象统一由前端 `voiceAnalyser.ts` 提取当前角色语音振幅，经 `modules/character-visual/voiceRoute.ts` 分发：
1. **静态 / 视频立绘口型补丁（`core/sprite/mouth/` + `config/sprites/mouth.py` + `SpriteMouthMedia.tsx`）**：离线预处理生成便携 v1 口型包（`manifest.json <= 2 MB` + `mouth-closed/half/open.png`，支持最长 12s / 720 帧 / 60fps 逐帧 6 元素仿射矩阵、`sourceFingerprint` SHA-256 绑定与用户微调 `correction`），经 `/api/characters/sprites/mouth/profile` 加载；播放时通过 `requestVideoFrameCallback`（回退 `video.currentTime`）同步帧并结合 65ms 迟滞平滑切换嘴型补丁。
2. **动态模型口型、多嘴型 Viseme 与说话头部微动（`TalkingHeadMotion`）**：`routeAvatarVoice(name, level)` 驱动 `session.setSpeechLevel?.(value)` 及受 `capabilities.mouth` 门控的 `session.setMouthOpen(value)`；同时 `voiceAnalyser.ts` 复用已挂载的 `AnalyserNode` 基于 F1/F2 语音共振峰频带估算 5 元音权重（`aa / ih / ou / ee / oh`），经 `routeAvatarMouthVisemes()` 分发至支持 `session.setMouthVisemes?.()` 的动态适配器（VRM / MMD / Live2D），无多嘴型绑定或用户自定义单嘴型时自动平滑回退至标量 `setMouthOpen`。语音结束或停止时自动归零口型/元音并归位头部姿态。

### 4.2 过渡视频端点校准（`core/sprite/transition_presentation.py` + `transitionPresentation.ts`）

- **后端测量**：计算起止立绘与过渡视频首尾帧的 RGBA 前景包围盒（`alpha >= 128`）与 Rec.709 亮度均值（`alpha >= 240`），支持 `av`（`libvpx-vp9` 透明通道）解码，按 `(path, mtime_ns, size)` 缓存（LRU 256）。
- **前端插值**：`TransitionMedia` 在播放预生成过渡视频时，沿 `progress ∈ [0, 1]` 线性插值 `from -> first` 与 `to -> last` 偏差（含水平透明裁剪补偿 `HorizontalTrimFrame`），安全钳制缩放 `[0.88, 1.12]`、偏移 `[-0.08, 0.08]` 与亮度 `[0.85, 1.18]`；缺失过渡边或开启 `prefers-reduced-motion` 时平滑退回 160ms 透明度淡入淡出。

### 4.3 `.char` / `.cha` 打包与角色卡契约（`core/packaging/`）

- **透传无损导出（`character_package_export.py`）**：直接序列化 `Character.model_dump(mode="json", exclude=RESERVED_CHARACTER_PACKAGE_FIELDS)`（排除 `{"id", "display_name", "is_builtin", "pinned", "undeletable", "avatar_state_history"}`），确保新增角色字段自动完整往返。归档内包含 `character.yaml`、`manifest.json`、`models/`、`sprites/<prefix>/`（跳过未提交 `.pending-import` 批次）、`speech/<prefix>/`、`mouth-sync/`、`transitions/`（经指纹校验）、`avatars/<kind>/`（经适配器依赖闭包收集）与 `voice_references`。
- **安全导入与索引重建（`character_package_import.py`）**：使用 `tempfile.TemporaryDirectory()` + `safe_extract_zip()` 防路径穿越，验证全部口型包、过渡视频、参考音频与模型依赖，自动处理重名与前缀冲突，签发全新 UUID `id` 并**由宿主重新生成 `.dependencies.json`**（绝不信任外部包内索引）。
- **第三方角色卡兼容**：另通过 `core/packaging/character_card_import.py` 支持 SillyTavern CCv2 / CCv3 PNG、JSON 与 `.charx` 归档及内嵌 `character_book` 世界书导入。

---

## 5. 必须复用的既有抽象 & 常见反模式（Do / Don't）

### 必须复用（Do）

- **获取角色当前形象资源**：后端用 `config/sprites/assets.py:get_character_assets()`，前端用 `entities/character/assets.ts`。
- **接入新形象格式**：实现 `sdk/adapters/avatar.py:ModelAssetAdapter` 并注册至 `core/media/avatar/registry.py`（或插件 `register_avatar_format`）；前端新增 `modules/character-visual/adapters/<fmt>/format.ts` 由 `app/avatarFormats.ts` 自动发现。
- **渲染与口型驱动**：外部组件一律仅从 `frontend/src/modules/character-visual`（`index.ts`）导入 `CharacterVisual` 与 `routeAvatarVoice`。
- **扩展 `.char` 导入导出**：在 `core/packaging/character_package_*.py` 维护，不绕回 `tools/file_util.py`。

### 常见反模式（Don't）

- **不要**在 `Character` 模型上为单个形象格式新增专用顶层字段，或把 `Sprite.path` 改回触发磁盘 `os.stat` 的 `pydantic.FilePath`。
- **不要**在 `adapters/*/format.ts` 描述符中顶层静态 `import` Three.js / Babylon.js / Cubism 运行时（会被 `characterVisualBoundaries.test.ts` 拦截）。
- **不要**通过放宽 `/api/media` 扩展名来直接提供 `.moc3`/`.pmx`/`.vrm`/`.vmd` 二进制文件，必须走 `/api/avatar/file` 与 `.dependencies.json` 授权。
- **不要**在导入外部 `.char` 包时直接信任包内自带的 `.dependencies.json`。

---

## 6. 相关文档

- [多形态人物形象实现方案与操作参考](CHARACTER_AVATAR_IMPLEMENTATION_PLAN_zh-CN.md)
- [Live2D 集成说明](LIVE2D_INTEGRATION_zh-CN.md) · [MMD / PMX 支持](MMD_INTEGRATION_zh-CN.md) · [VRM / VRMA 本地接入](VRM_INTEGRATION_zh-CN.md) · [MP4 动态立绘与过渡说明](MP4_MEDIA_zh-CN.md)
- [统一存储架构规范](../architecture/STORAGE_ARCHITECTURE_PLAN_zh-CN.md)
- [前端与跨端 Platform Adapter 架构](../architecture/FRONTEND_ARCHITECTURE_zh-CN.md)
