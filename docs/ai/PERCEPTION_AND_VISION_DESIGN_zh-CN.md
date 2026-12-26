# 实时屏幕感知与视觉管线设计

> **状态**：生效（现行设计基准）
> **对应源码目录**：`ai/perception/`、`core/perception/`（`cache/`、`scenes/*.yaml`、`strategies/`）、`application/perception/`（含 `privacy/`）、`application/chat/capabilities/perception.py`、`ai/vision/`、`sdk/perception.py`、`tools/perception_{local_server,screen_ocr,subtitles,server_io}.py`、`frontend_bridge_core/routes/perception_routes.py`
> **单一事实源（SSOT）**：
> - 视觉 Provider 规格与默认跟随 LLM 规则：`config/specs/vision.py`、`config/providers/vision.py`
> - 感知默认参数与边界：`config/models/api_settings.py` + `config/providers/perception.py` → `frontend/src/shared/config/perceptionDefaults.ts`
> - 7 类场景策略配置：`core/perception/scenes/*.yaml`
> **关联架构守卫测试**：
> - `test/unit/architecture/test_perception_config_contract.py`
> - `test/unit/architecture/test_import_boundaries.py`
> - `test/unit/architecture/test_chat_runtime_boundaries.py`
> - `test/unit/architecture/test_mobile_boundary.py`（`ai/vision/service.py` 标为 `__desktop_only__ = True`，移动端纯文本走 `ai/vision/prepared_input.py`）
> - `test/unit/ai/perception/`、`test/unit/core/perception/`、`test/unit/application/perception/`

---

## 1. 核心职责与非目标（Non-goals）

### 核心职责

1. **双管线视觉分工**：
   - **聊天附件视觉（`ai/vision/`）**：处理用户单次附带的图片/文件输入——主 LLM 支持原生视觉时直传 `local_image` 多模态块，否则自动走“默认跟随主 LLM (`vision_provider="auto"`) → 插件视觉回退 → 本地 Moondream”回退链。
   - **实时屏幕感知与视频通话（`ai/perception/` + `core/perception/` + `application/perception/` + `tools/perception_*.py`）**：面向陪玩、追番、阅读、网课与视频通话 7 类实时场景，融合本地 `Qwen3-VL-2B-Instruct GGUF + llama.cpp`、RapidOCR 字幕/整页分离识别、Windows 选区光标探测、云端双阶段情景摘要与流式微反应（Early Reflex），并按场景动态调节主动发言节奏。
2. **硬性隐私护栏（`application/perception/privacy/`）**：在帧进入 OCR/VLM 前强制过滤排除窗口或遮黑敏感区域，日志仅输出每进程随机密钥的 HMAC 指纹，绝不落盘屏幕明文。
3. **跨进程防死锁与严格节流**：隔离 Windows `hStdin`/DLL 初始化死锁、分离 VLM/OCR 推理锁、使用单槽最新帧覆写与 epoch 围栏确保高负载下不积压、不卡死。

### 非目标（Non-goals）

- **`core/perception/` 不直接调用 LLM、网络或 `ai/` 模块**：保持纯状态机、策略决策与缓存归约；RP 提示词渲染经注入的 `sdk.lang.Translator` / 渲染回调完成。
- **插件推送的屏幕帧不得伪装为本机桌面共享**：`perception_routes.py:stamp_share_locality()` 强制将插件帧标为 `localDesktop=False`，使其在启用隐私排除列表时无法绕过校验。
- **屏幕感知不绕过 `ChatTurnService` 强行插话**：主动发言必须经 `PerceptionGatekeeper` 裁决后通过 `ChatTurnService.schedule_turn(source="perception", priority=PERCEPTION, ttl_seconds=20)` 走三级准入。

---

## 2. 总体架构与双层缓存/策略管线

