# 安卓内嵌 Python —— 聊天运行时集成设计（zh-CN）

> 目标：把桌面版的三线程聊天运行时（`LLMWorker` → `DialogMediaWorker` →
> `HeadlessSinkNode`）以纯 Python 依赖（`requirements-runtime-mobile-ai.txt`）
> 内嵌进安卓 APK，事件流与桌面逐条一致。

## 1. 结论与方案选型

- **嵌入机制**：**Chaquopy**（Gradle 插件）。它把 `libpython.so` 按 ABI 打进
  APK，并在构建期用 pip 解析/下载纯 Python 依赖；`sqlite3` 是它内置的 stdlib
  扩展，直接可用。
- **进程模型**：**进程内**（无子进程）。CPython 在 app 进程内运行，通过
  Chaquopy 的 JNI/PyObject 桥启动三线程工作流；不复用桌面的
  `spawn(frontend_bridge.py)` + localhost HTTP 模型。
- **前端**：Tauri v2 Android 的 **WebView** 跑现有 React（`frontend/`）。
  Python 侧只产出 `PresentationMessage` 数据事件，渲染/动画/切场仍由 React
  负责（复用桌面前端 renderer）。
- **依赖**：只用 `mobile-ai` profile 的纯 Python 集（无 numpy/onnxruntime/
  huggingface/tiktoken/pygame）；存储用 `SqliteSessionStore` +
  `NoopMemoryRepository`（numpy-free）。

## 2. 目标架构

```text
React (WebView)
   │  Tauri invoke / events
   ▼
Tauri Rust core (cdylib, aarch64-linux-android ...)
   │  JNI
   ▼
Kotlin/Java 宿主 (MainActivity)
   │  Chaquopy `Python` 实例（进程内 CPython）
   ▼
application.runtime.workflow 跑 headless.yaml
   LLMWorker ──dialog──▶ DialogMediaWorker ──presentation──▶ HeadlessSinkNode
                                                              │
                                     PresentationMessage 事件 ──▶ WebView renderer
                                     audio_path ──▶ Android MediaPlayer/AudioTrack
```

## 3. 关键决策点

### 3.1 谁启动 Python
由 **Kotlin 层（Chaquopy）** 启动并持有 `Python` 实例，Rust core 通过 JNI
回调 Kotlin；或反之由 Rust core 经 JNI 调 Chaquopy。推荐前者：Chaquopy 的
线程模型（`PyObject` 需在主线程或显式线程上操作）更适合由 Kotlin 编排，Rust
只做「启动/停止/收发事件」的窄接口。

### 3.2 事件桥（PresentationMessage → WebView）
复用桌面 `HeadlessSinkNode`，把它的「打印」替换成「经 JNI/事件上抛」：
- 每条 `PresentationMessage`（`name`/`text`/`asset_id`/`transition`/`motion`/
  `effect`/`audio_path`）序列化成 JSON，经 Tauri event 发给 WebView；
- React 侧用桌面已有的 renderer 渲染背景/立绘/动作/切场。

### 3.3 音频
`DialogMediaWorker` 只做 TTS 调度 + 产出 `audio_path` 文件；播放交给安卓
`MediaPlayer`/`AudioTrack`（`PresentationWorker`/pygame 不参与）。TTS 后端
只启用 **HTTP-only** 适配器（`cosyvoice`/`index_tts`/`local_http`），禁用
`server_process`（subprocess）。

### 3.4 存储
`SqliteSessionStore(db_path, memory_repo=NoopMemoryRepository())`，db 路径指向
app 私有目录（`context.getFilesDir()`）。WAL 在内部存储可用；无 FTS5/向量。

### 3.5 视觉（可后续）
`LLMWorker` 已懒加载 `ChatVisionService`；无图时不 import。若要发图，把
`PreparedChatInput` 下沉到纯的 `ai/vision/message_content` 后，走
「远端视觉模型 API」而非本地 moondream/torch。

## 4. 实施阶段（按依赖顺序）

1. **基线 APK**：`tauri android init` + `tauri android build`，只出 WebView 壳
   （React，无 Python），验证 NDK/SDK/Gradle 工具链。
2. **Chaquopy 集成**：`gen/android` 的 Gradle 加 Chaquopy 插件；声明
   `mobile-ai` 纯 Python 依赖；`import application.runtime.workflow` 冒烟通过。
3. **进程内桥**：Kotlin 启动 headless 三线程；`HeadlessSinkNode` 事件上抛到
   WebView；音频接 MediaPlayer。
4. **端到端**：真实对话（LLM 流式 / 旁白 / TTS / 背景立绘切换）在安卓上跑通，
   事件与桌面对比。

## 5. 风险与未知

- Chaquopy 的 CPython 版本与 `mobile-ai` 各包的 wheel 兼容性（纯 Python 包
  一般 OK；`opencc-python-reimplemented` 是纯 Python，`pydantic` 有纯 Python
  wheel）。
- `mcp`/`httpx` 等传输层在安卓的联网权限/代理行为。
- Chaquopy 的 sqlite 是否开启 FTS5（本方案不用 FTS5，故无影响）。
- 进程内 Python 的 GIL 与 WebView 主线程的调度。

## 6. 需手动测试（Manual Testing）

- 基线 APK 在真机/模拟器安装并打开 WebView 首页。
- 进程内 Python 启动日志、三线程事件顺序与桌面一致。
- TTS 音频在安卓扬声器播放、背景/立绘动画无卡顿。
- 断网/弱网下 LLM 请求的错误提示与桌面一致。
