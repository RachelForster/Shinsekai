# 安卓内嵌 Python —— 聊天运行时集成架构（zh-CN）

> **状态**：生效（现行 Android `arm64-v8a` APK 内嵌 Python 3.13 架构基准；已完成全阶段落地并接入 CI 自动发布）
> **对应源码目录**：`mobile_bridge.py`、`sdk/desktop_only.py`、`frontend_bridge_core/{mobile_server.py,transport/in_process_chat.py}`、`frontend/src-tauri/src/lib.rs`（`#[cfg(mobile)]`）、`frontend/src-tauri/android/`、`frontend/src-tauri/tauri.android.conf.json`、`scripts/build_android_wheels.py`、`scripts/android/`、`requirements-runtime-mobile-ai.txt`、`.github/workflows/android-release.yml`
> **单一事实源（SSOT）**：
> - 移动端运行时边界与禁止原生依赖清单：`sdk/desktop_only.py`、`test/unit/architecture/test_mobile_boundary.py`
> - 移动端 Python 依赖集合：`requirements-runtime-mobile-ai.txt`（同步登记于 `frontend/src-tauri/runtime_manifest.json` 的 `mobile-ai` Profile）
> - Android Gradle / Chaquopy 覆写层：`frontend/src-tauri/android/` + `frontend/scripts/prepare-android-project.mjs`
> **关联架构守卫测试**：
> - `test/unit/architecture/test_mobile_boundary.py`（32 个核心文件传递导入闭包零触达桌面原生依赖）
> - `test/unit/frontend_bridge_core/test_mobile_embedded_bridge.py`
> - `test/unit/application/chat/test_mobile_no_numpy_chat.py`
> - `scripts/android/verify_apk.py`

---

## 1. 核心职责与非目标（Non-goals）

### 核心职责

1. **进程内复用完整 Python 聊天运行时与 Bridge 协议**：通过 **Tauri v2 + Chaquopy 17.0.0（内置 CPython 3.13）** 在 Android 进程内启动环回 HTTP/WebSocket Bridge（`mobile_server.py`），并将聊天会话改为守护线程运行（`in_process_chat.py`），让移动端 React 前端无需另写 JNI 事件桥即可直接复用桌面版 `createHttpPlatform` 与完整舞台演出能力。
2. **与 Iroh P2P 远程伴聊无缝共存**：当用户在移动端切换为 `remote-pc`（Iroh P2P 或局域网连接 PC）时，前端 `getPlatform()` 自动优先路由至 P2P 环回代理，而不破坏本地内嵌 Python 环境。
3. **无重型桌面依赖的构建与 CI 验签**：严格隔离 `numpy`、`onnxruntime`、`torch`、`tiktoken`、`pygame`、桌面插件平台与本地 TTS 子进程，并通过 `maturin` + Android NDK 交叉编译 `pydantic-core` 与 `jiter` arm64 wheel 打入 APK。

### 非目标（Non-goals）

- **不采用早期规划中的 JNI `HeadlessSinkNode` + Android `MediaPlayer` 方案**：实际落地已收敛为进程内环回 HTTP/WS Bridge + WebView `FrontendVoicePlaybackBackend`（`HeadlessSinkNode` 仅保留给 `mobile_bridge.smoke()` 冒烟测试）。
- **不在移动端运行本地重型 AI 推理或用户插件**：禁用本地向量记忆引擎（退回 `NoopMemoryRepository`）、禁用 `plugin_system` 插件加载、禁用本地 TTS 子进程服务（`gpt-sovits`/`genie-tts`/`index-tts`/`qwen3-tts-gguf` 等）与本地 ASR/屏幕感知。

---

## 2. 现行进程内架构与数据流

