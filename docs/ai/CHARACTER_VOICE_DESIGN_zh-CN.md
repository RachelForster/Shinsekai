# 原创角色音色设计

从已保存角色的「语音 → 设计音色」进入。用户写一段声音描述和一句台词，可以试听候选、设为默认参考音频，或将支持正式合成的声音绑定到角色。入口仅适用于连接本机 Python Bridge 的桌面端。手机、远程访问、插件身份和预览模式不提供设计能力。

## 使用流程

1. 在「AI 服务设置 → 语音合成」中配置所需服务商并保存。在音色设计窗口选择生成服务。账号、区域和目标模型必须与后续聊天使用的配置一致。窗口不会替你切换全局 TTS。
2. 输入声音描述，例如「年轻成年女性，咬字清晰，语气轻松，句尾略带笑意」。可选的 AI 润色只将描述交给对话模型，使用当前界面语言的提示词，不启用工具。先预览建议，采用后才替换原文。润色会单独计费，即使选择本地设计模型也可能使用云端对话服务。
3. 选择台词语言，填写试听内容。每次只请求选中的服务。除本地模型外，生成时会发送描述和台词，可能扣费或创建云端记录。一个窗口最多保留三条候选。剩余位置不足时只保留前几条，服务商仍可能按整批计费。
4. 选中候选试听。若聊天 TTS 为运行中的本地 Qwen3-TTS GGUF，且未指定预设声音，还可用该样音试读另一句台词。试读仅访问本机回环地址，显式传入 speaker_ref_b64。
5. 若同时需要绑定和保存，请先绑定。绑定只修改本机该服务商的角色映射。已有不同音色时需确认替换，确认期间映射再次变化会重新询问。放弃候选和删除本地文件都不会撤销云端操作。
6. 选择「设为默认参考音频」会将 3–10 秒的 WAV 保存到角色语音目录，并同步更新 `refer_audio_path`、`prompt_text`、`prompt_lang`。若已有默认参考或草稿，先确认替换。操作保留原音频文件、其他角色字段、多语气库与云端映射。时长超出范围时可调整台词后重新生成，也可以继续试听或绑定可用的云端音色。

## 服务差异与手动验收

