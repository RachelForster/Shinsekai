# 语音（TTS / ASR）与本地模型资产管理设计

> **状态**：生效（现行设计基准）
> **对应源码目录**：`ai/tts/`、`ai/asr/`（含 `adapters/`、`offline/`）、`core/model_assets/`、`core/runtime_env/`、`sdk/adapters/{tts,asr}.py`、`sdk/model_assets.py`、`application/model_assets/`、`application/model_providers/`、`application/characters/voice/`、`application/characters/voice_references.py`、`application/chat/voice_archive.py`、`application/chat/dialog_media/{tts_generation,tts_plan,voice_routing}.py`
> **单一事实源（SSOT）**：
> - 内置 TTS / ASR Provider 规格与别名：`config/specs/tts.py`、`config/specs/asr.py`（4 项规格，默认 `sherpa_onnx`）
> - 官方便携 TTS 整合包校验清单：`core/model_assets/tts_bundle_manifest.json`
> - 宿主统一 PyTorch 版本与镜像索引：`core/runtime_env/pytorch.py`（`torch==2.7.1`）、`frontend/src-tauri/runtime_manifest.json`
> **关联架构守卫测试**：
> - `test/unit/architecture/test_import_boundaries.py`
> - `test/unit/architecture/test_mobile_boundary.py`（`ai/tts/server_process.py` 与 `ai/asr/adapters/sherpa_onnx.py` 标为 `__desktop_only__ = True`；移动端仅暴露 8 个 HTTP/云端 TTS）
> - `test/unit/ai/tts/`、`test/unit/ai/asr/`、`test/unit/core/model_assets/`、`test/unit/core/runtime_env/`、`test/unit/application/characters/`

---

## 1. 核心职责与非目标（Non-goals）

### 核心职责

1. **多引擎统一语音合成（`ai/tts/`）**：通过 `AdapterRegistry[TTSAdapter]` 统一托管本地 GGUF / 本地 Python 服务（Qwen3-TTS GGUF、GPT-SoVITS、Genie TTS、Fish Audio GGUF/Local、Index-TTS）与 8 个云端/远端 HTTP 引擎，提供跨进程模型切换文件锁（`tts_model_session`）、多情绪参考音频路由（`voice_references`）、语调分段、立绘录音回退与语音存档。
2. **双阶段本地流式语音识别与离线语音分析（`ai/asr/`）**：默认采用零 PyTorch 的 **Sherpa-ONNX 双阶段识别**（Zipformer 流式出字 + SenseVoiceSmall 停顿秒修），支持 F8 按住说话、客户端 WebSocket 二进制 PCM 流式上行，以及面向角色参考音智能筛选的离线 SenseVoice ONNX + 声学韵律分析。
3. **本地模型资产与 Python 运行环境治理（`core/model_assets/` & `core/runtime_env/`）**：统一处理 HuggingFace / ModelScope 下载校验、完整性清单、便携整合包硬件推荐（GPU 型号与显存判定）、pip 镜像与核心约束 `-c` 及宿主单一 PyTorch 栈。
4. **角色语音自动化准备流水线（`application/characters/voice/`）**：支持 B 站 / 本地 / 直链素材采集、可选 UVR5 人声分离、音频切片、Faster-Whisper 转写、声学评分优选、免训练白模或可选 v2ProPlus 微调、合成自检与原子绑定。

### 非目标（Non-goals）

- **不内置全球统一响度归一化滤镜**：`ai/tts/` 不对全部音频强制做 LUFS 重采样，仅针对特定协议做最小化音频清洗（如 `fish_audio_llama.py` 单声道 PCM16 + 前导静音裁剪 + 抖动防 CUDA 溢出、`genie_tts.py` 原始流封装 WAV、前端 `micStreamCapture.ts` 16kHz Int16 重采样）。
- **`faster_whisper` 与 `realtime_stt` 流式 ASR 不内置于 `ai/asr/adapters/`**：仅在 `config/specs/asr.py` 声明规格与参数映射，由外部插件经 `configure_registered_asr_adapters()` 提供；未安装时自动回退 `sherpa_onnx` / `vosk`。（`faster-whisper-large-v3` 另作为资产与 GPT-SoVITS 语音准备子进程调用。）
- **移动端绝不派生本地 TTS 子进程或加载 Sherpa-ONNX**：严格限定 8 个 HTTP/云端 TTS 适配器。

---

## 2. TTS 合成、路由与语音存档架构

