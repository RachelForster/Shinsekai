# Shinsekai 文档目录（Documentation Index）

本目录按主题划分子目录存放 Shinsekai 的用户指南、子系统设计基准、工程规范与版本发布文档，面向**人类开发者与 AI Agent**共同维护。

- 项目英文主页：[README.md](../README.md)
- 项目简体中文主页：[README_zh-CN.md](README_zh-CN.md)
- 开发与架构红线：[AGENTS.md](../AGENTS.md)
- 项目结构与依赖边界：[PROJECT_STRUCTURE.md](PROJECT_STRUCTURE.md)
- 全局架构总览与复用速查：[SYSTEM_ARCHITECTURE_OVERVIEW_zh-CN.md](architecture/SYSTEM_ARCHITECTURE_OVERVIEW_zh-CN.md)
- 贡献指南：[CONTRIBUTING.md](../CONTRIBUTING.md)
- 更新日志：[CHANGELOG.md](../CHANGELOG.md)

> **注**：`docs/` 根目录保留 GitHub Pages 静态站入口（`index.html`、`resources.html`、`robots.txt`、`.nojekyll`）、简体中文 `README_zh-CN.md` 与 `PROJECT_STRUCTURE.md`（供自动化审查策略与外部链接固定引用）。

---

## 面向 AI Agent 的快速查阅路径

动手修改任意模块前，建议按 **`AGENTS.md` → `SYSTEM_ARCHITECTURE_OVERVIEW_zh-CN.md` → 对应专题设计文档** 顺序定位既有抽象与边界红线：