```mermaid
flowchart LR
    subgraph IN["多源采集与隐私护栏"]
        Share["前端屏幕共享 / 摄像头\n插件 sdk/perception.py"]
        Priv["FramePrivacyGuard\n排除窗口拦截 / 单屏黑块遮罩"]
        Cursor["ScopedCursorProbe (Windows UIA)\nTOCTOU 前后复核"]
    end

    subgraph T0["Tier-0 高频缓冲"]
        Raw["PerceptionRawBuffer\n单槽最新帧 / 状态深合并 / 64条事件环"]
    end

    subgraph LOCAL["本地推理服务 (tools/perception_local_server.py)"]
        Gguf["Qwen3-VL-2B GGUF (llama-server)\n5字段 slim_2b_gguf / SSE Early Reflex"]
        Ocr["RapidOCR (ScreenOcr, 1280px)\nauto 区分 subtitle vs full-page"]
    end

    subgraph T1["Tier-1 记忆缓存 & S1-S7 策略 (core/perception/)"]
        Cache["RPInputCache\nVisualTrack / SubtitleTrack / EpisodeArchive"]
        Strat["PerceptionStrategyRuntime\n7类 YAML 场景 x S1~S7 策略"]
        Gate["PerceptionGatekeeper\n说话节奏 / 未回应退避 / 忙碌门控"]
    end

    subgraph CLOUD["云端增强与聊天注入"]
        Sum["cloud_summary.py\n双阶段分槽纪要 + 自适应 guidance"]
        TReflex["text_reflex_worker.py\n纯文本微反应气泡"]
        Chat["PerceptionAutoHooks (priority=100)\n冻结 Turn Snapshot -> BEFORE_CHAT / 主动回合"]
    end

    Share --> Priv --> Raw
    Cursor --> Raw
    Raw --> Gguf --> Cache
    Raw --> Ocr --> Cache
    Cache --> Strat --> Gate
    Cache --> Sum --> Cache
    Cache --> TReflex
    Gate -- "speak" --> Chat
    Cache -- "take_turn_context" --> Chat
```

---

## 3. S1–S7 开闭策略体系与 7 类场景配置（`core/perception/`）

`StrategyRegistry` 与 `SceneProfileRegistry` 自动发现 `core/perception/scenes/*.yaml` 并装配 **7 个策略槽位共 27 个内置策略**，通过优先级与迟滞防抖动态切换场景：

| 场景 YAML（按优先级降序） | 优先级 | 关键策略特征 |
| --- | --- | --- |
| `camera_call.yaml` | `100` | 非手动可选，开启视频通话时抢占手动钉选（退出时清除迟滞）；关闭 OCR 与游戏遥测；使用 `camera_presence_checkin`。 |
| `knowledge_video.yaml` | `80` | 文本主导（提高 VLM 帧差阈值至 `0.20–0.25`、切页触发全页 OCR）；240s 长窗口、`keep_visual_slot_in_summary=False`、知识点停顿触发发言。 |
| `gaming.yaml` | `75` | 接收游戏状态/事件遥测；45s 短动作窗；结合 `POST_COMBAT_BREATHER_WINDOW_SEC=14s` 在战斗喘息期插话。 |
| `reading_work.yaml` | `70` | 按需快照（`on_demand_snapshot` 仅在切页或用户提问时调 VLM）；180s 窗、高亮选区立即响应（`highlight_immediate`）。 |
| `story_media.yaml` | `60` | 均衡媒体摄取、90s 剧情窗、剧情伴看提示渲染（`story_companion`）。 |
| `idle.yaml` | `50` | 非手动可选，静态画面 `>= 25s` 自动降噪防打扰。 |
| `casual_media.yaml` | `40` | `default_fallback: true` 兜底默认场景。 |

- **7 大策略槽位**：`S1 mode_resolution`（手动/启发式/云端协同）、`S2 ingestion`（帧差与 OCR 调度）、`S3 vlm_perception`（2B 精简 5 字段 JSON / 全量 7 字段 / 按需快照）、`S4 memory`（窗口时长与视觉槽保留策略）、`S5 freshness`（用户即刻追问触发 `<=1.2s` 同步抓帧）、`S6 proactive`（组合策略优先级 `speak > bubble_only > none`，含未回应次数指数退避与对话热络期加速）、`S7 context_render`（倒金字塔 / 笔记 / 剧情 / 摄像头 4 种上下文布局）。

---

## 4. 本地推理、字幕/整页分离 OCR 与预检机制

### 4.1 预检与本地服务管理（`setup_probe.py` & `server_launcher.py`）

