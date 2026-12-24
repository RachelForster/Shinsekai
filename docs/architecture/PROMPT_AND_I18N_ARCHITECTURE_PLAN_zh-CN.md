# Shinsekai 统一提示词（Prompt）与全栈国际化（i18n）架构规范

> **状态**：生效（现行 Prompt 体系与全栈 i18n 基准规范；原 P0–P6 迁移计划已全部落地，前后端硬编码白名单均已清零，保留原文件名以兼容历史外链）
> **对应源码目录**：`sdk/lang.py`、`sdk/exception/types.py`、`ai/llm/template/`（`core/`、`catalog/{zh_CN,en,ja}/*.yaml`、`dialog/`、`extraction/`、`generation/`、`perception/`、`prompts/`、`session/`、`story/`、`sync_standalone.py`）、`i18n/`、`frontend/src/shared/i18n/`、`frontend/src/shared/platform/errors.ts`
> **单一事实源（SSOT）**：
> - 内置提示词文案：`ai/llm/template/catalog/{zh_CN,en,ja}/*.yaml`（6 大受守卫域）→ `python -m ai.llm.template.sync_standalone` → `frontend/src/shared/platform/standalone/ai/generatedTemplateLocales.json`
> - 前端 UI 与结构化错误译文：`frontend/src/shared/i18n/messages/{zh_CN,en,ja}/*.ts`（18 个顶层域切片，每语种 24 个文件）
> - 后端直出通知词条：`i18n/locales/{zh_CN,en,ja}.json`（已裁剪废弃 Qt、`lang` 与 `template_gen`，保留 11 个后端命名空间）
> **关联架构守卫测试**：
> - `test/unit/ai/llm/template/test_catalog_integrity.py`
> - `test/unit/ai/llm/template/test_story_prompts.py`
> - `test/unit/i18n/test_i18n.py`
> - `test/unit/architecture/test_bridge_i18n_contract.py`
> - `test/unit/architecture/test_i18n_boundaries.py`
> - `test/unit/architecture/test_remote_error_i18n_contract.py`
> - `frontend/src/test/architecture/i18nHardcodeBoundary.test.ts`
> - `frontend/src/test/shared/i18n/i18n.test.ts`

---

## 1. 核心职责与非目标（Non-goals）

### 核心职责

1. **两套清晰的单一事实源（Two SSOTs）**：内置 AI 提示词全部归口 `ai/llm/template/catalog/{zh_CN,en,ja}/*.yaml`（YAML 多行块标量，可读性与 diff 友好），前端 UI 文案与跨端错误码译文全部归口 `frontend/src/shared/i18n/messages/{zh_CN,en,ja}/*.ts`。
2. **显式无状态语言流**：除显式声明语种契约锁定的模块外，提示词统一跟随 `SystemConfig.ui_language`（经 `sdk.lang.normalize_lang` 归一化为 `"zh_CN" | "en" | "ja"`），通过 `TemplateContext` 按请求传递 `locale`/`translator`，杜绝模块导入期静态求值与进程全局状态串语种。
3. **安全插值隔离与结构化错误传递**：严格区分受信任的 YAML 词条与非受信任的用户/外部动态内容，防止格式字符串注入；后端与 Bridge 仅传递结构化 `AppError(error_code, params)` 与 `ProgressSnapshot(titleKey/messageKey/errorCode)`，由前端按当前界面语种统一渲染。

### 非目标（Non-goals）

- **禁止在 `.py` 业务代码中编写大段多句自然语言 Prompt**（`@tool(description=...)` 工具契约描述按设计保持内联，且位于明确豁免边界内）。
- **禁止在前端或 Bridge 新增任何未经 i18n 的中文/日文字符串或体系外独立多语字典**。
- **禁止将废弃 Qt 命名空间或 `template_gen` 重新加回 `i18n/locales/*.json`**。

---

## 2. 全栈依赖与数据流