| 你要修改 / 排查的领域 | 首选设计基准文档 |
| --- | --- |
| 全局五端架构、防重复造轮子速查 | [`architecture/SYSTEM_ARCHITECTURE_OVERVIEW_zh-CN.md`](architecture/SYSTEM_ARCHITECTURE_OVERVIEW_zh-CN.md) |
| 目录结构、分层 DAG 依赖与守卫测试 | [`PROJECT_STRUCTURE.md`](PROJECT_STRUCTURE.md) |
| 配置模型、`config/specs/` Provider SSOT、适配器注册 | [`architecture/CONFIG_AND_PROVIDER_SPECS_zh-CN.md`](architecture/CONFIG_AND_PROVIDER_SPECS_zh-CN.md) |
| 存储引擎、`shinsekai.db`、原子落盘与资产打包 | [`architecture/STORAGE_ARCHITECTURE_PLAN_zh-CN.md`](architecture/STORAGE_ARCHITECTURE_PLAN_zh-CN.md) |
| 内置 Prompt YAML、Standalone 同步与全栈 i18n | [`architecture/PROMPT_AND_I18N_ARCHITECTURE_PLAN_zh-CN.md`](architecture/PROMPT_AND_I18N_ARCHITECTURE_PLAN_zh-CN.md) |
| 前端分层、Platform Adapter、表单与样式规范 | [`architecture/FRONTEND_ARCHITECTURE_zh-CN.md`](architecture/FRONTEND_ARCHITECTURE_zh-CN.md) · [`architecture/UI_STYLE_GUIDE_zh-CN.md`](architecture/UI_STYLE_GUIDE_zh-CN.md) |
| Bridge HTTP/WS、鉴权、Tauri 桌面壳与 Iroh P2P | [`architecture/BRIDGE_DESKTOP_AND_REMOTE_ACCESS_zh-CN.md`](architecture/BRIDGE_DESKTOP_AND_REMOTE_ACCESS_zh-CN.md) |
| 聊天 DAG 工作流、回合调度、取消与播放已听结算 | [`chat/CHAT_RUNTIME_AND_WORKFLOW_zh-CN.md`](chat/CHAT_RUNTIME_AND_WORKFLOW_zh-CN.md) |
| LLM 引擎、可插拔格式、工具、MCP 与用量计量 | [`chat/LLM_ENGINE_AND_TOOLS_zh-CN.md`](chat/LLM_ENGINE_AND_TOOLS_zh-CN.md) |
| 聊天舞台图层、换装/心情/关系、导演与回放导出 | [`chat/CHAT_STAGE_AND_COMPANION_DESIGN_zh-CN.md`](chat/CHAT_STAGE_AND_COMPANION_DESIGN_zh-CN.md) |
| 长文档摄取、Novel Theater 与 `SessionBehavior` SDK | [`architecture/DOCUMENT_STAGE_AND_BEHAVIOR_SDK_PLAN_zh-CN.md`](architecture/DOCUMENT_STAGE_AND_BEHAVIOR_SDK_PLAN_zh-CN.md) |
| 长期记忆、艾宾浩斯遗忘、混合向量与资料库 RAG | [`ai/MEMORY_AND_KNOWLEDGE_ARCHITECTURE_zh-CN.md`](ai/MEMORY_AND_KNOWLEDGE_ARCHITECTURE_zh-CN.md) |
| TTS / ASR、本地模型资产、PyTorch 与语音自动准备 | [`ai/SPEECH_AND_MODEL_ASSETS_zh-CN.md`](ai/SPEECH_AND_MODEL_ASSETS_zh-CN.md) |
| 实时屏幕感知、隐私护栏、OCR 与视觉回退链 | [`ai/PERCEPTION_AND_VISION_DESIGN_zh-CN.md`](ai/PERCEPTION_AND_VISION_DESIGN_zh-CN.md) |
| 多形态角色（图/MP4/Live2D/MMD/VRM）、口型与 `.char` | [`avatar/CHARACTER_AVATAR_HIGH_LEVEL_DESIGN_zh-CN.md`](avatar/CHARACTER_AVATAR_HIGH_LEVEL_DESIGN_zh-CN.md) |
| 通用 Agent、权限闸门、quick/deep 档位与角色委托 | [`agent/AGENT_SYSTEM_DESIGN_zh-CN.md`](agent/AGENT_SYSTEM_DESIGN_zh-CN.md) |
| 简化剧情模式与创作工作区 | [`story/SIMPLE_STORY_NODES_zh-CN.md`](story/SIMPLE_STORY_NODES_zh-CN.md) · [`story/STORY_MODE_WORKSPACE_zh-CN.md`](story/STORY_MODE_WORKSPACE_zh-CN.md) |
| 宿主插件平台内部架构 & 第三方开发/对外网关 | [`plugins/PLUGIN_SYSTEM_ARCHITECTURE_zh-CN.md`](plugins/PLUGIN_SYSTEM_ARCHITECTURE_zh-CN.md) · [`plugins/PLUGIN_DEVELOPER_GUIDE.md`](plugins/PLUGIN_DEVELOPER_GUIDE.md) |
| AI 虚拟手机（Event Bus、Intent/Share、插件 App 沙箱，RFC） | [`phone/VIRTUAL_PHONE_ARCHITECTURE_zh-CN.md`](phone/VIRTUAL_PHONE_ARCHITECTURE_zh-CN.md) |
| Android 内嵌 Python（Chaquopy 3.13）与依赖边界 | [`android/ANDROID_EMBEDDED_CHAT_RUNTIME_PLAN_zh-CN.md`](android/ANDROID_EMBEDDED_CHAT_RUNTIME_PLAN_zh-CN.md) |

---

## 目录一览

| 目录 | 主题 | 说明 |
| --- | --- | --- |
| [`architecture/`](architecture/) | 全局架构与跨层基础设施 | 系统总览、目录边界、配置与 Provider SSOT、统一存储、Prompt & i18n、前端跨端适配、Bridge/Tauri/P2P、文档舞台/行为 SDK 与 UI 样式规范 |
| [`chat/`](chat/) | 对话引擎、运行时与舞台演出 | 聊天 DAG 运行时与播放结算、LLM 引擎/格式/工具/MCP/用量计量、聊天舞台图层与伴聊能力 |
| [`ai/`](ai/) | AI 能力子系统 | 长期记忆与知识库、TTS/ASR 与本地模型资产管理、实时屏幕感知与视觉管线 |
| [`avatar/`](avatar/) | 角色形象、立绘与媒体 | 多形态角色架构、AI 立绘与 MiniMax H3、智能标注、MP4 素材、Live2D / MMD / VRM 集成 |
| [`agent/`](agent/) | 通用 Agent（桌面助手与委托） | Agent 系统设计、任务核心、Pi Adapter、应用接入与任务卡、HTTP 业务工具与 Skills |
| [`story/`](story/) | AI 剧本与剧情模式 | 简化剧情节点协议、剧本创作工作区及早期重型设计草案归档 |
| [`plugins/`](plugins/) | 插件平台与宿主 API | 宿主插件平台内部架构、第三方插件开发者指南与宿主 AI 网关 / 前端 SDK 接口规范 |
| [`phone/`](phone/) | AI 虚拟手机（Virtual Phone OS） | 多设备数据模型、因果事件总线与防循环护栏、双模式 Intent / Share Sheet、插件 App 沙箱与内置 App 架构设计（RFC） |
| [`android/`](android/) | Android 与内嵌 Python | 安卓内嵌 Python 聊天运行时集成架构与历史依赖边界审计归档 |
| [`guides/`](guides/) | 用户、创作者与审阅指南 | 新手图形界面教程、聊天工作区、回放导出、皮肤制作、桌面托盘/提醒、ComfyUI 连接与 PR Review 指南 |
| [`releases/`](releases/) | 发布流程、测试与版本说明 | 发布与 Cherry-pick 流程、通用测试计划及各版本 Release Notes |