- **默认便携栈（`config/providers/perception.py`）**：默认启用 `perception_use_gguf=True`，使用 `Qwen/Qwen3-VL-2B-Instruct-GGUF:Q4_K_M` + `mmproj-Qwen3VL-2B-Instruct-F16.gguf` + `llama-server`（优先查 `data/models/perception-gguf`，兼容旧目录 `data/cache/perception-gguf`），默认分辨率上限 `DEFAULT_FRAME_MAX_SIDE = 1280`（自旧版 512 经 `vision_config_version=2` 迁移），确保小字与网页正文清晰可读。
- **预检探针（`inspect_perception_setup` / `run_perception_setup_probe`）**：移动端直接返回 `remote_only`；桌面端自动发现内置/Conda Python 环境、核验 GGUF 资产或 HuggingFace 缓存与依赖完整性，并在启动屏幕共享前供前端 `screen-share-preflight` 弹窗展示就绪状态。
- **预检弹窗（`useScreenSharePreflight`，屏幕共享与视频通话共用）**：检测中只能取消，已装好但未运行的本机服务由检测流程自动启动；检测 6s 未返回即进入 `check_timeout`。启动中、待安装、仅远程与出错（含超时）时可以不等服务直接继续；从超时状态继续时会再查一次，并补启动未运行的本机服务。
- **本地服务生命周期（`PerceptionLocalServerManager`）**：仅允许 `localhost` 端点，支持复用已有外部服务（`external_running`）、拉起 `tools/perception_local_server.py --stop-on-stdin-eof` 纳入 `ProcessRegistry`、120s 启动探活（含 512×288 GPU Shader 与 RapidOCR 预热）及 `perception_use_gguf` 切换热重启。

### 4.2 RapidOCR 字幕 vs 整页消歧（`tools/perception_{screen_ocr,subtitles}.py`）

- `ScreenOcr` 运行 CPU `rapidocr_onnxruntime.RapidOCR`（`read_budget_sec=3.5s`、`page_text_max_chars=1200`），先全帧检测再逐行识别以规避批处理 padding 拖慢。
- **`auto` 模式自动分流**：通过 `is_text_page(boxes)`（`>=12` 行且宽/高 `>=1.5`，左对齐分栏误差 `<=1.5%`、每栏 `>=4` 行且对齐比例 `>=50%`）区分：
  - **整页文档（`full` → `source="page"`）**：按最宽文本框优先读取并裁至 1200 字，在 `SubtitleTrack` 中占据单槽最新覆盖位（Jaccard 相似度 `0.5`/`0.75` 去重），**绝不混入字幕气泡、场景投票或 VLM 字幕提示**；
  - **视频字幕（`bottom` → `source="subtitle"`）**：限定底部字幕区（`x ∈ [0.18, 0.80]`、`y ∈ [0.54, 0.96]`）、过滤播放器 UI 杂字、按 `2.4×` 行高聚类（`<=360` 字）并合并 4.5s 内逐字打字机扩展；
  - **光标选区（`cursor` / `highlight`）**：在 `SubtitleTrack` 中优先级 `highlight (3) > subtitle (2) > cursor/page (1)`。

---

## 5. 隐私策略、节流与防死锁设计

### 5.1 多层隐私防线（`application/perception/privacy/`）

1. **排除窗口防护（`FramePrivacyGuard`）**：匹配进程名（`.exe` 忽略大小写）或 `>=2` 字符窗口标题子串。共享目标本身被排除、非本机无法核验窗口、或多屏/标签页共享存在打开的排除窗口时直接**丢帧**；单屏全屏共享时对排除窗口矩形（含 `2.0s` 记忆余量与 `16px` 边距，校验纵横比误差 `<=0.02`）经 `frame_masking.black_out()` 涂黑后再送推理。
2. **受控光标探测（`ScopedCursorProbe`）**：默认关闭（`perception_cursor_reading_enabled=False`）；仅限 Windows，执行 UIA 文本读取与 ROI 截屏**前后两次复核**前景与鼠标窗口句柄（防 TOCTOU 窗口切换泄露），拒绝与排除或上层遮挡窗口重叠。
3. **日志零明文（`log_redaction.py`）**：所有 OCR/摘要/反应文本在日志中统一以 `text_fingerprint()` 输出 `len=N tag=<8-hex HMAC>`。

### 5.2 节流与防死锁机制

- **四重节流**：
  1. `PerceptionRawBuffer` 单槽覆盖防帧积压，且 `effective_vlm_interval_sec = max(cfg.interval_sec, strat.min_vlm_interval_sec)`；
  2. OCR 线程按实际耗时自适应退让：`pace = max(cfg.ocr_interval_sec, min(6.0, last_cost * 2.0))`；
  3. `ReflexPolicy` 限制反应冷却、30s 省略号与 45s 模糊去重（`SequenceMatcher >= 0.82`）、4s 同立绘抑制与字幕复读拦截；云端 `text_reflex` 与 `cloud_summary` 均为单并发（`inflight` / `is_alive()`）；
  4. `_analysis_epoch`、`_screen_generation`、`_cursor_generation`、`_ocr_scope_revision`、`_visual_frame_revision` 世代围栏丢弃过期的在途推理结果。
