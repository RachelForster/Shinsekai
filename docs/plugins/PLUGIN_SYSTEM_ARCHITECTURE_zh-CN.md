# 宿主插件平台内部架构设计

> **状态**：生效（宿主维护者内部架构基准）
> **对应源码目录**：`plugin_system/{host,registry,install,update,requirements,publisher}/`、`application/plugins/`、`application/runtime/provider_bindings.py`、`sdk/{plugin,plugin_host_context,manager,ui_extensions}.py`、`sdk/register/`、`frontend_bridge_core/{plugin_auth.py,routes/plugin_routes.py}`
> **单一事实源（SSOT）**：
> - 第三方插件公开契约与注册 API：`sdk/plugin.py`、`sdk/register/`、`sdk/ui_extensions.py`、`sdk/manager.py`
> - 插件启用清单：`data/config/plugins.yaml`（`plugin_system/host/manifest.py`）
> - 插件注册表下载状态：`data/cache/plugin_registry_downloads.json`（`plugin_system/registry/download.py`）
> - 插件作用域令牌与路由白名单：`frontend_bridge_core/plugin_auth.py`
> **关联架构守卫测试**：
> - `test/unit/architecture/test_import_boundaries.py`（禁止 `plugin_system` 导入 `ai`/`application`/`frontend_bridge_core`；禁止 `frontend_bridge_core` 导入 `plugin_system`/`subprocess`/`zipfile`）
> - `test/unit/architecture/test_mobile_boundary.py`（移动端跳过插件平台加载）
> - `test/unit/plugin_system/`、`test/unit/application/plugins/`
> **文档分工**：
> - 面向**第三方插件开发者**的 Python SDK 使用教程 → [`PLUGIN_DEVELOPER_GUIDE.md`](PLUGIN_DEVELOPER_GUIDE.md)
> - 面向**第三方插件 / 外部应用**的 HTTP AI 网关与前端 iframe 接口规范 → [`HOST_AI_AND_PLUGIN_API_zh-CN.md`](HOST_AI_AND_PLUGIN_API_zh-CN.md)
> - 面向**宿主维护者与 AI Agent** 的平台内部实现架构 → **本文**

---

## 1. 核心职责与非目标（Non-goals）

### 核心职责

1. **宿主插件生命周期与依赖反转（`plugin_system/host/` + `sdk/`）**：在不让 `plugin_system/` 反向依赖 `ai/` 或 `application/` 的前提下，通过 `PluginRuntimeBindings` 注入点将插件注册的 AI 适配器、工具、消息处理器、工作流、会话行为与前端 UI 贡献装配到宿主运行时。
2. **安全安装、更新与依赖隔离（`registry/`、`install/`、`update/`、`requirements/`）**：优先拉取经 SHA-256 与大小校验的官方 R2 预构建归档，仅在网络层故障时退回 GitHub 源码包；在冻结版（Portable/安装包）环境中通过 `--target data/plugin_site_packages` 与宿主约束 `-c` 隔离插件依赖，并避免重复安装 PyTorch。
3. **最小权限执行与前端沙箱（`application/plugins/tools.py`、`frontend_bridge_core/plugin_auth.py`）**：为带线程亲和性的插件工具提供单线程执行器（`PluginToolService`），为插件前端 iframe 签发域分离 HMAC 作用域令牌（`shp1.`）并执行严格路由白名单。

### 非目标（Non-goals）

- **不存在 `plugin_system/contributions/` 目录**：贡献注册接口在 `sdk/register/`，收集器在 `sdk/manager.py` 与 `plugin_system/host/service.py`，面向前端的目录投影在 `application/plugins/catalog.py`。
- **宿主源码不得放入 `plugins/`**：`plugins/` 仅承载用户安装或本地开发的插件包。
- **移动端不加载用户插件**：`application/runtime/provider_bindings.py:load_host_plugins()` 与 `application/plugins/session_behaviors.py` 在 `sdk.desktop_only.is_mobile()` 为真时直接短路返回，确保 Android 内嵌 Python 不引入桌面插件及原生依赖。

---

## 2. 跨层架构与启动装配流程

```mermaid
flowchart TD
    SDK["sdk/\nPluginBase / PluginManager / PluginCapabilityRegistry (sdk/register/)\nPluginHostContext (无凭据只读快照) / ui_extensions"]
    PS["plugin_system/\nhost/service.py (PluginRuntimeBindings)\nregistry / install / update / requirements / publisher"]
    APP["application/plugins/ & application/runtime/provider_bindings.py\n装配根注入真实 AI/Tool/Format 绑定 + catalog + install_plugin + PluginToolService"]
    BRIDGE["frontend_bridge_core/\nplugin_auth.py (shp1. HMAC + 白名单) & routes/plugin_routes.py"]

    BRIDGE --> APP
    APP --> PS
    APP --> SDK
    PS --> SDK
```