```mermaid
flowchart TD
    MainAct["Kotlin MainActivity.onCreate()\nChaquopy Python.start() -> mobile_bridge.start_bridge_server(filesDir)"]
    Env["Os.setenv(SHINSEKAI_MOBILE_BRIDGE_PORT / TOKEN)"]
    Rust["Tauri Rust (#[cfg(mobile)])\nresolve_mobile_initial_url() + 5 个 p2p_mobile_* 命令"]
    WebView["Android WebView (React Frontend)\n?shinsekai_bridge=http://127.0.0.1:{port}&token=..."]
    Bridge["frontend_bridge_core/mobile_server.py\nBridgeThreadingHTTPServer(127.0.0.1:0) + ChatStreamService"]
    ChatThread["transport/in_process_chat.py (守护线程 shinsekai-mobile-chat)\nStreamingChatSession -> LLMWorker -> DialogMediaWorker -> PresentationWorker"]
    Store["SqliteSessionStore (Chaquopy stdlib sqlite3)\n+ NoopMemoryRepository (零 numpy)"]
    KotlinExtra["Kotlin 原生增强\nShinsekaiAndroidBridge / FloatingCompanionService / P2pKeepaliveService"]

    MainAct --> Bridge
    MainAct --> Env --> Rust --> WebView
    WebView <-- "HTTP + Viewer WS (createHttpPlatform)" --> Bridge
    Bridge -- "spawn_in_process_chat" --> ChatThread
    ChatThread --> Store
    WebView -. "window.ShinsekaiAndroid" .-> KotlinExtra
```

---

## 3. 关键落地实现明细

| 维度 | 现行实现与关键文件 |
| --- | --- |
| **Python 入口与环境变量** | `mobile_bridge.py` 导出 `configure_mobile_env`（设置 `SHINSEKAI_RUNTIME_TARGET="mobile"`、`SHINSEKAI_SOURCE_ROOT`、`SHINSEKAI_PROJECT_ROOT`）、`start_bridge_server`、`get_bridge_info`、`stop_bridge_server` 与 `smoke`。 |
| **进程内 Bridge 与聊天线程** | `frontend_bridge_core/mobile_server.py` 绑定随机环回端口与 32 字节随机令牌，跳过插件加载与默认 Agent 启动，通过 `configure_chat_launcher(spawn=spawn_in_process_chat, stop_child=stop_in_process_chat)` 将子进程替换为守护线程 `InProcessChatHandle`（伪 PID `>= 100000`）。 |
| **音频与 TTS 边界** | 语音播放统一走 WebView 侧 `FrontendVoicePlaybackBackend`（后端 `pygame` 回退已在 #663/#664 移除）。`ai/tts/registry.py` 在移动端仅暴露 **8 个 HTTP/云端 TTS 适配器**：`openai-tts`、`siliconflow-tts`、`qwen-tts`、`minimax-tts`、`fish-audio-cloud`、`elevenlabs-tts`、`cosyvoice`、`kaggle-gpt-sovits`（明确排除 `gpt-sovits`、`genie-tts`、`index-tts`、`qwen3-tts-gguf`、`fish-audio-gguf`/`local`/`s2-pro`）。 |
| **存储与视觉边界** | 复用 Chaquopy 内置标准库 `sqlite3` 运行 `SqliteSessionStore` + `AppStores`，默认注入 `NoopMemoryRepository`（零 `numpy`/FTS5 向量依赖）。纯文本聊天走零原生依赖的 `ai/vision/prepared_input.py:prepare_text_chat_input`（桌面 `ai/vision/service.py` 标为 `__desktop_only__ = True`）；`CompactManager` 懒导入 `tiktoken` 并自动回退至 `len(text) / 1.5`。 |
| **Android 依赖与交叉编译** | `requirements-runtime-mobile-ai.txt` 仅含 10 个纯 Python 依赖（`pyyaml`、`pydantic`、`requests`、`openai`、`socksio`、`opencc-python-reimplemented`、`google-genai`、`anthropic`、`packaging`、`filelock`，不含 `mcp`）；`scripts/build_android_wheels.py` 使用 `maturin` + Android NDK `27.2.12479018` 交叉编译 `pydantic-core==2.27.1` 与 `jiter==0.15.0` 的 `android_24_arm64_v8a`（Python 3.13）原生 wheel。 |
| **Gradle 覆写与 APK CI** | `frontend/scripts/prepare-android-project.mjs` 初始化并将受管 `frontend/src-tauri/android/` 覆写到 gitignore 的 `gen/android/`；`app/build.gradle.kts`（`compileSdk/targetSdk=36`、`minSdk=24`）通过 `stageMobilePythonSources` 打包源码与精简资产；`.github/workflows/android-release.yml` 自动构建 16KB 页对齐 `arm64-v8a` APK 并由 `scripts/android/verify_apk.py` 校验 `.so`、`app.imy` 与 `apksigner` 签名。 |
| **Kotlin 原生扩展** | `MainActivity.kt` 提供 `ShinsekaiAndroidBridge` JS 桥、系统悬浮小桌宠（`FloatingCompanionService` / `FloatingDockController` / `FloatingBubbleView`）、P2P 前台保活服务（`P2pKeepaliveService`）、渲染崩溃自愈（`RendererGuardWebViewClient`）及软键盘高度事件监听。 |