| 生成服务 | 配置与验收 |
| --- | --- |
| [MiniMax Speech](https://platform.minimax.io/docs/api-reference/voice-design-design.md) | 使用国内或国际官方地址。生成时解码 trial_audio，返回 voice_id 时可直接绑定。没有 ID 时仍能保存 WAV。首次正式合成可能另行收费，先确认[计费规则](https://platform.minimax.cn/docs/pricing/overview.md)。 |
| [ElevenLabs](https://elevenlabs.io/docs/api-reference/text-to-voice/design/) | 描述至少 20 字符，台词 100–200 字符。选中一条，点击绑定，先取消创建并检查云端。确认后才调用[创建音色](https://elevenlabs.io/docs/api-reference/text-to-voice/create)，仅用所选 generated_voice_id 换取正式 voice_id。创建可能占用名额。此后本地写入失败可在同一候选有效期内重试，避免再次创建。 |
| [百炼 Qwen-Audio-TTS](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-http-api) | 北京地域。使用 qwen-audio-3.1-tts-flash、qwen-audio-3.1-tts-plus 或相应的 3.0 型号。普通 qwen3-tts-flash 不支持此设计流程。 |
| [百炼 CosyVoice](https://help.aliyun.com/zh/model-studio/cosyvoice-tts-http-api) | 选择现有 CosyVoice 服务，使用 cosyvoice-v3.5-plus 或 cosyvoice-v3.5-flash。检查两种模型的设计与朗读，旧版 v2 保持原路径。请勿使用本地或硅基流动的同名模型。 |
| [豆包 Seed TTS 3.0](https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-voice-design-api?lang=zh) | 使用 doubao-seed-tts-3.0 和账号下空闲的 S_ 开头音色 ID。先[查状态及剩余次数](https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-voice-query?lang=zh)，核对后勾选确认。生成前再次查验，已占用或次数变化时拒绝。绑定前需状态为 2 或 4 且兼容 model_type 5。失败时先查控制台，避免反复消耗次数。 |
| [本地 Qwen3-TTS VoiceDesign](https://github.com/QwenLM/Qwen3-TTS) | 可选的 Python 运行时，仅生成参考音频。无云端音色 ID。与用来试读的 GGUF 服务相互独立。 |

### 百炼配置

两者共用[音色设计协议](https://help.aliyun.com/zh/model-studio/voice-design-api-references)，使用 voice-enrollment 的 create_voice。描述最多 500 字符，试听台词 15–200 字符，用中文或英文。可使用传统北京域名 dashscope.aliyuncs.com 或业务空间地址 https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/api/v1 。仅允许北京官方地址。设计走 customization，合成走 SpeechSynthesizer。创建返回的 target_model、绑定时的配置和后续聊天合成模型应相同。更换账号或模型后需重新检查映射。

### 本地部署

在独立的源码运行环境按上游说明安装与设备相容的 PyTorch 和 qwen-tts。将[完整的本地权重目录](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign)配置为环境变量 SHINSEKAI_QWEN_VOICE_DESIGN_DIR 的绝对路径，重启 Bridge。引擎通过 local_files_only 加载，每次生成按需实例化，有 CUDA 时使用半精度，否则使用 CPU。程序不自动安装依赖或下载模型。实测时记录加载时长、峰值内存和显存，并核对断网时可生成、试听、保存。若运行环境不包含可选依赖，其他设计服务仍可使用。

### 聊天验证

先确认测试账号可以承担云端费用。选好样音并绑定后，在「AI 服务设置 → 语音合成 → 按角色音色映射」核对，重启并用该角色读一条全新的台词。其他角色、默认音色和全局服务商应保持原样。另用支持参考音频的本地聊天引擎验证。取消替换应保留原参考音频，确认后重新打开角色，检查新路径、台词和语言。无标签对话应使用新默认音频，带有原有情绪标签的台词仍使用对应的多语气参考音频。音色听感、年龄感及情绪一致性均需要真人验收。

## 接口和边界

[基础语音区](../../frontend/src/features/character-editor/CharacterVoiceSection.tsx) → [前端弹窗](../../frontend/src/features/character-editor/VoiceDesignDialog.tsx) → [独立平台接口](../../frontend/src/shared/platform/slices/voiceDesignHttp.ts) → [本机 HTTP 路由](../../frontend_bridge_core/routes/character_voice_routes.py) → [角色用例](../../application/characters/design_voice.py) → [独立适配器注册表](../../ai/tts/voice_design/registry.py)。[SDK 契约](../../sdk/adapters/voice_design.py)将正式 ID 和预览句柄分开。新增服务时在 [TTS 规格](../../config/specs/tts.py) 中定义限制与能力，运行 python -m config.specs.sync，同步协议测试和三语文案。纯本地设计能力不加入聊天 TTS 列表。

请求使用 POST /api/characters/voice-design/{action}。所有操作共用 32 KiB 请求体上限，分发器在读取正文与解析 JSON 前拒绝超限请求并返回 HTTP 413。options 返回配置状态、地址和模型。polish 处理描述，check-slot 查询豆包音色。generate、bind、trial、save 和 discard 还要提供角色名与编辑会话。后端核验持久化角色 ID，前端不传 API Key、文件路径或正式绑定 ID。绑定使用最新配置核对账号及模型，映射存入 tts_extra_configs[provider].character_voices，不导出到角色包。

每个 Bridge 同时只生成一批，缓存上限十二条，每条有效期 30 分钟。相同请求 ID 和参数可复用尚存结果。关闭窗口会清理候选并放弃迟到响应，无法取消已发出的云端请求。进程重启、超时或云端已处理但回执丢失时，先检查云端记录再重试。服务端不自动重试计费请求，也不跨供应商回退。

云端 JSON 上限 16 MiB，单条音频上限 6 MiB。PyAV 与 NumPy 将 MP3 或 WAV 转为 24 kHz、单声道、16 位 WAV，拒绝静音、损坏、短于 0.25 秒或长于 60 秒的音频。

## 默认参考音频的提交与恢复

[音频发布](../../core/packaging/voice_sample.py)复用 `PendingAssetBatch`。持有批次文件锁期间，在角色语音目录的 `voice_design` 下创建带待提交标记的独立目录，同步临时文件并原子重命名。随后在角色变更锁内保存三个基础语音字段，成功才移除标记。确认替换期间原字段变化时再次提示。

[Bridge 启动恢复](../../application/characters/import_recovery.py)在角色目录迁移恢复之后运行。取得批次锁后重新读取角色目录。若角色数据已经引用该批次，保留 WAV 并清除标记。若写入角色前异常中断，则清理未提交批次。跳过仍有进程持锁的批次，保留其他文件。