---

## `architecture/` — 全局架构与跨层基础设施

- [全局系统架构总览与基础设施复用速查](architecture/SYSTEM_ARCHITECTURE_OVERVIEW_zh-CN.md)
- [Shinsekai 项目结构与依赖边界](PROJECT_STRUCTURE.md)（位于 `docs/` 根目录）
- [配置模型、Provider 规格单一事实源与适配器注册体系](architecture/CONFIG_AND_PROVIDER_SPECS_zh-CN.md)
- [统一存储架构规范](architecture/STORAGE_ARCHITECTURE_PLAN_zh-CN.md)
- [统一提示词（Prompt）与全栈国际化（i18n）架构规范](architecture/PROMPT_AND_I18N_ARCHITECTURE_PLAN_zh-CN.md)
- [前端与跨端 Platform Adapter 架构](architecture/FRONTEND_ARCHITECTURE_zh-CN.md)
- [Bridge 传输层、桌面壳与远程访问设计](architecture/BRIDGE_DESKTOP_AND_REMOTE_ACCESS_zh-CN.md)
- [文档驱动舞台底座与会话行为 SDK（SessionBehavior）架构规范](architecture/DOCUMENT_STAGE_AND_BEHAVIOR_SDK_PLAN_zh-CN.md)
- [界面视觉与样式规范（UI Design System）](architecture/UI_STYLE_GUIDE_zh-CN.md)（根目录入口：[`design.md`](../design.md)）
- [Shinsekai 项目结构迁移台账（历史归档）](architecture/PROJECT_STRUCTURE_MIGRATION.md)

## `chat/` — 对话引擎、运行时与舞台演出

- [聊天运行时与 DAG 工作流架构](chat/CHAT_RUNTIME_AND_WORKFLOW_zh-CN.md)
- [LLM 对话引擎、可插拔格式、工具与用量计量设计](chat/LLM_ENGINE_AND_TOOLS_zh-CN.md)
- [聊天舞台、互动能力与伴聊子系统设计](chat/CHAT_STAGE_AND_COMPANION_DESIGN_zh-CN.md)

## `ai/` — AI 能力子系统

- [长期记忆与知识库架构设计](ai/MEMORY_AND_KNOWLEDGE_ARCHITECTURE_zh-CN.md)
- [语音（TTS / ASR）与本地模型资产管理设计](ai/SPEECH_AND_MODEL_ASSETS_zh-CN.md)
- [原创角色音色设计与云端绑定](ai/CHARACTER_VOICE_DESIGN_zh-CN.md)
- [实时屏幕感知与视觉管线设计](ai/PERCEPTION_AND_VISION_DESIGN_zh-CN.md)

## `avatar/` — 角色形象、立绘与媒体

- [多形态角色：高层设计与协作契约](avatar/CHARACTER_AVATAR_HIGH_LEVEL_DESIGN_zh-CN.md)
- [多形态人物形象实现方案（参考）](avatar/CHARACTER_AVATAR_IMPLEMENTATION_PLAN_zh-CN.md)
- [立绘智能生成与 MiniMax H3 接入指南](avatar/CHARACTER_SPRITE_GENERATION_zh-CN.md)
- [立绘智能标注与视觉服务默认配置](avatar/VISION_SPRITE_TAGS_zh-CN.md)
- [MP4 立绘与背景及过渡动画说明](avatar/MP4_MEDIA_zh-CN.md)
- [Live2D 集成说明](avatar/LIVE2D_INTEGRATION_zh-CN.md)
- [MMD / PMX 形象支持](avatar/MMD_INTEGRATION_zh-CN.md)
- [VRM / VRMA 本地接入](avatar/VRM_INTEGRATION_zh-CN.md)