```mermaid
flowchart TD
    SDK["sdk/lang.py & sdk/exception/types.py\n(LocaleCode / Translator / AppError / ProgressSnapshot)"]
    CATALOG["ai/llm/template/catalog/{zh_CN,en,ja}/*.yaml\n6 大受守卫 Prompt 域 (SSOT)"]
    CORE["ai/llm/template/core/\nSection / TextSection / I18nSection / TemplateContext / PromptCatalog / PromptSpec"]
    DOMAINS["ai/llm/template/\ndialog / extraction / generation / perception / prompts / session / story"]
    SYNC["python -m ai.llm.template.sync_standalone (--check)"]
    ST_GEN["frontend/src/shared/platform/standalone/ai/\ngeneratedTemplateLocales.json (只读生成)"]
    APP["application/ & ai/ & frontend_bridge_core/"]
    UI_MSG["frontend/src/shared/i18n/messages/{zh_CN,en,ja}/*.ts\n18 个顶层域切片 (SSOT)"]
    FE["React UI / SchemaDrivenForm / TaskProgress / formatPlatformError"]

    SDK --> CORE
    SDK --> APP
    CATALOG --> CORE
    CORE --> DOMAINS
    DOMAINS --> APP
    CATALOG --> SYNC --> ST_GEN --> FE
    APP -- "JSON + errorCode/errorParams + titleKey/messageKey" --> FE
    UI_MSG --> FE
```

---

## 3. 内置提示词架构（`ai/llm/template/`）

### 3.1 核心原语（`ai/llm/template/core/`）

| 原语 | 源码路径 | 职责与硬约束 |
| --- | --- | --- |
| `Section` / `TextSection` / `I18nSection` | `core/section.py` | 不可变 Composite 树节点。自定义节点只实现 `_render_self(context)` 与 `_resolve_children(context)`，**严禁重写 `render()`**。受信任 YAML 词条用 `I18nSection`；非受信任用户输入、历史记录、角色设定原文、OCR 字幕、资料库正文与异常信息一律用 `TextSection` 或 `json.dumps`，绝不进入 `str.format()`。 |
| `TemplateContext` | `core/context.py` | 携带显式 `locale: LocaleCode = "zh_CN"`、可选 `translator: Translator | None` 与 `.tr(key, **kwargs)`；按请求临时构造，禁止缓存在节点实例或模块全局常量中。 |
| `PromptCatalog` | `core/catalog.py` | 加载 `catalog/{zh_CN,en,ja}/*.yaml`，按点路径键查询并执行受控占位符格式化。 |
| `PromptSpec` & `PromptLanguagePolicy` | `core/prompt_spec.py` | 声明 `system_builder`、`user_builder` 与语种策略：`PromptLanguagePolicy.FOLLOW_UI`（跟随 `ui_language`）或 `PromptLanguagePolicy.LOCKED_CONTRACT`（配合 `locked_locale`，用于受下游小模型/正则/英文动作词强约束的契约，如立绘标签、ComfyUI 动作短语），通过 `resolve_locale()`、`render_system()`、`render_user()` 按需渲染。 |

### 3.2 六大受守卫 Prompt 域与上下文哨兵头

`ai/llm/template/catalog/{zh_CN,en,ja}/` 下维护 6 个受 `test_catalog_integrity.py` 强制三语对齐（文件集、点路径键集与 `{placeholder}` 变量 100% 一致，总键数 `>= 240`，其中 `dialog >= 83`）的 YAML 域：

| 域 | 典型组装模块 | 覆盖场景 |
| --- | --- | --- |
| `dialog` | `dialog/`（含 `sections/`、`directed_lines.py`、`format_context.py`、`patches.py`、`wardrobe_notes.py`） | 主对话系统提示词、自设提示、字段约束、多格式输出协议与服装提示 |
| `session` | `session/`（`context_blocks.py`、`compact.py`、`dialog_repair.py`、`reminder.py`、`agent_reports.py`、`cg_prompt.py`、`novel_theater.py`、`outfit_context.py`、`playback.py`、`speak_check.py`、`stage_cues.py`、`stage_notes.py`、`tts_style.py`、`voice_references.py`） | 上下文压缩、格式修复、舞台导演、CG 提示、小说剧场、定时提醒、委托任务回报与系统注入块 |
| `extraction` | `extraction/`（记忆、资料库、小说角色表 `novel_cast.py`） | 长期记忆提取、资料库抽取与小说选角提取 |
| `generation` | `generation/`（角色设定、立绘、动态/过渡、声音标注 `voice_annotation.py`、皮肤设计 `chat_theme_design.py`） | 角色生成、立绘提示词规划、聊天皮肤 AI 生成与多语翻译 |
| `perception` | `perception/`（屏幕感知、云端摘要、RP 上下文 `rp_context.py`、文本反射 `text_reflex.py`） | 实时屏幕感知、OCR 摘要、语音风格与 RP 注入 |
| `story` | `story/`（`author.py`、`guidance.py`、`assessment.py` 等） | 简化节点剧本生成、运行时引导与回合评估 |