### 2.1 启动装配顺序（`plugin_system/host/service.py:ensure_plugins_loaded`）

由 `application/runtime/bridge_bootstrap.py`（Bridge 进程）与 `application/chat/runtime/plugin_bridge.py`（聊天子进程）各自调用 `load_host_plugins()`，经 `build_plugin_runtime_bindings()` 注入 `PluginRuntimeBindings` 后执行幂等引导：

1. 将 `plugins/` 与冻结版 `data/plugin_site_packages/` 挂载至 `sys.path`。
2. 创建 `PluginManager`，注册内置插件（`builtin_plugins.py`），读取 `data/config/plugins.yaml` 并按 `priority` 排序实例化启用插件（单插件导入失败记录日志并跳过，不阻断宿主）。
3. 调用每个插件的 `initialize(register, plugin_root, host: PluginHostContext)` 与 `load_own_config_all()`。
4. 通过 `PluginRuntimeBindings` 回调把插件贡献原子应用到各领域注册表（`configure_{llm,tts,asr,t2i}_adapters`、`configure_vision_fallbacks`、`configure_avatar_formats`、`configure_dialog_formats`、`configure_model_assets`、`apply_llm_tools`、`register_mcp_tools`），并缓存 `dialog_media_handlers`、`ui_handlers`、`dag_yaml_paths`、`workflow_contributions` 与 `output_contract_patches`。
5. Bridge 侧绑定运行时调度器（`bind_frontend_ui_runtime`、`bind_frontend_user_input_runtime`、`bind_perception_runtime`、`bind_model_assets_runtime`），停机时经 `unbind_bridge_plugins()` 清空并按逆序 `priority` 调用 `plugin.shutdown()`。

---

## 3. 核心子模块职责（`plugin_system/` & `application/plugins/`）

| 模块 | 职责与关键实现 |
| --- | --- |
| `plugin_system/host/service.py` | 进程级插件宿主协调器；缓存各类贡献、提供 `PluginRuntimeBindings` DI 契约与 `collect_frontend_{config,page,chat_ui,section}_contributions()`。 |
| `plugin_system/host/manifest.py` | 读写 `data/config/plugins.yaml`（增删条目、启停开关、推断包目录）。注：当前直接读写清单 YAML，后续如需纳入 `StorageHub` 应平滑迁移至 `FileDocumentStore`。 |
| `plugin_system/host/user_input.py` | `build_user_input_pipeline()` 串联插件 `user_input_processor` 与 `user_input_trigger`：仅对 `USER_INPUT_SOURCE` 运行处理器链；非用户源（如 `PLUGIN_PROMPT_SOURCE`）跳过处理器并遵守 DND/忙碌回压。 |
| `plugin_system/registry/{catalog,download}.py` | 解析多版本插件市场索引（优先 `downloads.shinsekai.studio/registry/plugin_cache_original.json`，失败回退 GitHub raw，支持 `SHINSEKAI_PLUGIN_REGISTRY_URL`）；原子记录已下载仓库与安装来源到 `data/cache/plugin_registry_downloads.json`。 |
| `plugin_system/install/package.py` | 官方 R2 归档安装器：校验主机白名单（`SHINSEKAI_PLUGIN_PACKAGE_HOSTS`）、`<= 16 MiB` 上限、强制 SHA-256 与字节长度校验、Zip Slip 路径安全检查、`.backup-<uuid>` 原子切换与回滚。严格区分可回退的 `PluginPackageNetworkError` 与硬阻断的 `PluginPackageNonFallbackError`（哈希/主机/大小/压缩包错误绝不降级到 GitHub）。 |
| `plugin_system/update/github.py` | 委托 `core/app_update/github_bundle.py` 执行 `latest`/`head`/`tag` 源码包下载与覆写/合并。 |
| `plugin_system/requirements/install.py` | 复用 `core/runtime_env/{constraints,pip_index,pip_runner,pytorch}`：先执行 PEP 508 本地已装包预检裁剪，加载宿主核心 `-c` 约束，冻结版使用 `<release>/runtime/python.exe` + `--target data/plugin_site_packages`；对 `torch`/`torchvision`/`torchaudio` 做特例分流直接装入内置 runtime 避免重复拷贝。 |
| `plugin_system/publisher/{metadata,validate,submission}.py` | AST 扫描本地插件 `plugin.py` 入口类、读取 `plugin.json`/`shinsekai.plugin.json`/README/Logo、执行提交元数据校验（描述 `<= 200` 字、标签 `<= 5` 个、严格 GitHub HTTPS 链接）并构造 `PLUGIN_PUBLISH.yml` 发布 Issue 链接。 |
| `application/plugins/install_plugin.py` | 编排完整安装/更新事务：优先官方 R2 包 → 安装 `requirements.txt`（失败自动回滚 `.backup-*`）→ 仅网络错误时降级 GitHub → AST 推断入口 → 更新清单与下载记录。 |
| `application/plugins/tools.py` | `PluginToolService`：独占单线程 `ThreadPoolExecutor(max_workers=1, thread_name_prefix="plugin-tools")` 满足 Playwright 等浏览器库线程亲和性，校验工具归属与 Pydantic 参数，并在同一线程执行 `plugin.shutdown()`。 |
| `application/plugins/catalog.py` & `session_behaviors.py` | 聚合本地与市场插件行数据、启停/卸载（清理清单、缓存与 `plugins/<top>` 目录），以及按需列举已注册的 `SessionBehavior`（补充 `custom_page` 注册状态）。 |