## `agent/` — 通用 Agent（桌面助手与委托）

- [Shinsekai 通用 Agent 系统设计](agent/AGENT_SYSTEM_DESIGN_zh-CN.md)
- [Agent 通用任务核心](agent/AGENT_TASK_CORE_zh-CN.md)
- [Pi Adapter 接入](agent/AGENT_PI_zh-CN.md)
- [Agent 应用接入](agent/AGENT_APP_INTEGRATION_zh-CN.md)
- [Agent 复用 bridge HTTP API](agent/AGENT_BRIDGE_HTTP_TOOLS_zh-CN.md)
- [Agent Skills](agent/AGENT_SKILLS_zh-CN.md)

## `story/` — AI 剧本与剧情模式

- [简化剧情节点协议](story/SIMPLE_STORY_NODES_zh-CN.md)
- [剧本创作工作区](story/STORY_MODE_WORKSPACE_zh-CN.md)
- [Shinsekai AI 剧本系统设计（早期草案 / 历史参考）](story/AI_STORY_SYSTEM_DESIGN_zh-CN.md)

## `plugins/` — 插件平台与宿主 API

- [宿主插件平台内部架构设计（维护者基准）](plugins/PLUGIN_SYSTEM_ARCHITECTURE_zh-CN.md)
- [Plugin Developer Guide（面向第三方插件开发者）](plugins/PLUGIN_DEVELOPER_GUIDE.md)
- [宿主 AI 能力与插件前端接口规范（HTTP / CSS / JS）](plugins/HOST_AI_AND_PLUGIN_API_zh-CN.md)

## `phone/` — AI 虚拟手机（Virtual Phone OS）

- [Shinsekai AI 虚拟手机（Virtual Phone OS）架构设计（RFC）](phone/VIRTUAL_PHONE_ARCHITECTURE_zh-CN.md)

## `android/` — Android 与内嵌 Python

- [安卓内嵌 Python —— 聊天运行时集成架构](android/ANDROID_EMBEDDED_CHAT_RUNTIME_PLAN_zh-CN.md)
- [安卓内嵌 Python —— 三线程聊天运行时逐行审计（历史归档）](android/ANDROID_CHAT_RUNTIME_WORKER_AUDIT_zh-CN.md)
- [安卓内嵌 Python —— AI 核心边界审计（历史归档）](android/ANDROID_EMBEDDED_PYTHON_BOUNDARY_AUDIT_zh-CN.md)

## `guides/` — 用户、创作者与审阅指南

- [图形界面使用指南（新手向）](guides/GUI_USER_GUIDE_zh-CN.md)
- [聊天与模板工作区](guides/CHAT_WORKSPACE_zh-CN.md)
- [聊天历史回放与导出 CUJ](guides/CHAT_REPLAY_CUJ_zh-CN.md)
- [聊天皮肤定义与制作指南](guides/CHAT_UI_THEME_GUIDE_zh-CN.md)
- [托盘、主窗口关闭与自启动/日程管理](guides/DESKTOP_TRAY_zh-CN.md)
- [提醒提示词上下文与角色动作提案](guides/REMINDER_CONTEXT_zh-CN.md)
- [连接 ComfyUI：秋叶整合包、桌面版与官方便携版](guides/COMFYUI_SETUP_zh-CN.md)
- [PR Review 指南](guides/PR_REVIEW_GUIDE_zh-CN.md)

## `releases/` — 发布流程、测试与版本说明

- [Shinsekai 发布流程](releases/RELEASE_PROCESS_zh-CN.md)
- [Shinsekai 通用测试计划](releases/GENERAL_TEST_PLAN_zh-CN.md)
- [桌面端全栈 E2E 测试框架实施计划](releases/DESKTOP_E2E_TEST_PLAN_zh-CN.md)
- 版本发布说明：[2.8.0](releases/2.8.0.md) · [2.7.0](releases/2.7.0.md) · [2.6.0](releases/2.6.0.md) · [2.5.1](releases/2.5.1.md) · [2.5.0](releases/2.5.0.md)