- **防死锁设计（关键红线）**：
  - **Windows `hStdin` / DLL 初始化死锁防护（`tools/perception_server_io.py`）**：父进程断连看门狗在 Windows 上使用非阻塞 `GetFileType` + `PeekNamedPipe` 轮询，严禁使用阻塞式 `ReadFile`/`os.read`（后者会持有内核 `FILE_OBJECT` 锁，与 RapidOCR 加载 `numpy`/OpenBLAS 的 DLL 初始化发生死锁）；POSIX 使用 `select.select`。
  - **锁边界铁律**：`PerceptionCoordinator` 严禁持 `coord._lock` 跨网络/VLM/OCR/UIA/云端/涂黑 I/O；`run_decision_loop` 必须在 `finally:` 中推进 `_processed_revision` 并 `notify_all()` 唤醒 `Condition`，保证 `ensure_coordinator_turn_freshness()` 永不永久阻塞；本地 HTTP 服务分离 `infer_lock` 与 `ocr_lock`。

---

## 6. 聊天附件视觉与默认跟随 LLM（`ai/vision/`）

- **默认跟随主 LLM（`ApiConfig.vision_provider = "auto"`）**：`config/providers/vision.py:resolve_vision_provider()` 将 `auto` 自动映射至当前 `llm_provider` 对应的 `VISION_PROVIDER_SPECS` 规格（继承同一 API Key、Base URL 与模型，除非显式覆写 `vision_model`）；若当前 LLM 无对应视觉规格，依次降级至最高优先级的插件回退（`VisionFallbackContribution`）与可选本地 Moondream 插件。
- **多模态与移动端边界**：主 LLM 声明 `supports_native_vision=True` 时，由 `ChatVisionService.prepare()` 直接封装 `local_image` 块经 `message_content.py` 转换为 OpenAI / Anthropic 格式；文本型模型则调用 `VisionManager.describe()` 转为文字描述（自动通过 `CloudVisionAdapter` 计入用量计量）。纯文本回合由零原生依赖的 `ai/vision/prepared_input.py` 处理，保障 Android 内嵌 Python 安全导入。

---

## 7. 必须复用的既有抽象 & 常见反模式（Do / Don't）

### 必须复用（Do）

- **新增场景或微调感知行为**：在 `core/perception/scenes/*.yaml` 与 `core/perception/strategies/` 组合现有 S1–S7 策略，不要在 `coordinator.py` 堆叠场景 `if/else`。
- **调整视觉 Provider 或感知默认阈值**：只修改 `config/specs/vision.py` 与 `config/models/api_settings.py`，并同步运行 `python -m config.specs.sync` 与 `python -m config.models.sync`。
- **插件推送外部游戏/应用状态**：通过 `sdk/perception.py:PerceptionController`（`push_state`/`push_event`/`push_frame`），不要私建 HTTP 端点或绕过隐私标记。
- **本地服务子进程通信看门狗**：复用 `tools/perception_server_io.py:start_stdin_eof_watchdog()`。

### 常见反模式（Don't）

- **不要**在 Windows 子进程看门狗线程中调用阻塞 `sys.stdin.read()`（会与 RapidOCR/OpenBLAS 触发已知 DLL 死锁）。
- **不要**持 `coord._lock` 执行任何网络、OCR、UIA 或图像遮罩操作。
- **不要**在日志中打印原始屏幕 OCR 文字、摘要或反应台词（必须用 `log_redaction.py:text_fingerprint()`）。
- **不要**把整页 OCR 文本（`source="page"`）混入字幕气泡或 VLM 字幕区上下文。
- **不要**在前端感知文件中硬编码与 `ApiConfig` 漂移的阈值字面量（会被 `test_perception_config_contract.py` 拦截）。

---

## 8. 相关文档

- [长期记忆与知识库架构设计](MEMORY_AND_KNOWLEDGE_ARCHITECTURE_zh-CN.md)
- [语音（TTS / ASR）与本地模型资产管理](SPEECH_AND_MODEL_ASSETS_zh-CN.md)
- [聊天运行时与 DAG 工作流架构](../chat/CHAT_RUNTIME_AND_WORKFLOW_zh-CN.md)
- [配置模型、Provider 规格与适配器注册体系](../architecture/CONFIG_AND_PROVIDER_SPECS_zh-CN.md)
