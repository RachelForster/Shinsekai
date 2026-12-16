# Shinsekai 宿主 AI 能力与插件前端接口规范（HTTP / CSS / JS）

> **适用对象**：Shinsekai（新世界）第三方插件开发者、以及希望以插件或独立客户端形式接入 Shinsekai 宿主能力的外部项目维护者（例如 Doki-Chat 等独立应用）。
>
> **核心目标**：在不重复配置 API Key、不重复导入角色资产的前提下，让插件或外部客户端直接复用用户在 Shinsekai 中配置好的 **LLM / TTS / Vision / ASR / T2I** 能力与 **宿主角色库**；同时各应用的业务数据（对话历史、记忆、好感度、排行榜等）保持各自独立存储。

---

## 目录

1. [概览与两种接入模式](#1-概览与两种接入模式)
2. [鉴权、CORS 与安全隔离](#2-鉴权cors-与安全隔离)
3. [宿主 AI 能力 HTTP API（`/api/ai/*`）](#3-宿主-ai-能力-http-apiapia)
4. [宿主共享角色、媒体与其他 HTTP API](#4-宿主共享角色媒体与其他-http-api)
5. [前端 CSS SDK 接口（`/api/plugins/sdk/*.css`）](#5-前端-css-sdk-接口apipluginssdkcss)
6. [前端 JS SDK 接口（`/api/plugins/sdk/host-bridge.js`）](#6-前端-js-sdk-接口apipluginssdkhost-bridgejs)
7. [Python 插件包装与外部项目对接范例](#7-python-插件包装与外部项目对接范例)

---

## 1. 概览与两种接入模式

Shinsekai 桌面端启动后，会在本地回环地址（默认 `http://127.0.0.1:<port>`）运行 HTTP Bridge 服务。外部应用可通过以下两种等价或组合模式接入：

| 对比维度 | 模式 A：Shinsekai 内置插件（推荐） | 模式 B：外部独立客户端 / 独立进程 |
| --- | --- | --- |
| **入口形式** | 作为 `plugins/<package>/` 安装；通过 `PluginBase.initialize` 注册侧栏/工具/浮层页面与动作按钮 | 独立启动外部前端或本地服务，直接请求 Shinsekai Bridge HTTP API |
| **UI 承载方式** | 嵌入 Shinsekai 沙箱化 `<iframe>`（静态构建产物或代理页），自动跟随宿主主题、三语、缩放与密度 | 外部应用自有 UI |
| **默认 Token** | **插件作用域 Token**（`shp1.<payload>.<hmac>`，宿主自动注入页面 URL 并下发 `HttpOnly` Cookie） | 用户提供的 **Master Bridge Token** |
| **AI 能力复用** | `POST /api/ai/llm/chat/completions`、`POST /api/ai/tts/synthesize`、`POST /api/ai/vision/describe`、`POST /api/ai/asr/transcribe`、`POST /api/ai/t2i/generate`、以及实时流式识别 `/api/ai/asr/stream/*` 与 `/api/ai/vision/stream/*` | 同左（含 OpenAI SDK `base_url=.../api/ai/llm` 直连） |
| **角色资产复用** | `GET /api/characters` + `GET /api/media?path=...` | 同左 |
| **业务数据存储** | 插件私有目录（`host.project_data_dir / "plugins" / plugin_id`），宿主升级或重装主库互不污染 | 外部项目自持数据库/目录 |

---

## 2. 鉴权、CORS 与安全隔离

### 2.1 三种鉴权 Token 传递方式

HTTP Bridge 支持以下三种等价传参顺序（按优先级从高到低解析）：

1. **`X-Shinsekai-Bridge-Token` 请求头**（原生 Bridge 推荐）：
   ```http
   X-Shinsekai-Bridge-Token: <token>
   ```
2. **`Authorization: Bearer <token>` 请求头**（兼容 OpenAI SDK 与标准 HTTP 客户端）：
   ```http
   Authorization: Bearer <token>
   ```
3. **URL Query / HttpOnly Cookie**（供 `<iframe>` 首屏加载、`<img>` / `<audio>` / `<video>` 使用）：
   - Query 参数：`?shinsekai_bridge_token=<token>`（或兼容别名 `?token=<token>`）
   - 浏览器加载带有 `?shinsekai_bridge_token=` 的插件前端页面时，服务端会自动通过 `Set-Cookie` 种下严格路径/作用域受限的 `HttpOnly; SameSite=Strict` Cookie：
     - Master Token Cookie：`shinsekai_bridge_token=<master>; Path=/; HttpOnly; SameSite=Strict`
     - 插件 Token Cookie：`shinsekai_plugin_token=<shp1...>; Path=/api/plugins/<plugin_id>/; HttpOnly; SameSite=Strict`

> **重要提示（iframe 页面请优先使用 Token Header）**：插件作用域 Cookie 仅绑定 `Path=/api/plugins/<plugin_id>/`，因此在插件 HTML 页面内通过 `fetch("/api/ai/...")` 或 `fetch("/api/characters")` 请求宿主公开接口时，**必须在请求头显式携带 `Authorization: Bearer <token>` 或 `X-Shinsekai-Bridge-Token: <token>`**（可在首屏同步保存 URL 中的 `shinsekai_bridge_token` 参数）。

### 2.2 Master Token vs 插件作用域 Token（`shp1.`）路由白名单

当外部或插件 iframe 使用 **`shp1.` 插件作用域 Token** 访问 Bridge 时，宿主强制执行最小权限白名单（`frontend_bridge_core/plugin_auth.py`）：

| 类别 | 允许插件作用域 Token 访问的路由 |
| --- | --- |
| **宿主 AI 网关（读写全部可用）** | `GET /api/ai/capabilities`<br>`POST /api/ai/llm/chat/completions`<br>`POST /api/ai/tts/synthesize`<br>`POST /api/ai/vision/describe`<br>`POST /api/ai/asr/transcribe`<br>`POST /api/ai/t2i/generate`<br>`GET/POST /api/ai/asr/stream/sessions`、`GET/DELETE /api/ai/asr/stream/sessions/{id}`、`GET .../events`、`POST .../audio \| .../flush \| .../finish`<br>`GET/POST /api/ai/vision/stream/sessions`、`GET/DELETE /api/ai/vision/stream/sessions/{id}`、`GET .../events`、`POST .../frames \| .../stop` |
| **共享角色与媒体资源（只读）** | `GET /api/characters`（含 `?view=revision`、`?view=names`、`?name=...`）<br>`GET /api/media?path=...`（支持 `Range` 断点续传）<br>`GET /api/avatar/file`、`GET /api/avatar/runtime/file`<br>`GET /assets/*` |
| **会话只读与行为指令** | `GET /api/health`、`GET /api/chat/snapshot`、`GET /api/chat/runtime-status`、`GET /api/chat/history`<br>`GET /api/plugins/session-behaviors`、`GET /api/plugins/chat-ui-contributions`<br>`GET /api/tasks/{task_id}`（不包含 `/cancel`）<br>`POST /api/chat/behavior-command` |
| **Host CSS/JS SDK（免鉴权只读静态资源）** | `GET /api/plugins/sdk/theme.css`<br>`GET /api/plugins/sdk/ui.css`<br>`GET /api/plugins/sdk/host-bridge.js` |
| **插件自身命名空间** | `GET /api/plugins/{self_plugin_id}/ui`<br>`GET /api/plugins/{self_plugin_id}/tools`<br>`GET /api/plugins/{self_plugin_id}/frontend/...`<br>`POST /api/plugins/{self_plugin_id}/tools/{tool}/invoke`<br>`POST /api/plugins/{self_plugin_id}/ui/{page_id}/config`<br>`POST /api/plugins/{self_plugin_id}/ui/{page_id}/actions/{action_id}`<br>`POST /api/plugins/{self_plugin_id}/chat-ui/{contribution_id}/run`<br>`POST /api/plugins/{self_plugin_id}/sections/.../{values\|actions/...}` |

**明确禁止插件作用域 Token 访问的路径（全部返回 HTTP `403`）**：
- 宿主凭据与原始配置：`/api/config`、`/api/config/*`、`/data/config/*`、`/data/*`、`/api/download`
- 宿主 Agent 与工具内核：`/api/agent`、`/api/agent/*`（`ai/agent` 严格仅限宿主 Master）
- 远程管理接口：`/api/remote`、`/api/remote/*`
- 宿主记忆、知识库与感知系统：`/api/memory/*`、`/api/knowledge/*`、`/api/perception/*`（此类宿主域接口需 Master Token；插件如需发送实时感知数据，请在 Python 宿主进程侧调用 `register.perception()`）
- 跨插件接口：`/api/plugins/{other_plugin_id}/...` 及路径穿越（`..` / `\x00`）

### 2.3 CORS 策略与响应头

- **允许的 Origin**：本地回环地址（`127.0.0.1`、`::1`、`localhost`）、`tauri.localhost`、`shinsekai.localhost`（含 `http` / `https` / `shinsekai` / `tauri` scheme）以及与 `Host` 同端口同主机的源；其他跨域 Origin 将在预检和写请求中被拒绝（`403`）。无 `Origin` 的服务端/本地进程直连（如 Python `requests` / `httpx` / `openai` SDK）默认放行。
- **`Access-Control-Allow-Methods`**：`GET, HEAD, POST, PUT, DELETE, OPTIONS`
- **`Access-Control-Allow-Headers`**：`Authorization, Content-Type, Range, X-Task-Id, X-Shinsekai-Bridge-Token`
- **`Access-Control-Expose-Headers`**：`Accept-Ranges, Content-Length, Content-Range, X-Audio-Duration, X-Ai-Provider, X-Ai-Model, X-Ai-Session-Id`

---

## 3. 宿主 AI 能力 HTTP API（`/api/ai/*`）

所有 `/api/ai/*` 接口均**不回传**用户的 API Key、Base URL 或本地安装路径；密钥与 Adapter 选择完全由 Shinsekai 后端托管。

### 3.1 `GET /api/ai/capabilities` — 查询可用能力与当前配置摘要

用于启动时探测当前宿主配置了哪些 AI 能力，以及 TTS 是否需要关联宿主人物参考音。

**响应示例（`200 OK`）**：

```json
{
  "version": 1,
  "llm": {
    "available": true,
    "provider": "Deepseek",
    "model": "deepseek-chat",
    "streaming": true,
    "supportsNativeVision": false
  },
  "tts": {
    "available": true,
    "provider": "gpt-sovits",
    "isCloud": false,
    "requiresRefAudio": true,
    "supportsVoiceInstruction": false,
    "voiceLanguage": "ja"
  },
  "vision": {
    "available": true,
    "provider": "auto",
    "resolvedMode": "fallback",
    "nativeLlmVision": false,
    "streamingAvailable": true,
    "streamingFormats": [
      "image/jpeg",
      "image/png",
      "image/webp",
      "multipart/x-mixed-replace"
    ]
  },
  "asr": {
    "available": true,
    "defaultProvider": "sensevoice",
    "providers": ["sensevoice"],
    "streamingAvailable": true,
    "streamingProvider": "sherpa_onnx",
    "streamingProviders": ["sherpa_onnx", "vosk"],
    "streamingSampleRate": 16000,
    "streamingEncoding": "pcm_s16le"
  },
  "t2i": {
    "available": false,
    "provider": "",
    "isCloud": false
  }
}
```

| 字段说明 | 类型 | 含义 |
| --- | --- | --- |
| `llm.available` | `boolean` | 宿主是否已配置可用的 LLM Provider 与所需密钥 |
| `llm.supportsNativeVision` | `boolean` | 当前模型是否原生支持多模态图像输入 |
| `tts.requiresRefAudio` | `boolean` | 当前 TTS 后端是否要求绑定带有 `refer_audio_path` 的宿主人物（如 GPT-SoVITS 为 `true`，云端语音如 OpenAI / SiliconFlow / Fish Audio Cloud 为 `false`） |
| `tts.supportsVoiceInstruction` | `boolean` | 是否支持每次合成传入 `voiceInstruct`（语气指令） |
| `vision.resolvedMode` | `string` | `"native"`（由当前原生多模态 LLM 直出）\| `"fallback"`（独立视觉后端如 Moondream / Qwen-VL）\| `"unavailable"` |
| `vision.streamingAvailable` | `boolean` | 是否支持创建 `/api/ai/vision/stream/sessions` 实时视频识别会话 |
| `vision.streamingFormats` | `string[]` | 实时视频流接受的单帧 MIME 或 `multipart/x-mixed-replace` MJPEG 流格式 |
| `asr.providers` | `string[]` | 已注册的离线 ASR 引擎标识（默认 `"sensevoice"`） |
| `asr.streamingAvailable` | `boolean` | 是否可用实时流式语音识别（原生流式引擎或离线滑动窗口回退） |
| `asr.streamingProviders` | `string[]` | 已注册的原生流式 ASR 引擎（如 `sherpa_onnx`、`vosk`） |
| `asr.streamingSampleRate` / `asr.streamingEncoding` | `number` / `string` | 宿主推荐的标准输入 PCM 格式（`16000` Hz / `pcm_s16le`） |

---

### 3.2 `POST /api/ai/llm/chat/completions` — 宿主 LLM 对话（兼容 OpenAI Chat Completions）

支持直接复用用户已在 Shinsekai 配置好的所有内置及插件注册 LLM（Deepseek、ChatGPT、Gemini、Claude、豆包、通义千问、硅基流动、智谱、Ollama 等）。

**关键约定**：
- **`model` 占位规则**：传入 `null`、`""`、`"default"`、`"auto"`、`"__host__"` 或 `"shinsekai-host"` 时，自动使用宿主当前配置的默认模型；传入具体模型 ID 时可临时覆盖。
- **`response_format` 默认值**：与 OpenAI 原生一致，未显式传入时默认纯文本模式（`{"type": "text"}`）；若需要结构化 JSON 输出，显式传入 `"response_format": {"type": "json_object"}`。
- **透明透传支持参数**：`temperature`、`max_tokens`、`top_p`、`stop`、`presence_penalty`、`frequency_penalty`、`repetition_penalty`、`response_format`、`seed`（会自动按目标适配器支持能力过滤不兼容参数，例如推理模型的惩罚参数或 Gemini 不支持字段）。
- **Reasoning / Thinking 支持**：若开启了深度思考（如 DeepSeek Reasoner），会在返回体 `message.reasoning_content` 或流式 SSE `delta.reasoning_content` 中保留思维链。

#### 请求体

```json
{
  "model": "shinsekai-host",
  "messages": [
    { "role": "system", "content": "你是一个温柔耐心的学习辅导助手。" },
    { "role": "user", "content": "帮我复习一下今天的英语单词。" }
  ],
  "temperature": 0.7,
  "max_tokens": 1024,
  "stream": false
}
```

#### 非流式响应（`stream: false`，`200 OK`）

```json
{
  "id": "chatcmpl-9f3c2d8a1b4e4c70a1d2e3f4",
  "object": "chat.completion",
  "created": 1733673600,
  "model": "deepseek-chat",
  "provider": "Deepseek",
  "choices": [
    {
      "index": 0,
      "message": {
        "role": "assistant",
        "content": "没问题，我们今天先复习前 10 个核心高频词。",
        "reasoning_content": "先从用户今日错词开始..."
      },
      "finish_reason": "stop"
    }
  ],
  "usage": null
}
```

> 当不存在思维链内容时，`reasoning_content` 字段省略。

#### 流式响应（`stream: true`，`200 OK`，`Content-Type: text/event-stream; charset=utf-8`）

附加响应头：`X-Ai-Provider`、`X-Ai-Model`。每个 SSE chunk 均会即时刷新（flush）：

```text
data: {"id":"chatcmpl-9f3c2d8a1b4e4c70a1d2e3f4","object":"chat.completion.chunk","created":1733673600,"model":"deepseek-chat","provider":"Deepseek","choices":[{"index":0,"delta":{"role":"assistant","content":"没问题"},"finish_reason":null}]}

data: {"id":"chatcmpl-9f3c2d8a1b4e4c70a1d2e3f4","object":"chat.completion.chunk","created":1733673600,"model":"deepseek-chat","provider":"Deepseek","choices":[{"index":0,"delta":{"content":"，我们开始吧！"},"finish_reason":null}]}

data: {"id":"chatcmpl-9f3c2d8a1b4e4c70a1d2e3f4","object":"chat.completion.chunk","created":1733673600,"model":"deepseek-chat","provider":"Deepseek","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}

data: [DONE]
```

> 若**请求配置校验失败**（如未配置 LLM 或 `messages` 非法），在发送流式响应头前直接返回标准 HTTP `400` / `503` 错误 JSON；若在**流式传输中途**发生上游异常，会在流末尾输出 `data: {"error": {"message": "...", "type": "..."}, "errorCode": "..."}\n\n` 后以 `data: [DONE]\n\n` 结束。

#### OpenAI Python SDK 直连示例

```python
from openai import AsyncOpenAI

client = AsyncOpenAI(
    base_url="http://127.0.0.1:18080/api/ai/llm",
    api_key="<shinsekai_token>",  # 支持 Master Token 或 shp1. 插件 Token
)

resp = await client.chat.completions.create(
    model="shinsekai-host",
    messages=[{"role": "user", "content": "Hello!"}],
    stream=True,
)
async for chunk in resp:
    print(chunk.choices[0].delta.content or "", end="")
```

---

### 3.3 `POST /api/ai/tts/synthesize` — 宿主 TTS 语音合成

支持按宿主人物的参考音频 / GPT-SoVITS 权重 / 多语气 `{tag}` 分段 / 语速配置进行合成；本地推理后端通过跨进程锁保护显存并发。

#### 请求体（同时兼容 camelCase 与 snake_case）

| 字段 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `text` | `string` | 是 | — | 待合成台词文本（`1 ~ 4000` 字符）；支持内联语气标签如 `{happy}太好了！` |
| `characterId` / `character_id` | `string` | 条件 | `null` | 宿主人物 ID（如 `__self__` 或 UUID）；若后端 `requiresRefAudio=true`，`characterId` 与 `characterName` 至少填一个 |
| `characterName` / `character_name` | `string` | 条件 | `null` | 宿主人物名称（优先按 `characterId` 匹配，其次按精确名称与忽略大小写匹配） |
| `language` | `string` | 否 | 宿主 `voice_language` | 合成语言提示，如 `"ja"`、`"zh"`、`"en"` |
| `speedFactor` / `speed_factor` | `number` | 否 | 人物 `speech_speed` | 语速倍率，范围 `0.25 ~ 4.0` |
| `voiceInstruct` / `voice_instruct` | `string` | 否 | `""` | 语气指令（由支持指令的 TTS 后端如 OpenAI / Qwen3-TTS 消费） |
| `toneTag` / `tone_tag` | `string` | 否 | `null` | 默认引导情绪标签（当文本未带 `{tag}` 且人物配置了多条情绪参考语音时触发对应音色） |
| `format` | `string` | 否 | `"native"` | `"native"`（保留后端原生单段格式，如 `.wav`/`.mp3`）\| `"wav"`（统一转换为单段或多段拼接的 PCM WAV） |
| `responseFormat` / `response_format` | `string` | 否 | `"bytes"` | `"bytes"`（直接返回音频二进制流）\| `"base64"`（返回 JSON 包含 Base64 字符串） |

#### 响应

- **`responseFormat: "bytes"`（默认）**：`200 OK`
  - `Content-Type`：`audio/wav`（或 `audio/mpeg` / `audio/ogg` / `audio/flac`）
  - 响应头：`X-Ai-Provider`（如 `gpt-sovits` / `siliconflow-tts`），以及若探测成功则返回 `X-Audio-Duration`（秒，浮点数字符串如 `2.345`）。
- **`responseFormat: "base64"`**：`200 OK`，`application/json`

```json
{
  "audioBase64": "UklGRiQAAABXQVZF...",
  "mimeType": "audio/wav",
  "extension": ".wav",
  "durationSeconds": 2.345,
  "provider": "gpt-sovits",
  "characterName": "雾雨魔理沙"
}
```

---

### 3.4 `POST /api/ai/vision/describe` — 图像理解描述

当 `provider` 为空或 `"auto"` 且宿主视觉模式为 `"auto"` 时，若当前语言模型原生支持图像输入（`supportsNativeVision=true`），自动通过当前 LLM 解析图像；否则调用宿主配置的独立视觉模型或回退引擎（Moondream / Qwen-VL / GPT / Claude 等）。

> **安全限制**：最大图片体积 **16 MiB**；**仅接受** Base64 字符串或 `data:image/...;base64,...` Data URI，**严禁**传入 `http(s)://` 远程图片 URL（防止将本地 Bridge 用作 SSRF 代理）。

#### 请求体

| 字段 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `imageBase64` / `imageDataUrl` | `string` | 是 | — | 图片 Base64 或 `data:image/...;base64,...` URI |
| `mimeType` / `mime_type` | `string` | 否 | 自动嗅探 | 若未传则根据魔数自动识别 PNG/JPEG/GIF/WEBP |
| `prompt` | `string` | 否 | 宿主默认描述提示词 | 希望视觉模型回答的问题或描述要求 |
| `provider` | `string` | 否 | `null`（跟随宿主） | 可选覆盖，如 `"moondream"`、`"chatgpt"`、`"qwen"`、`"ollama"` |

#### 响应（`200 OK`）

```json
{
  "description": "图片中是一张带有错题标注的英语词汇笔记截图。",
  "provider": "ChatGPT",
  "model": "gpt-4o",
  "mode": "native"
}
```

---

### 3.5 `POST /api/ai/asr/transcribe` — 离线语音识别与情绪/韵律分析

复用 Shinsekai 内置离线 ASR 引擎（默认 `sensevoice`，线程安全序列化执行），一次性返回**转写文本、语种、情绪识别、音频事件与声学韵律指标（Prosody）**。

> **安全与格式限制**：最大音频体积 **32 MiB**；支持 `.wav`、`.mp3`、`.ogg`、`.opus`、`.flac`、`.m4a`、`.webm`（浏览器 `MediaRecorder` 可直接录音编码或导出后送入）。

#### 请求体

| 字段 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `audioBase64` / `audioDataUrl` | `string` | 是 | — | 音频 Base64 或 `data:audio/...;base64,...` URI |
| `filename` | `string` | 否 | 按 MIME 推断 | 可选文件名提示后缀，如 `"clip.webm"` / `"voice.wav"` |
| `mimeType` / `mime_type` | `string` | 否 | `""` | 如 `"audio/webm"` / `"audio/wav"` |
| `language` | `string` | 否 | `"auto"` | `"auto"`、`"zh"`、`"en"`、`"ja"`、`"ko"`、`"yue"` 等 |
| `provider` | `string` | 否 | `"sensevoice"` | 离线 ASR Provider ID |
| `includeProsody` / `include_prosody` | `boolean` | 否 | `true` | 是否返回音高/响度/有效发声比例等声学统计 |

#### 响应（`200 OK`）

```json
{
  "transcript": "今天需要背哪些英语单词？",
  "language": "zh",
  "emotion": "NEUTRAL",
  "emotionConfidence": 0.91,
  "emotionScores": {
    "NEUTRAL": 0.91,
    "HAPPY": 0.06
  },
  "audioEvent": "Speech",
  "durationSeconds": 2.42,
  "provider": "sensevoice",
  "prosody": {
    "durationSeconds": 2.42,
    "rmsDbfs": -18.4,
    "peak": 0.612,
    "clipRatio": 0.0,
    "voicedRatio": 0.84,
    "edgeRmsDbfs": -51.2,
    "pitchHzMedian": 195.0,
    "pitchHzStd": 24.5,
    "energyDynamicRangeDb": 16.3,
    "summary": "duration=2.42s, rms=-18.4dBFS, voiced=84%, dynamic_range=16.3dB, f0=195Hz(std=24Hz)"
  }
}
```

---

### 3.6 `POST /api/ai/t2i/generate` — 文生图 / 图生图

复用宿主已配置的 ComfyUI 工作流、Stable Diffusion 或云端画图接口（OpenAI Images、Gemini Image、SiliconFlow、Doubao Seedream、MiniMax）。

#### 请求体

| 字段 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `prompt` | `string` | 是 | — | 正向提示词（`1 ~ 4000` 字符） |
| `negativePrompt` / `negative_prompt` | `string` | 否 | `""` | 负向提示词 |
| `provider` | `string` | 否 | 跟随宿主配置 | 可选覆盖，如 `"comfyui"`、`"siliconflow"`、`"openai"` 等 |
| `width` / `height` | `integer` | 否 | 后端默认 | 图像宽高（`64 ~ 4096`） |
| `steps` | `integer` | 否 | 后端默认 | 采样步数（`1 ~ 150`） |
| `seed` | `integer` | 否 | 随机 | 随机种子 |
| `referenceImageBase64` / `referenceImageDataUrl` | `string` | 否 | `null` | 可选参考图 Base64 / Data URI（上限 **16 MiB**，不支持远程 URL） |
| `extraParams` / `extra_params` | `object` | 否 | `{}` | 透传给适配器的非路径标量扩展参数白名单（仅限 `size`、`image_size`、`aspect_ratio`、`area`、`quality`、`background`、`model`、`num_inference_steps`、`sampler_name`、`cfg_scale`、`denoising_strength`、`reference_background_color`；本地文件路径参数会被忽略） |
| `responseFormat` / `response_format` | `string` | 否 | `"bytes"` | `"bytes"`（二进制图片 + `X-Ai-Provider` 头）\| `"base64"`（JSON） |

#### 响应

- **`responseFormat: "bytes"`**：`200 OK`，`Content-Type: image/png`（或 `image/jpeg` / `image/webp`），Header `X-Ai-Provider: <provider>`。
- **`responseFormat: "base64"`**：`200 OK`，`{"imageBase64": "...", "mimeType": "image/png", "provider": "siliconflow"}`。

---

### 3.7 实时流式语音识别（`/api/ai/asr/stream/*`）

用于实时语音识别（边说边识别、低延迟增量字幕）。宿主在内部维护每个会话的 `PcmDecodeWorker` 与环形事件队列（`StreamEventBus`）：优先使用宿主配置的原生流式 ASR（如 `sherpa_onnx` 双阶段 Zipformer + SenseVoice、`vosk`）；当原生流式模型未就绪或显式指定 `provider: "sensevoice"` 时，自动切换到能量门控滑动窗口解码模式（`engineMode: "offline_window"`）。如需语音对话/TTS 合成，可自行将识别结果送入 `POST /api/ai/llm/chat/completions` 与 `POST /api/ai/tts/synthesize`。

#### 端点一览

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/ai/asr/stream/sessions` | 列出当前调用方持有的活跃流式 ASR 会话 |
| `POST /api/ai/asr/stream/sessions` | 创建并启动流式 ASR 会话（返回 `201` 与 `sessionId`） |
| `GET /api/ai/asr/stream/sessions/{sessionId}` | 查询会话元数据、统计与 `finals` 列表 |
| `GET /api/ai/asr/stream/sessions/{sessionId}/events` | 订阅实时 SSE 识别事件流（支持 `?afterSeq=0&heartbeatSec=15`） |
| `POST /api/ai/asr/stream/sessions/{sessionId}/audio` | 推送音频流块（支持 JSON Base64、原始 `audio/pcm` 二进制、或 HTTP `Transfer-Encoding: chunked` 持续推流；支持 `?flush=1` / `?finish=1`） |
| `POST /api/ai/asr/stream/sessions/{sessionId}/flush` | 刷新当前语音片段并保持会话继续识别（返回增量 `events`） |
| `POST /api/ai/asr/stream/sessions/{sessionId}/finish` | 排空剩余缓冲音频、输出最终 `asr.final` 并关闭会话 |
| `DELETE /api/ai/asr/stream/sessions/{sessionId}` | 立即中止并删除会话 |

#### 创建会话请求参数（`POST /api/ai/asr/stream/sessions`）

```json
{
  "provider": "auto",
  "language": "auto",
  "sampleRate": 16000,
  "channels": 1,
  "encoding": "pcm_s16le",
  "endpointSilenceSeconds": 1.2,
  "partialIntervalMs": 600
}
```

- 宿主自动将 8000–48000 Hz、单声道/双声道（`channels` 1 或 2）的 `pcm_s16le` 重采样为 16 kHz 单声道送入解码器；插件 Token 创建的会话按 `plugin_id` 严格隔离，跨插件访问返回 `403`。

#### SSE 事件格式（`GET /api/ai/asr/stream/sessions/{sessionId}/events`）

| `event` | 关键 `data` 字段 | 说明 |
| --- | --- | --- |
| `session.ready` | `sessionId`, `provider`, `engineMode`, `lastSeq` | 订阅建立时立即推送当前状态 |
| `asr.partial` | `seq`, `sessionId`, `text`, `isPartial: true`, `timestampMs` | 实时增量识别草稿 |
| `asr.final` | `seq`, `sessionId`, `text`, `isPartial: false`, `segmentIndex`, `timestampMs` | 一句话断句定稿文本 |
| `asr.error` | `seq`, `sessionId`, `operation`, `error`, `errorCode` | 单次解码异常事件 |
| `session.closed` | `seq`, `sessionId`, `reason`, `finalCount`, `fullTranscript` | 会话结束并自动关闭 SSE |

> 浏览器客户端示例（创建会话 → 建立 `EventSource` / `fetch` 读取 SSE → `AudioWorklet` 持续 `POST /audio`）：
>
> - 原始 PCM 二进制直推：`POST /api/ai/asr/stream/sessions/<id>/audio?sampleRate=48000&channels=1&afterSeq=0`，`Content-Type: audio/pcm`，Body 为 `Int16Array` 原始字节；每次响应同步返回 `events` 与 `lastSeq`，既可看 SSE 推送，也可在无 SSE 时直接消费 POST 响应里的增量事件。
> - HTTP 分块长连接推流：使用 `Transfer-Encoding: chunked` 持续写入 PCM 字节，`push_audio(..., allow_partial_frame=True)` 自动处理跨 chunk 的样本边界对齐。

---

### 3.8 实时流式视频识别（`/api/ai/vision/stream/*`）

用于实时摄像头/视频流连续视觉识别（持续输入视频帧或 MJPEG 视频流，异步调度视觉理解并实时推送识别文本）。每个会话由独立后台工作线程驱动，采用 **最新帧优先（Latest-Frame-Wins，自动丢弃来不及处理的旧积压帧）** 与 **基于亮度缩略图的变化阈值去重（`dedupFrames`）**，避免高帧率推流压垮本地或云端视觉模型。

#### 端点一览

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/ai/vision/stream/sessions` | 列出当前调用方持有的活跃视频识别会话 |
| `POST /api/ai/vision/stream/sessions` | 创建并启动视频识别会话（返回 `201` 与 `sessionId`） |
| `GET /api/ai/vision/stream/sessions/{sessionId}` | 查询会话统计、`latestResult` 与最近识别历史 `results` |
| `GET /api/ai/vision/stream/sessions/{sessionId}/events` | 订阅实时 SSE 识别结果流（支持 `?afterSeq=0&heartbeatSec=15`） |
| `POST /api/ai/vision/stream/sessions/{sessionId}/frames` | 推送视频帧或 MJPEG 流（支持 JSON `imageBase64`、原始 `image/jpeg`/`image/png`/`image/webp` 二进制、HTTP chunked 单帧或 `multipart/x-mixed-replace` MJPEG 连续流） |
| `POST /api/ai/vision/stream/sessions/{sessionId}/stop` | 停止工作线程、输出汇总并关闭会话 |
| `DELETE /api/ai/vision/stream/sessions/{sessionId}` | 立即停止并删除会话 |

#### 创建会话请求参数（`POST /api/ai/vision/stream/sessions`）

```json
{
  "provider": "auto",
  "prompt": "用一句话描述画面中正在发生的变化。",
  "intervalMs": 1500,
  "dedupFrames": true,
  "changeThreshold": 0.025,
  "emitSkipped": false,
  "includePreviousContext": false,
  "maxHistory": 32
}
```

#### 推流方式说明（`POST /api/ai/vision/stream/sessions/{sessionId}/frames`）

1. **连续图片帧推送**：以 `Content-Type: image/jpeg`（或 `image/webp` / `image/png`）直接发送二进制帧，或发送 JSON `{"imageBase64": "...", "prompt": "...", "force": false, "wait": false}`；支持查询参数 `?prompt=...&force=1&wait=1&waitTimeoutSec=30&afterSeq=0`。设 `wait=1` 时请求阻塞等待该帧分析结果并直接内联返回 `result`（或 `skipped`/`dropped`）。
2. **MJPEG 视频流推送**：以 `Content-Type: multipart/x-mixed-replace; boundary=frame`（定长或 `Transfer-Encoding: chunked`）直接推入标准 MJPEG 流，宿主增量拆帧并按 `intervalMs` 与 `changeThreshold` 持续分析，`GET .../events` 实时收到识别结果。

#### SSE 事件格式（`GET /api/ai/vision/stream/sessions/{sessionId}/events`）

| `event` | 关键 `data` 字段 | 说明 |
| --- | --- | --- |
| `session.ready` | `sessionId`, `provider`, `intervalMs`, `lastSeq` | 订阅建立时立即推送当前状态 |
| `vision.result` | `seq`, `sessionId`, `frameIndex`, `analysisIndex`, `description`, `provider`, `model`, `mode`, `changeScore`, `latencyMs` | 一帧视频画面识别结果 |
| `vision.skipped` | `seq`, `sessionId`, `frameIndex`, `changeScore`, `reason` | 仅当 `emitSkipped: true` 且画面未变化时推送 |
| `vision.error` | `seq`, `sessionId`, `frameIndex`, `error`, `errorCode` | 单帧识别失败（工作线程不中断，继续处理后续帧） |
| `session.closed` | `seq`, `sessionId`, `reason`, `analyzedFrames`, `latestDescription` | 会话关闭并自动结束 SSE |

---

### 3.9 AI 网关错误格式与错误码一览

非流式错误统一返回如下 JSON 结构（HTTP 4xx / 5xx）：

```json
{
  "error": "No TTS provider is configured.",
  "type": "AppError",
  "errorCode": "ai_gateway.tts_not_configured",
  "errorParams": {}
}
```

| `errorCode` | HTTP 状态码 | 含义 |
| --- | --- | --- |
| `ai_gateway.config_unavailable` | `503` | 宿主配置尚未就绪 |
| `ai_gateway.llm_not_configured` | `503` | 未配置 LLM Provider |
| `ai_gateway.llm_empty_response` | `502` | 上游 LLM 未返回内容 |
| `ai_gateway.tts_not_configured` | `503` | 未配置 TTS Provider（或设置为 `none`） |
| `ai_gateway.tts_api_key_required` | `503` | 当前云端 TTS 需要 API Key |
| `ai_gateway.tts_character_required` | `400` | 当前 TTS 后端要求指定带有参考音频的角色 |
| `ai_gateway.character_not_found` | `404` | 指定的 `characterId` / `characterName` 不存在 |
| `ai_gateway.empty_speech_text` | `400` | 文本清洗后无可合成语音内容 |
| `ai_gateway.audio_transcode_unavailable` | `503` | 多段音频拼接或非 WAV 转码缺少 PyAV/NumPy |
| `ai_gateway.tts_synthesis_failed` | `502` | TTS 后端未能生成有效音频 |
| `ai_gateway.vision_unavailable` | `503` | 无原生多模态 LLM 且未就绪独立视觉模型 |
| `ai_gateway.vision_provider_not_found` | `400` | 指定的视觉 `provider` 不存在 |
| `ai_gateway.vision_failed` | `502` | 视觉模型返回空结果 |
| `ai_gateway.asr_provider_not_found` | `400` | 指定的离线/流式 ASR `provider` 不存在 |
| `ai_gateway.asr_unavailable` | `503` | 离线/流式 ASR 模型文件缺失或依赖不可用 |
| `ai_gateway.asr_decode_failed` | `500` / SSE | 后台音频流解码worker报错（通过 `asr.error` 事件通知） |
| `ai_gateway.asr_stream_not_found` / `vision_stream_not_found` | `404` | 指定的流式会话 ID 不存在或已过期清理 |
| `ai_gateway.asr_stream_forbidden` / `vision_stream_forbidden` | `403` | 跨插件或无权操作他人创建的流式会话 |
| `ai_gateway.asr_stream_closed` / `vision_stream_closed` | `409` | 向已结束或已关闭的流式会话推入数据 |
| `ai_gateway.asr_stream_limit` / `vision_stream_limit` | `429` | 活跃流式会话数超出宿主上限（ASR 32 / Vision 16） |
| `ai_gateway.invalid_stream_format` | `400` | 非法流编码、`Content-Length`、Chunked 帧或 Multipart 边界参数 |
| `ai_gateway.t2i_not_configured` | `503` | 未配置 T2I Provider |
| `ai_gateway.t2i_api_key_required` | `503` | 云端 T2I 缺少 API Key |
| `ai_gateway.t2i_provider_not_found` | `400` | 未知的 T2I Provider |
| `ai_gateway.t2i_generation_failed` | `502` | 图像生成失败或结果为空 |
| `ai_gateway.invalid_messages` / `invalid_tts_text` / `invalid_tts_format` / `invalid_speed_factor` / `invalid_image` / `invalid_audio` / `invalid_prompt` / `invalid_parameter` / `invalid_base64` / `missing_payload` | `400` | 请求参数校验失败 |
| `ai_gateway.payload_too_large` | `413` | 请求体超出网关上限（图像/视频帧 16 MiB，单次音频 32 MiB，流式单音频块 4 MiB） |

---

## 4. 宿主共享角色、媒体与其他 HTTP API

### 4.1 `GET /api/characters` — 直接复用宿主人物库

外部应用无需用户二次导入人物，可直接读取宿主人物目录并按需拉取头像/立绘：

| 查询参数 | 返回格式 | 说明 |
| --- | --- | --- |
| 无参数 | `Character[]`（JSON 数组） | 返回完整人物列表（第 0 项固定为内置自设 `id="__self__"`） |
| `?view=revision` | `string` | 返回当前人物库修订号（用于轻量轮询缓存失效） |
| `?view=names` | `string[]` | 仅返回全部人物名称数组 |
| `?name=<character_name>` | `Character` 对象 | 按精确名称获取单个人物；不存在返回 `404` |

**`Character` 核心复用字段**：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `string` | 稳定主键（内置「自设」固定为 `"__self__"`），建议作为外部业务表外键及 TTS `characterId` |
| `name` | `string` | 人物名称 |
| `display_name` | `string` | 显示别名 |
| `color` | `string` | 角色主题代表色 |
| `character_setting` | `string` | 角色详细设定（人设、性格、语言风格），可直接注入系统提示词 |
| `character_brief` | `string` | 精简人物简介 |
| `sprites` | `Array<{path, voice_path, voice_text, ...}>` | 立绘列表（`path` 可配合 `/api/media?path=...` 加载） |
| `portrait_crop` | `{x, y, zoom}` | 头像裁剪框归一化坐标 |
| `portrait_sprite_index` | `number` | 默认头像索引 |
| `avatar_type` / `avatars` | `string` / `object` | 形象格式（`"static"` 或动态模型）及资产索引 |
| `refer_audio_path` | `string` | 默认 TTS 参考音频路径 |
| `prompt_text` / `prompt_lang` | `string` | 参考音频台词与语种 |
| `speech_speed` | `number` | 默认语速倍率 |
| `voice_references` | `Array<{id, path, emotion, trigger_tag, text, lang, ...}>` | 多情绪参考语音条目（可在 `/api/ai/tts/synthesize` 中用 `toneTag` 触发） |

### 4.2 `GET /api/media` 与头像文件读取

- **`GET /api/media?path=<relative_or_approved_path>`**：安全读取角色立绘、背景或参考音频等媒体文件，原生支持 HTTP `Range: bytes=...` 分段与 `Accept-Ranges: bytes`（可直接作为 `<img src>` 或 `<audio src>`，或通过带鉴权 `fetch` 转 `Blob URL`）。
- **`GET /api/avatar/file?model_path=...&path=...`**、**`GET /api/avatar/runtime/file?format=...&path=...`**：读取角色动态模型与运行时静态资源。

> 提醒：从跨域或带鉴权插件 `<iframe>` 加载 `/api/media` 时，如果未使用顶层页面 Cookie，建议 `fetch(url, { headers: { Authorization: "Bearer " + token } }).then(r => r.blob()).then(URL.createObjectURL)` 以确保鉴权头生效。

### 4.3 其他插件可用宿主路由速查

| 路由 | 鉴权要求 | 用途 |
| --- | --- | --- |
| `GET /api/health` | 插件 Token / Master | 健康检查 |
| `GET /api/chat/snapshot` | 插件 Token / Master | 获取当前对话舞台状态快照 |
| `GET /api/chat/runtime-status` | 插件 Token / Master | 获取当前聊天子进程与运行状态 |
| `GET /api/chat/history` | 插件 Token / Master | 读取当前展示对话历史 |
| `POST /api/chat/behavior-command` | 插件 Token / Master | 向活跃 `SessionBehavior` 下发舞台指令 |
| `GET /api/plugins/session-behaviors` | 插件 Token / Master | 获取已注册的 SessionBehavior 贡献 |
| `GET /api/plugins/chat-ui-contributions` | 插件 Token / Master | 获取聊天区与工具栏动作贡献 |
| `GET /api/tasks/{task_id}` | 插件 Token / Master | 查询后台异步任务进度（`ProgressSnapshot`） |
| `POST /api/memory/*`、`POST /api/knowledge/*`、`GET /api/knowledge/*`、`GET/POST /api/perception/*` | **仅 Master Token / 本地宿主** | 记忆、知识库与多模态感知后端（`shp1.` 插件 Token 不在白名单） |

---

## 5. 前端 CSS SDK 接口（`/api/plugins/sdk/*.css`）

当 Python 插件注册 `FrontendPageContribution(..., inject_host_theme=True)`（默认即为 `True`）时，Bridge 会在提供 `.html`/`.htm` 文件时自动在 `<head>` 头部注入：

```html
<link rel="stylesheet" href="/api/plugins/sdk/theme.css">
<link rel="stylesheet" href="/api/plugins/sdk/ui.css">
<script src="/api/plugins/sdk/host-bridge.js"></script>
```

若外部打包工具需要手动引用，也可直接按上述固定路径引入（三个 SDK 资源**无需鉴权**即可读取）。

### 5.1 `/api/plugins/sdk/theme.css` 主题 Token 体系

`theme.css` 由宿主 `tokens.css` + `color.css` + `typography.css` + iframe 基础复位规则自动拼装，核心围绕 `--theme-accent` 种子色与 CSS `light-dark(...)` 实现浅色/深色主题自动切换（跟随宿主的 `--theme-accent`、`color-scheme` 以及 `[data-density="compact"]`）。

#### 可用 CSS Custom Properties 一览

| 分类 | 变量名 |
| --- | --- |
| **主题种子与配色模式** | `--theme-accent`（用户可实时更改，默认 `#d4788e`）；`:root` 自动绑定 `color-scheme` 及 `data-color-scheme="light" \| "dark"` |
| **背景色** | `--color-bg-app`、`--color-bg-sidebar`、`--color-bg-panel`、`--color-bg-input`、`--color-chat-surface`、`--color-chat-toolbar` |
| **浮层与遮罩** | `--color-surface`、`--color-surface-raised`、`--color-surface-hover`、`--color-backdrop`、`--color-scrim` |
| **边框与交互态** | `--color-border`、`--color-border-hover`、`--color-control-hover`、`--color-control-active`、`--color-btn-surface`、`--color-btn-surface-hover` |
| **文本色** | `--color-text-primary`、`--color-text-muted` |
| **强调与状态色** | `--color-accent-primary`、`--color-accent-secondary`、`--color-accent-border`、`--color-accent-border-strong`、`--color-accent-bg`、`--color-accent-bg-hover`、`--color-accent-bg-intense` |
| **语义提示色** | `--color-success`、`--color-success-border`、`--color-warning`、`--color-warning-border`、`--color-danger`、`--color-danger-border`、`--color-danger-border-strong`、`--color-danger-bg`、`--color-danger-bg-hover`、`--color-danger-bg-intense`、`--color-info`、`--color-info-border`、`--color-info-bg` |
| **阴影与焦点** | `--color-shadow`、`--color-shadow-heavy`、`--focus-ring` |
| **圆角与间距** | `--radius-control` (`7px`)、`--radius-panel` (`10px`)、`--radius-toast` (`12px`)<br>`--space-1` (`4px`) ~ `--space-6` (`24px`)（在 `[data-density="compact"]` 下 `--space-3/4/5` 自动紧凑化为 `10px/14px/18px`） |
| **字体、字号与行高** | `--font-settings`、`--font-chat`<br>`--text-xs` (`11px`)、`--text-sm` (`12px`)、`--text-base` (`13px`)、`--text-md` (`14px`)、`--text-lg` (`15px`)、`--text-xl` (`18px`)<br>`--font-normal` (`400`)、`--font-medium` (`520`)、`--font-semibold` (`650`)、`--font-bold` (`700`)<br>`--leading-tight` (`1.25`)、`--leading-snug` (`1.35`)、`--leading-normal` (`1.45`)、`--leading-relaxed` (`1.5`)、`--leading-loose` (`1.65`) |

> **Section 嵌入透明底**：当页面作为 `surface="section"` 嵌入设置页局部区域时，`host-bridge.js` 会自动设置 `html[data-sk-surface="section"]`，`theme.css` 会将 `html`/`body` 背景自动设为 `transparent` 并隐藏外层滚动条，避免双重卡片底色与双滚动条。

### 5.2 `/api/plugins/sdk/ui.css` 内置轻量组件类

插件 UI 可直接使用现代前端框架（React / Vue / Vanilla）并消费上述 CSS 变量，也可直接复用 `ui.css` 提供的 `.sk-*` 语义类与宿主风格对齐：

- **布局容器**：`.sk-stack`（纵向 flex 队列）、`.sk-row`（横向换行 flex 行）
- **卡片与表单**：`.sk-card`、`.sk-card__title`、`.sk-field`、`.sk-label`、`.sk-help`、`.sk-input`、`.sk-select`、`.sk-textarea`
- **按钮**：`.sk-btn`、`.sk-btn--primary`、`.sk-btn--ghost`、`.sk-btn--danger`
- **徽章与空态**：`.sk-badge`、`.sk-empty`

```html
<div class="sk-stack">
  <section class="sk-card sk-stack">
    <h2 class="sk-card__title">快速配置</h2>
    <div class="sk-field">
      <label class="sk-label">练习主题</label>
      <input class="sk-input" placeholder="输入关键词..." />
      <span class="sk-help">自动使用宿主主题与紧凑模式间距</span>
    </div>
    <div class="sk-row">
      <button class="sk-btn sk-btn--primary">开始</button>
      <span class="sk-badge">宿主 LLM 已就绪</span>
    </div>
  </section>
</div>
```

---

## 6. 前端 JS SDK 接口（`/api/plugins/sdk/host-bridge.js`）

### 6.1 iframe 初始 URL 查询参数与 Token 获取

宿主嵌入 `<iframe src="...">` 时会自动注入初始状态 Query 参数：

| Query 参数 | 示例值 | 说明 |
| --- | --- | --- |
| `themeAccent` | `#d4788e` | 当前主题种子色（Hex） |
| `colorScheme` | `dark` \| `light` | 当前明暗色彩方案 |
| `density` | `compact` \| `normal` | 宿主 UI 密度 |
| `lang` | `zh_CN` \| `en` \| `ja` | 宿主当前界面语言 |
| `surface` | `page` \| `section` | 页面渲染形态 |
| `page` | `character` \| `chat-stage` \| ... | 宿主所在页面标识 |
| `slot` | `body` \| `floating` \| `hud` \| ... | 宿主挂载插槽名称 |
| `entityType` / `entityId` | `character` / `<id>` | 当嵌入人物设置/模板页时的实体上下文 |
| `shinsekai_bridge_token` | `shp1....` | 插件作用域鉴权 Token（**建议在首屏加载时读取并缓存在内存**） |

```js
const urlParams = new URLSearchParams(window.location.search);
const bridgeToken = urlParams.get("shinsekai_bridge_token") || "";

async function hostFetch(path, init = {}) {
  const headers = new Headers(init.headers || {});
  if (bridgeToken) {
    headers.set("Authorization", `Bearer ${bridgeToken}`);
  }
  return fetch(path, { ...init, headers });
}
```

### 6.2 `window.ShinsekaiHost` API 全量参考

#### 状态读取与三语 i18n
- `getTheme(): { accent: string, colorScheme: string, density: "compact" | "normal" }`
- `getLanguage(): "zh_CN" | "en" | "ja"`
- `getContext(): { surface: string, page: string, slot: string, entityType: string, entityId: string, extra?: object }`
- `registerMessages(dict)`: 注册页面三语文案字典，例：`window.ShinsekaiHost.registerMessages({ zh_CN: { title: "标题" }, en: { title: "Title" }, ja: { title: "タイトル" } })`，自动触发页面 DOM 翻译与 `section` 高度上报。
- `t(key, values?): string`: 按当前语言格式化 `{param}` 占位符文案。
- `applyI18n(rootEl?)`: 自动替换元素属性：
  - `data-sk-i18n="<key>"` → 更新 `textContent`
  - `data-sk-i18n-placeholder="<key>"` → 更新 `placeholder`
  - `data-sk-i18n-title="<key>"` → 更新 `title`

#### 事件订阅（均返回取消订阅函数 `() => void`；支持 `{ immediate: true }`）
- `onThemeChange(fn, { immediate? })` — 宿主主题/明暗/紧凑模式变化
- `onLocaleChange(fn, { immediate? })` — 宿主界面语言切换
- `onContextChange(fn, { immediate? })` — 宿主实体上下文变化（如切换编辑的人物）
- `onBehaviorState(fn)` — 接收当前 `SessionBehavior` 状态快照（仅路由到匹配 `pluginId` 的页面）
- `onBehaviorEvent(fn)` — 接收插件自定义 `PluginBehaviorEvent`（含 `{ type: "behavior.event", pluginId, eventType, payload, seq }`）
- `onStageMedia(fn, { immediate? })` — 接收舞台当前立绘、发言人、动作序列与可见层快照
- `onLayerChange(fn, { immediate? })` — 接收舞台图层元数据 `{ floating, interactive, layerId?, slot? }`
- `onPresent(fn)` — 接收 `FrontendUIController.present_page` 下发的 `{ presentationId, payload }`

#### 宿主控制与同步
- `setLayerInteractive(interactive: boolean)` — 切换舞台停靠图层是否拦截鼠标事件
- `setLayerFloating(floating: boolean)` — 切换舞台图层为浮动窗（`true`）或停靠插槽（`false`）
- `closeLayer()` — 关闭当前浮动/舞台插件浮层
- `reportHeight()` — （`surface === "section"` 时）主动触发一次自适应高度上报（平时已内置 `ResizeObserver` 自动上报，宿主会在 `[minHeight, maxHeight]` 间平滑 clamp）
- `requestRefresh(targets: string[])` — 通知宿主 React Query 失效并刷新指定缓存域。支持的有效 target：
  - `"agent"`, `"api"`, `"backgrounds"`, `"character-relations"`, `"characters"`, `"chat"`, `"config"`, `"effects"`, `"novel"`, `"plugins"`, `"sections"`, `"sidebar-pages"`, `"slot-contributions"`, `"story-library"`, `"system"`, `"templates"`

#### 定制会话启动页扩展（`window.ShinsekaiHost.setup`）
当插件用于替代对话启动器页面时可使用：
- `getCatalog()` / `onCatalogChange(fn, { immediate? })` — 读取可选人物、预设模板与配置目录
- `getDraft()` / `onDraftChange(fn, { immediate? })` — 读取当前启动配置草稿
- `setDraft(patch: object)` — 向宿主提交启动参数补丁
- `openCharacterPicker(options?): Promise<unknown>` — 唤起宿主原生人物选择器模态框
- `openPresetPicker(options?): Promise<unknown>` — 唤起宿主预设模板选择器
- `launch(overrides?): Promise<unknown>` — 校验并直接启动对话会话

### 6.3 底层 `window.postMessage` 协议与舞台图层 Slots

若不使用 `window.ShinsekaiHost` 封装、直接监听 `window.postMessage`，可按如下协议包格式收发（其中 `type` / `targetOrigin` 均按宿主源严格校验）：

| 消息族（标识字段） | 方向 | 负载示例 |
| --- | --- | --- |
| `__shinsekai: "plugin-host"` | 双向 | 下行：`theme.change`、`locale.change`、`context.change`<br>上行：`{ type: "resize", height }`、`{ type: "refresh", targets }` |
| `__shinsekai: "plugin-page"` | 宿主 → 插件 | `behavior.state`、`behavior.event`、`stage.media`、`layer.change`、`present` |
| `__shinsekai: "plugin-layer"` | 插件 → 宿主 | `setInteractive`、`setFloating`、`close` |
| `__shinsekai: "plugin-setup"` | 双向 | `setup.catalog`、`setup.draft`、`setup.draft.patch`、`setup.picker.characters`、`setup.picker.presets`、`setup.launch`、`setup.response` |
| `__pluginOverlay: "drag"` | 插件 → 宿主（浮动覆盖窗） | `start`、`move`（`{ dx, dy }`）、`end`、`close` |

- **允许的舞台插槽（`PLUGIN_ALLOWED_STAGE_SLOTS`）**：`"backdrop"`、`"cg"`、`"underlay"`、`"scene"`、`"midground"`、`"hud"`、`"floating"`
- **可替换的默认舞台层（`PLUGIN_REPLACEABLE_LAYERS`）**：`"background"`、`"cg"`、`"ambient-back"`、`"sprites"`、`"ambient-front"`、`"scrim"`、`"reaction-bubble"`、`"stats"`

### 6.4 iframe 沙箱与权限声明（`sandbox` & `allow`）

Shinsekai 宿主容器（`PluginIframeHost` 与 `PluginPageOverlay`）统一授予插件页面以下安全边界与硬件/系统权限：

- **`sandbox`**：`"allow-forms allow-same-origin allow-scripts allow-downloads"`
  - 支持交互表单、同源 API 请求、JS 运行以及客户端本地导出/下载学习笔记、存档或备份文件（`Blob URL + <a download>`）。
- **`allow`**：`"microphone; camera; autoplay; clipboard-read; clipboard-write"`
  - 支持通过 `navigator.mediaDevices.getUserMedia({ audio: true, video: true })` 采集麦克风音频与摄像头视频帧，分别推入实时流式识别接口 `/api/ai/asr/stream/*` 与 `/api/ai/vision/stream/*`（或离线接口 `/api/ai/asr/transcribe`）；支持自动播放由 `POST /api/ai/tts/synthesize` 返回的音频以及剪贴板读写。

---

## 7. Python 插件包装与外部项目对接范例

若一个独立的前后端项目（如含有自有 FastAPI/Flask 后端与 React/Vue 前端的独立仓库）希望以**零侵入或低耦合插件形式**进入 Shinsekai，推荐架构如下：

1. **构建插件目录 `plugins/<your_plugin>/`**：
   - `plugin.py`：继承 `sdk.plugin.PluginBase`，在 `initialize(register, plugin_root, host)` 中：
     - 将独立数据目录锁定在 `data_root = host.project_data_dir / "plugins" / self.plugin_id`（不写宿主配置目录或主数据库）。
     - 若插件自带后端服务，在后台子进程或独立回环端口启动该服务，并将 `SHINSEKAI_BRIDGE_URL`、`SHINSEKAI_BRIDGE_TOKEN`（如需要用户配置或内嵌传递）与 `data_root` 通过环境变量传入；同时在 `shutdown()` 中优雅终止子进程。
     - 通过 `register.register_frontend_page(FrontendPageContribution(..., show_in_sidebar=True, inject_host_theme=True))` 注册静态前端产物（`frontend/dist/index.html`），并可选通过 `register.register_frontend_section(...)` 在角色或配置页插入入口卡片。
2. **数据与能力分工建议**：
   - **LLM / 语音识别 / 语音合成 / 图像理解 / 绘图** → 统一调用宿主 `POST /api/ai/*`；无需独立填写任何厂商 API Key，也不需要自己维护 TTS 进程。
   - **人物头像、名称、人设与参考音色** → 启动时读取宿主 `GET /api/characters` 并用 `?view=revision` 按需同步；避免维护第二份重复人物导入包。
   - **业务专属数据**（如单词本、学习进度、SRS 记忆曲线、独立关卡或私域对话流） → 留在插件自有 SQLite / JSON 存储目录（`host.project_data_dir / "plugins" / self.plugin_id`）内自管理。

### 外部应用连接宿主最小自检流程

```python
import httpx

BASE = "http://127.0.0.1:18080"
HEADERS = {"Authorization": f"Bearer {TOKEN}"}

# 1. 探测宿主 AI 能力与 TTS 是否要求绑定人物
caps = httpx.get(f"{BASE}/api/ai/capabilities", headers=HEADERS).json()

# 2. 获取宿主人物列表并选取首位非自设人物
chars = httpx.get(f"{BASE}/api/characters", headers=HEADERS).json()
char = next((c for c in chars if c.get("id") != "__self__"), chars[0])

# 3. 复用宿主 LLM 对话
llm_resp = httpx.post(
    f"{BASE}/api/ai/llm/chat/completions",
    headers=HEADERS,
    json={
        "model": "shinsekai-host",
        "messages": [
            {"role": "system", "content": char.get("character_setting") or f"你是{char['name']}。"},
            {"role": "user", "content": "打个招呼吧！"},
        ],
    },
).json()
reply = llm_resp["choices"][0]["message"]["content"]

# 4. 如 TTS 可用，则使用同一宿主人物的音色合成语音
if caps["tts"]["available"]:
    audio_resp = httpx.post(
        f"{BASE}/api/ai/tts/synthesize",
        headers=HEADERS,
        json={
            "text": reply,
            "characterId": char["id"],
            "format": "wav",
            "responseFormat": "bytes",
        },
    )
    wav_bytes = audio_resp.content
```