---

## 4. 必须复用的既有抽象 & 常见反模式（Do / Don't）

### 必须复用（Do）

- **判断当前是否为移动端运行时**：使用 `sdk/desktop_only.py` 的 `is_mobile()` / `is_desktop()`；标记桌面专属模块在文件顶部声明 `__desktop_only__ = True` 并配合 `@desktop_only`。
- **更新移动端 Python 源码或依赖**：同步维护 `requirements-runtime-mobile-ai.txt`、`frontend/src-tauri/android/app/build.gradle.kts` 的 `stageMobilePythonSources` 与 `test/unit/architecture/test_mobile_boundary.py` 的 `MOBILE_CORE_FILES`。
- **调整前端移动端能力可见性**：使用 `frontend/src/shared/platform/runtimeTarget.ts:isDesktopOnlyFeaturesHidden()`（区分本地移动端与远程 PC 模式，不影响 `createHttpPlatform` 传输路由）。

### 常见反模式（Don't）

- **不要**在 `MOBILE_CORE_FILES` 覆盖的任何模块顶层静态 `import` 16 个禁止原生包（`numpy`、`onnxruntime`、`torch`、`tiktoken`、`cv2`、`av`、`pygame`、`sherpa_onnx`、`vosk`、`fastembed`、`mem0`、`pandas`、`pyaudio`、`transformers`、`PySide6`、`PyQt5`）或 5 个 `__desktop_only__` 模块（`test_mobile_boundary.py` 会沿传递导入闭包直接失败）。
- **不要**在 Android 本地模式下绕过 `mobile_server.py` 另起子进程（Android 应用沙箱不适合长期派生多份 CPython 进程）。
- **不要**把 `index-tts` 或任何基于 `server_process` 的本地 TTS 加入移动端适配器白名单。

---

## 5. 相关文档

- [全局系统架构总览](../architecture/SYSTEM_ARCHITECTURE_OVERVIEW_zh-CN.md)
- [Bridge 传输层、桌面壳与远程访问设计](../architecture/BRIDGE_DESKTOP_AND_REMOTE_ACCESS_zh-CN.md)
- [聊天运行时与 DAG 工作流架构](../chat/CHAT_RUNTIME_AND_WORKFLOW_zh-CN.md)
- [三线程聊天运行时前期审计（历史归档）](ANDROID_CHAT_RUNTIME_WORKER_AUDIT_zh-CN.md) · [AI 核心边界前期审计（历史归档）](ANDROID_EMBEDDED_PYTHON_BOUNDARY_AUDIT_zh-CN.md)
- [发布流程说明（含 Android APK 构建）](../releases/RELEASE_PROCESS_zh-CN.md)