- **系统注入块统一哨兵头（`ai/llm/template/session/context_blocks.py`）**：上下文注入块统一采用固定 ASCII 协议头（如 `[Shinsekai:memory]`、`[Shinsekai:knowledge]`、`[Shinsekai:outfit]`、`[Shinsekai:relation]`、`[Shinsekai:state]`、`[Shinsekai:tasks]`），便于下游解析、去重与三语解耦。
- **跨层 `core/perception/` 协作**：`core/perception/cache/formatter.py` 位于 `core/` 层（禁止导入 `ai/`），通过接收注入的 `translate: Translator | None`（由 `ai/llm/template/perception/rp_context.py` 提供基于 Catalog 的译者）保持依赖单向。
- **Standalone 同步机制**：运行 `python -m ai.llm.template.sync_standalone` 将 `dialog.*` 全部键、16 个 `STANDALONE_SESSION_KEYS` 与 10 个 `STANDALONE_GENERATION_KEYS` 同步导出至 `frontend/src/shared/platform/standalone/ai/generatedTemplateLocales.json`；修改任意 catalog YAML 后必须同步执行并以 `--check` 验收。
- **模块独立性与导入期守卫**：`ai/llm/template/{core,extraction,generation,perception,prompts,session,story}` 不得导入 `application`、`config`、`core`、`frontend_bridge_core`（`dialog` 不得导入 `application`、`frontend_bridge_core`），且 AST 守卫禁止在模块顶层调用 `.render()` / `.render_system()` / `.render_user()`。

---

## 4. 全栈 UI 与错误消息国际化（i18n）

### 4.1 前端三语切片字典（`frontend/src/shared/i18n/`）

- **18 个顶层域切片**：`messages/{zh_CN,en,ja}.ts` 各汇总 18 个域切片（`shell`、`settings`、`llmRouting`、`chat`、`perception`、`character`、`relation`、`sprites`、`novel`、`story`、`knowledge`、`agent`、`plugins`、`workspace`、`onboarding`、`operations`、`platform`、`remote`；磁盘上每语种共 24 个 `.ts` 文件，其中 `chat` 与 `settings` 下进一步拆分子切片文件）。
- **编译期 + 测试期双重校验**：TypeScript `NoDuplicateMessageSliceKeys` 在编译期阻止跨切片重名键；`frontend/src/test/shared/i18n/i18n.test.ts` 验证三语域集、键集与 `{param}` 占位符完全一致；`i18nHardcodeBoundary.test.ts` 的 `LOCKED_FRONTEND_CJK_ALLOWLIST` 已清零（`[]`）。
- **统一消费入口**：
  - 组件调用 `useI18n()` / `useOptionalI18n()`；
  - 表单 Schema（`shared/form-schema.ts`、`entities/config/schema.ts`）统一使用 `*Key` 属性，由 `SchemaDrivenForm.tsx` 翻译；
  - 后台任务状态（`TaskProgress.tsx`）映射 `task.phase.*`、`task.packageStatus.*`、`task.depStatus.*`；
  - 持久化内部枚举值（如 `"硅基流动"`、`"透明场景"`、`"默认"`、内置自设默认名 `"自设"`）保持存储键不变，仅在展示层经 `shared/i18n/domainLabels.ts` 本地化。

### 4.2 结构化错误、任务快照与 Python `i18n/` 边界