```mermaid
flowchart LR
    Line["LLMDialogMessage\n(台词 + {trigger_tag} + voice_instruct + sprite)"]
    Plan["dialog_media/{tts_plan,voice_routing,tts_generation}.py\n按 {tag} 匹配 voice_references / 固定录音回退 / 300字切句"]
    Mgr["TTSManager (ai/tts/tts_manager.py)\n缓存池 (atomic .part) + 2次重试 + 语种解析"]
    Lock["tts_model_session()\n跨进程 FileLock + 切换检测"]
    Local["本地服务适配器 (ManagedProcessRegistry)\nqwen3-tts-gguf / gpt-sovits / genie-tts / fish-audio-gguf / index-tts"]
    Cloud["云端 HTTP 适配器 (meter_tts_adapter + SSRF 校验)\ndoubao / deepseek / openai / siliconflow / qwen / minimax / moss / fish-cloud / elevenlabs / cosyvoice"]
    Arch["VoiceArchive ({session}/voices/index.json)\n+ post_tts_prefetch"]

    Line --> Plan --> Mgr
    Mgr --> Lock --> Local
    Mgr --> Cloud
    Local --> Arch
    Cloud --> Arch
```

### 2.1 内置 TTS 适配器分类（`ai/tts/adapters/`）

| 分类 | 适配器 Key | 关键机制与亮点 |
| --- | --- | --- |
| **便携默认本地 GGUF** | `qwen3-tts-gguf`、`fish-audio-gguf` | 复用内置 `llama-server`（`:9882`）；`qwen3-tts-gguf` 按 `q8_0 > q4_k_m > bf16 > f16` 自动发现模型并支持 `speaker_ref_b64` 与 `voice_instruct`；`fish-audio-gguf` 支持行内 `[tags]`，具备参考音清洗与 512 帧周期 NaN 啸叫自动检测重启。 |
| **本地专有 TTS 服务** | `gpt-sovits`、`genie-tts`、`fish-audio-local`、`index-tts` | 经 `server_process.py` 纳入 `ManagedProcessRegistry` 隐藏启动；`gpt-sovits` 无角色权重时按 `v2ProPlus -> v2Pro -> v4 -> v3 -> v2final -> v1` 自动挂预训练白模零样本推理；`genie-tts` 支持 `.ckpt/.pth` 自动转 ONNX 并流式封装 32kHz WAV。 |
| **云端 / 远端 HTTP**（移动端 11 项都可用） | `doubao-tts`、`deepseek-tts`、`openai-tts`、`siliconflow-tts`、`qwen-tts`、`minimax-tts`、`moss-tts`、`fish-audio-cloud`、`elevenlabs-tts`、`cosyvoice`、`kaggle-gpt-sovits` | 共享 `cloud_http.py`（`open_public_http_stream` 防 SSRF、32 MiB 上限、日志脱敏）并自动包裹 `meter_tts_adapter()` 按字符计入用量；[`deepseek-tts`](https://api-docs.deepseek.com/zh-cn/guides/tts/) 按现有分句调用 `POST /v1/tools/tts` 获取 WAV，使用独立密钥或复用 Deepseek LLM 密钥，独立配置服务地址。支持 `stella` / `tide` 角色映射及 Markdown 过滤，自动识别语言，不传模型与语速。单次最多 10,000 计费字符（汉字计双份），成功后按相同口径上报用量；`doubao-tts` 支持 Seed-TTS 3.0 流式、情绪提示、`<cot>` 语调拼接与 `probe_model()` 模型探测；`moss-tts` 只认音色 ID（不随请求传参考音频），并按模型决定传不传 `language`。 |

### 2.2 语音回退与存档（`dialog_media/` & `voice_archive.py`）

- `DefaultTtsGenerationStrategy` 优先遵循立绘 `voice_type`：`preset` 直接播放固定录音、`reference` 覆盖默认参考音；当 `tts_manager is None` 时回退到立绘预设/回退音频。
- `plan_character_tts()` 按 `{trigger_tag}` 拆句匹配多情绪 `voice_references`，并经 `split_tts_sentences_preserving_tags()` 保留 `[tags]` 与 300 字云端切段上限。
- `VoiceArchive` 以 `durable_rename` 维护 `<session>/voices/index.json`，支持 `set-voice-archive` 与 `save-voice` 将满意配音持久化，并在多段播报时经 `post_tts_prefetch` 提前预取后续音频段。

---

## 3. 流式 / 离线 ASR 与客户端麦克风上行（`ai/asr/`）

### 3.1 双阶段本地流式识别（`sherpa_onnx`）与离线分析（`offline/`）

- **默认流式栈（`SherpaOnnxAdapter`，`__desktop_only__ = True`）**：零 PyTorch，16kHz 100ms 帧 + 400ms 前置缓冲。**阶段 1** 用 `Zipformer`（int8 transducer）实时出字；**阶段 2** 在停顿端点（transducer 端点或 2.2s RMS 静音兜底，最长 30s）触发 `SenseVoiceSmall`（int8 ONNX）进行中/英/日/粤/韩标点精修；PTT 松键时保持模型常驻热态（`keep_warm_on_hold() -> True`）。
- **离线语音分析（`ai/asr/offline/`）**：独立 `AdapterRegistry[OfflineASRAdapter]`，内置 `SenseVoiceOfflineASRAdapter` + `SenseVoiceOrtRunner`（纯 ONNX Runtime 80 维 Kaldi fbank + CTC 解码，输出语种、8 类情绪与 8 类声学事件概率）及 `audio_prosody.py`（RMS、削波率、有声率、F0 基频中位数与动态范围），直接服务于角色参考音智能筛选与自动标注。

### 3.2 F8 按住说话与客户端 PCM 传输链路

```mermaid
sequenceDiagram
    participant Key as 前端 useHoldToTalk (F8) + MicStreamCapture
    participant WS as Bridge ChatStreamService (opcode 0x2)
    participant ASR as StreamingASRController + PcmDecodeWorker
    participant Turn as ChatTurnService

    Key->>WS: cmd: begin-asr-hold (audioSource="client", rendererId)
    WS->>WS: 绑定 active_asr_owner = rendererId
    loop 100ms / 1600 samples Int16 16kHz PCM
        Key->>WS: Binary WS Frame (<= 64KB, 校验 owner)
        WS->>ASR: feed_audio() -> 有界 64 块队列 -> SyncPcmASRAdapter.decode_pcm()
    end
    Key->>WS: cmd: finish-asr-hold (Esc/失焦发 cancel-asr-hold)
    ASR->>ASR: 排空 PcmDecodeWorker 并运行 Stage 2 精修
    ASR->>Turn: 提交最终转写文本
```

- 亦支持本机 PyAudio 采集（`audioSource="local"`）、连续监听（3.5s 静音自动提交、由 `AsrTurnPause` 在回复播放期间自动暂停并于结束后 0.5s 恢复）以及插件/外部应用 HTTP 批量转写（`POST /api/ai/asr/transcribe`）。

---

## 4. 本地模型资产与运行环境治理（`core/model_assets/` & `core/runtime_env/`）

| 模块 | 核心职责与关键契约 |
| --- | --- |
| `core/model_assets/{service,downloads}.py` | `ModelAssetSpec` 统一声明 HF/本地资产；按 `lock_key` 串行下载，经 `.shinsekai_manifests/<sha>.json` 与 `HfApi.model_info()` 校验文件完整性；Windows 下预先探测符号链接能力规避 `WinError 1314`，在 `pythonw` 无 stderr 环境下自动禁用终端进度条并桥接任务进度 `[0.02..0.85]`。 |
| `application/model_assets/download_model.py` & `sdk/model_assets.py` | 维护 `MODEL_ASSET_REGISTRY` 与 5 个宿主保留资产 ID：`memory.embedding`、`vision.moondream`、`perception.vlm`、`asr.faster-whisper`（含 19 个模型别名）、`huggingface.repo`；插件经 `register.model_assets()` 申报自有资产并复用同一进度/镜像下载器。 |
| `core/model_assets/tts_bundle_*.py` & `application/model_assets/tts_bundle.py` | 读取 `tts_bundle_manifest.json` 校验 3 套官方 ModelScope `.7z` 整合包（`genie` ~1.04GB、`gptso` ~8.19GB、`gptso50` ~8.84GB）；`recommend_tts_bundle()` 依据 `nvidia-smi` + `gpu_list` 自动推荐（NVIDIA 显存 `>= 6GB` 且 RTX 50 系 → `gptso50`，其他 NVIDIA → `gptso`，其余 → `genie`）；解压按 `7z CLI -> py7zz -> py7zr` 顺序降级并支持取消清理。 |
| `core/runtime_env/{constraints,pip_index,pip_runner,pytorch,requirements}.py` | 依据 `runtime_manifest.json` 选择国内镜像/PyPI；自动注入宿主核心 `-c` 约束文件防止插件破坏底座版本；强制统一宿主 PyTorch 栈（`torch==2.7.1` / `torchvision==0.22.1` / `torchaudio==2.7.1`）并根据 CUDA 驱动版本精准选择 `cu128`/`cu126`/`cu118`/`cpu` 频道，绝不允许插件私自覆盖或混装不同 CUDA 版本的 torch。 |

---

## 5. 角色语音自动准备与多情绪参考音流水线（`application/characters/voice/`）

1. **多情绪参考音库（`voice_references.py`、`annotate_references.py`、`smart_pick_references.py`）**：
   - `smart-pick` 扫描最多 2000 个音频、过滤 3–10s 与声学门槛（`rms >= -42 dBFS`、`clip_ratio <= 0.02`、`voiced_ratio >= 0.20`），经 SenseVoice ONNX 提取情绪与 4 维韵律特征，通过两轮多样性最大化挑选（每情绪桶最优 + 4D 韵律欧氏距离最大化）选出最多 8 条参考音，再批量（每批 12 条）交 LLM 标注 `trigger_tag` 并经乐观指纹锁提交。
2. **端到端语音自动准备（`POST /api/characters/voice/prepare` & Agent 工具 `characters.voice.prepare`，`pipeline/prepare_voice.py`）**：
   - 按角色加锁、任务隔离目录 `cache/voice_prepare/<task_id>`、全程支持取消，包含 8 个有序阶段（零样本模式下并行检索 ModelScope / HF / B 站社区模型）：
     1. **素材采集**：支持本地文件/目录、SSRF 校验直链、免 Playwright B 站搜索与 SHA-256 校验的独立 `yt-dlp` + `ffmpeg` 裁剪（零样本默认 180s / 微调 900s）；
     2. **可选 UVR5 人声分离**（`tools/uvr5_headless_entry.py`）；
     3. **静音切片**（GSV `slice_audio.py`）；
     4. **Faster-Whisper 转写**（`large-v3`，校验 `.list` 完整性并容忍 Windows 退出期 `0xC0000409`）；
     5. **声学与幻觉过滤优选**（3–10s，理想 4.5–7.5s，过滤幻觉文本与高削波片段）；
     6. **零样本白模或可选 v2ProPlus 微调**（默认 `train=False` 挂白模直用；`train=True` 执行 1A/1B/1C + SoVITS 8 epoch LoRA rank 32 + GPT 15 epoch）；
     7. **合成自检**（经 `tts_model_session` 连接 `gpt-sovits` 试生成问候语校验 `> 44B` 且 `>= 0.15s`）；
     8. **原子绑定**（复制至 `data/speech/` 并经 `CharacterUseCase` 绑定，失败回滚删除复制文件）。

---

## 6. 必须复用的既有抽象 & 常见反模式（Do / Don't）

### 必须复用（Do）

- **新增内置 TTS / ASR Provider**：只改 `config/specs/{tts,asr}.py` + `python -m config.specs.sync`，适配器通过 `@builtin_adapter` 注册到 `ai/{tts,asr}/registry.py`。
- **访问外部音频 URL 或云端 TTS 接口**：复用 `ai/tts/adapters/cloud_http.py`（内含 SSRF 防护与脱敏日志）与 `meter_tts_adapter()`。
- **操作共享本地 TTS 服务切换模型**：必须包在 `ai/tts/model_session.py:tts_model_session()` 跨进程文件锁内。
- **管理本地模型下载或 pip / PyTorch 安装**：复用 `core/model_assets/` 与 `core/runtime_env/`，不另写 `huggingface_hub` / `pip` 包装器。

### 常见反模式（Don't）

- **不要**用裸 `subprocess.Popen` 启动本地 TTS / 模型服务而绕过 `ai/tts/server_process.py` 与 `ManagedProcessRegistry`（会导致应用关闭残留僵尸服务占用端口与显存）。
- **不要**允许插件 `requirements.txt` 自行覆盖或安装与 `HOST_PYTORCH_REQUIREMENTS` 冲突的 `torch` 版本。
- **不要**在移动端路径导入 `ai/tts/server_process.py` 或 `ai/asr/adapters/sherpa_onnx.py`（均标记 `__desktop_only__ = True`）。
- **不要**跳过 `validate_external_http_url` / `open_public_http_stream` 直接下载用户或模型提供的任意音频 URL。

---

## 7. 相关文档

- [全局系统架构总览](../architecture/SYSTEM_ARCHITECTURE_OVERVIEW_zh-CN.md)
- [配置模型、Provider 规格与适配器注册体系](../architecture/CONFIG_AND_PROVIDER_SPECS_zh-CN.md)
- [聊天运行时与 DAG 工作流架构](../chat/CHAT_RUNTIME_AND_WORKFLOW_zh-CN.md)
- [实时屏幕感知与视觉管线设计](PERCEPTION_AND_VISION_DESIGN_zh-CN.md)
- [Android 内嵌 Python 聊天运行时集成架构](../android/ANDROID_EMBEDDED_CHAT_RUNTIME_PLAN_zh-CN.md)