---

## 4. 插件安全与令牌沙箱（`frontend_bridge_core/plugin_auth.py`）

```mermaid
sequenceDiagram
    participant UI as 主前端 (Master Token)
    participant Bridge as plugin_routes.py + plugin_auth.py
    participant Iframe as 插件 iframe (/api/plugins/{id}/...)

    UI->>Bridge: 请求加载插件页面/区块
    Bridge->>Bridge: 使用域分离 HMAC 密钥签发 shp1.{b64_id}.{sig}
    Bridge-->>Iframe: 设置路径隔离 Cookie (HttpOnly, SameSite=Strict, Path=/api/plugins/{id}/)
    Iframe->>Bridge: 调用 /api/ai/* 或 /api/plugins/{id}/tools
    Bridge->>Bridge: 校验 HMAC 归属 + is_plugin_route_allowed() 白名单
    Bridge-->>Iframe: 放行授权接口；拒绝 /api/config* / /data/* / /api/agent* / /api/remote* / 跨插件路径
```

- 令牌采用恒定时间校验并具备有界签发缓存（上限 4096）；同时严格拒绝路径点穿越（`..`）与跨插件访问。
- 插件可调用的宿主 AI 网关（`/api/ai/*`）实现位于 `application/ai_gateway/`（LLM / TTS / ASR / T2I / Vision 能力统一封装，不泄露宿主机 API Key）。

---

## 5. 必须复用的既有抽象 & 常见反模式（Do / Don't）

### 必须复用（Do）

- **新增插件可扩展能力点**：在 `sdk/register/` 增加注册接口，在 `PluginRuntimeBindings` 注入宿主回调，在 `core/adapters/registry.py:AdapterRegistry.configure_plugins()` 独立插件桶生效（默认不允许静默覆盖内置适配器）。
- **新增插件前端扩展槽**：在 `sdk/ui_extensions.py`（14 个动作槽、8 个设置/配置区块页、19 个允许图标）或 `sdk/stage_layers.py`（7 个允许舞台槽位）声明并配合对应校验器。
- **插件依赖安装与进程管理**：复用 `core/runtime_env/` 与 `PluginToolService`，不自建裸 `subprocess.run(["pip", ...])`。

### 常见反模式（Don't）

- **不要**在 `plugin_system/` 中导入 `ai/`、`application/` 或 `frontend_bridge_core/`（依赖反转必须走 `PluginRuntimeBindings`）。
- **不要**在官方 R2 归档校验失败（SHA-256、主机名、大小、Zip 穿越）时降级到 GitHub 源码下载（会绕过完整性防线）。
- **不要**把 Master Bridge Token 注入插件 iframe，或将 `/api/config*`、`/api/remote*`、`/data/*` 加入 `plugin_auth.py` 白名单。
- **不要**在 `PluginHostContext` 中加入 API Key 等敏感凭据。

---

## 6. 相关文档

- [Plugin Developer Guide（面向第三方插件开发者）](PLUGIN_DEVELOPER_GUIDE.md)
- [宿主 AI 能力与插件前端接口规范（HTTP / CSS / JS）](HOST_AI_AND_PLUGIN_API_zh-CN.md)
- [文档驱动舞台底座与会话行为 SDK（SessionBehavior）](../architecture/DOCUMENT_STAGE_AND_BEHAVIOR_SDK_PLAN_zh-CN.md)
- [Bridge 传输层、桌面壳与远程访问设计](../architecture/BRIDGE_DESKTOP_AND_REMOTE_ACCESS_zh-CN.md)