- **统一结构化错误与后台任务**：业务与 Bridge 统一抛出 `AppError(error_code, params=..., fallback_message=..., http_status=...)` / `bridge_error(exc_cls, state, code, ...)` 或带 `reasonCode` 的 `DownloadError`（`sdk/exception/types.py`）；后台任务通过 `ProgressSnapshot` / `TaskResponse` 的 `titleKey`/`titleParams`、`messageKey`/`messageParams`、`errorCode`/`errorParams` 传递结构化信息（Bridge 任务统一使用 `task.bridge.*` 键，由 `test/unit/architecture/test_bridge_i18n_contract.py` 强制校验三语对齐）；前端经 `httpTransport.ts`、`formatPlatformError(error, t)`（`shared/platform/errors.ts`）、`TaskProgress.tsx` 与 `resolveStructuredMessage()`（`shared/i18n/structuredMessage.ts`）按客户端当前语言统一翻译。
- **Bridge 零 CJK 守卫**：`test/unit/architecture/test_i18n_boundaries.py` 中 `LOCKED_BRIDGE_CJK_FILES = frozenset()`（仅 `frontend_bridge_core/transport/agent_http_tools.py` 中的内联 LLM 工具描述豁免），并明文禁止 `.startswith("找不到")` / `.startswith("请")` 等中文前缀分支。
- **Python `i18n/locales/*.json` 边界**：已裁剪 `template_gen` 与废弃 Qt 命名空间（`lang`、`nav`、`plugins`、`api`、`char`、`bg`、`toolbar`、`template`、`tools`，由 `test_catalog_integrity.py` 锁定禁回流），并已将 `bridge.err` 与 `bridge.task` 全部迁入前端 `frontend/src/shared/i18n/messages/{zh_CN,en,ja}/{platform,shell}.ts`（由 `test_bridge_i18n_contract.py` 锁定禁回流），当前保留 11 个后端直出命名空间（`main`、`dialog`、`desktop`、`common`、`tool_confirmation`、`download`、`bridge`、`presenter`、`handler`、`validator`、`crud`），并由 `test/unit/i18n/test_i18n.py` 强制校验三语键集合/占位符完全一致及零孤儿/零悬空键。后端本地化优先传显式 `locale` 调用 `tr_in_bundle(key, locale, **kwargs)` 或 `bind_language(locale)`，避免依赖进程全局 `_current`。

---

## 5. 必须复用的既有抽象 & 常见反模式（Do / Don't）

### 必须复用（Do）

- **新增内置 Prompt**：在 `ai/llm/template/catalog/{zh_CN,en,ja}/<domain>.yaml` 三语同步添加词条，用 `I18nSection` + `TextSection` + `PromptSpec` 组装，按需运行 `python -m ai.llm.template.sync_standalone`。
- **注入动态会话上下文**：复用 `ai/llm/template/session/context_blocks.py` 与标准 `[Shinsekai:<domain>]` 哨兵头。
- **返回业务异常与任务进度**：抛出 `AppError(error_code, params=...)` 并在前端三语词条补齐 `error.<error_code>`；进度使用 `ProgressSnapshot` 结构化键。
- **展示持久化枚举键**：使用 `frontend/src/shared/i18n/domainLabels.ts`。

### 常见反模式（Don't）

- **不要**在 `.py` 模块顶层调用 `.render()` / `.render_system()` / `.render_user()`，防止导入时锁死默认语言。
- **不要**把用户输入、角色设定原文、OCR 字幕或异常堆栈传入 `I18nSection` 或 `str.format()`（会导致 `{}` 格式注入崩溃）。
- **不要**通过中文错误信息子串/前缀做分支判断，也不要在 `frontend_bridge_core/` 或 `frontend/src/` 新增裸中文/日文文案。
- **不要**手工修改 `frontend/src/shared/platform/standalone/ai/generatedTemplateLocales.json`。
- **不要**在 `frontend/src/features/` 中另建体系外独立多语字典文件。

---

## 6. 相关文档

- [全局系统架构总览](SYSTEM_ARCHITECTURE_OVERVIEW_zh-CN.md)
- [前端与跨端 Platform Adapter 架构](FRONTEND_ARCHITECTURE_zh-CN.md)
- [LLM 对话引擎、可插拔格式、工具与用量计量](../chat/LLM_ENGINE_AND_TOOLS_zh-CN.md)
- [AGENTS.md 开发与架构约束](../../AGENTS.md)
