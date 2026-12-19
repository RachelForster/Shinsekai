# Plugin Developer Guide

> **Status**: Active (Third-party plugin developer guide for `sdk/`)
> **中文版完整文档**: [Shinsekai 插件开发规范](https://plugins.shinsekai.studio/docs/plugin) · [宿主 AI 能力与插件前端接口规范（HTTP / CSS / JS）](HOST_AI_AND_PLUGIN_API_zh-CN.md)
> **Host Maintainers / AI Agents**: For internal host plugin platform architecture (`plugin_system/`, `application/plugins/`, `plugin_auth.py`), see [`PLUGIN_SYSTEM_ARCHITECTURE_zh-CN.md`](PLUGIN_SYSTEM_ARCHITECTURE_zh-CN.md).

This guide covers the public Shinsekai plugin SDK and stays aligned with `PluginCapabilityRegistry` in `sdk/register/`. If documentation and source ever drift, treat the modules under `sdk/` as the source of truth.

## Table of Contents

- [SDK Surface & Compatibility Boundaries](#sdk-surface--compatibility-boundaries)
- [Part 1 — Overview, Lifecycle & Registry Surface](#part-1--overview-lifecycle--registry-surface)
- [Part 2 — Frontend UI Extensions, Host Bridge & Auth Isolation](#part-2--frontend-ui-extensions-host-bridge--auth-isolation)
- [Part 3 — AI Adapters, Formats, Tools & Message Pipeline](#part-3--ai-adapters-formats-tools--message-pipeline)
- [Part 4 — Lifecycle Hooks, Workflows, Output Contracts & Session Behaviors](#part-4--lifecycle-hooks-workflows-output-contracts--session-behaviors)
- [Part 5 — Model Assets, Real-Time Perception & Logging](#part-5--model-assets-real-time-perception--logging)
- [Part 6 — Worked Example, Scaffolding, Dependencies, Testing & Wrap-Up](#part-6--worked-example-scaffolding-dependencies-testing--wrap-up)

---

## SDK Surface & Compatibility Boundaries

`sdk/` sits at the bottom of Shinsekai's layered dependency DAG (`sdk/` never imports host layers such as `ai`, `application`, `config`, `core`, `frontend_bridge_core`, or `plugin_system`). Because of that architectural role, `sdk/` contains **three distinct categories** of modules — third-party plugin authors should only rely on the **Public Plugin SDK**:

| Category | Modules | Stability & Intended Audience |
| --- | --- | --- |
| **Public Plugin SDK** | `sdk.plugin`, `sdk.register`, `sdk.plugin_host_context` (`PluginHostContext`), `sdk.types`, `sdk.ui_extensions`, `sdk.frontend_ui`, `sdk.frontend_user_input`, `sdk.adapters` (`llm`, `tts`, `asr`, `t2i`, `vision`, `avatar`, `dialog_format`), `sdk.tool_registry`, `sdk.tool_protocol`, `sdk.hooks`, `sdk.chat_init`, `sdk.chat_lifecycle`, `sdk.messages`, `sdk.handlers`, `sdk.graph`, `sdk.session_behavior`, `sdk.casting`, `sdk.model_assets`, `sdk.perception`, `sdk.asset_tags`, `sdk.logging`, `sdk.lang`, `sdk.chat_ui_theme`, `sdk.cli` | **Stable plugin contract.** Documented below and guarded by compatibility tests. |
| **Host-Internal Cross-Layer Contracts** | `sdk.agent`, `sdk.host.{file_io,path_utils,url_safety,process_guard,process_platform,validators,llm_runtime,voice_lang}`, `sdk.adapters.{storage,memory,session,llm_response}`, `sdk.exception` | **Internal host DAG contracts.** Shared between `config/`, `core/`, `ai/`, `application/`, and `frontend_bridge_core/`. Do not couple third-party plugins to these unless explicitly extending a host port. |
| **Deprecated Qt Compatibility Shims** | `SettingsUIContribution`, `ToolsTabContribution`, `ChatUIContribution`, `PluginSettingsUIContext`, `ChatUIContext` (in `sdk.types`, `sdk.plugin_host_context`, `sdk.chat_ui_context`), `TTSOutputMessage` (alias for `PresentationMessage`), `tts_handler` kwarg | **Load-compatibility only.** Kept importable so legacy plugins initialize without crashing. The React/Tauri host never invokes Qt `build` callbacks or renders Qt contributions. |

> **Root lazy exports:** `import sdk` exposes common public symbols lazily via `__getattr__` so CLI tools (`python -m sdk.cli`) stay lightweight. Prefer explicit submodule imports (for example `from sdk.plugin import PluginBase`) in plugin code.

---

## Part 1 — Overview, Lifecycle & Registry Surface

### What a plugin is

Plugins are ordinary Python packages under `plugins/<package>/`, loaded from `data/config/plugins.yaml`, and executed **in-process** with the host. They are **not** a security boundary.

### How the host uses your code

1. **Load** the manifest and import each `entry` → `PluginBase` subclass.
2. **Construct** plugins with `cls()` (no constructor arguments).
3. **Call** `initialize(register, plugin_root, host)` in **priority** order (lower `priority` runs first).
4. **Merge** everything registered on `register` (`PluginCapabilityRegistry`, alias `PluginRegister`) into host factories, tool lists, hook dispatchers, session behaviors, and UI contribution lists — see `plugin_system/host/service.py` and `sdk/manager.py`.
5. **Shut down**: on host exit, `shutdown()` is called on each plugin in **reverse** priority order (higher `priority` first). Exceptions are logged and ignored.

You need a **full restart** after changing `plugins.yaml` (unlike MCP save-and-apply).

### `PluginBase` surface

| Member | Kind | Required | Default | Notes |
| --- | --- | --- | --- | --- |
| `plugin_id` | property | **yes** (abstract) | — | stable unique id, e.g. `com.example.myplugin` |
| `plugin_version` | property | no | `"0.1.0"` | semver string |
| `plugin_name` | property | no | derived from `plugin_id` | human-readable title in the plugin manager |
| `plugin_description` | property | no | `""` | short blurb; hidden on the card when empty |
| `plugin_author` | property | no | `""` | author/vendor; hidden when empty |
| `enabled` | property | no | `True` | return `False` to skip initialization entirely |
| `priority` | property | no | `100` | lower initializes earlier; shutdown runs in reverse |
| `initialize(register, plugin_root, host)` | method | **yes** (abstract) | — | register all capabilities here |
| `shutdown()` | method | no | no-op | called on host shutdown, reverse priority order |

### Manifest and `entry`

- **Path:** `data/config/plugins.yaml` — YAML **list** of dicts with at least `entry`, optional `enabled` (default `true`).
- **Explicit class (recommended):** `plugins.my_pkg.plugin:MyPkgPlugin`
- **Module + `Plugin` attribute:** `plugins.my_pkg.plugin` expects `Plugin = class`.
- **Other keys** in YAML become `PluginDescriptor.extra`; the host does not inject `extra` into `initialize` — use `plugin_root` or files under `data/plugins/` for plugin state.
- Registry-installed entries may omit the `plugins.` prefix; the host's `normalize_manifest_entry` adds it automatically.
- A broken entry (import error, bad class) is logged and skipped; other plugins load normally.

### `PluginHostContext`

`PluginHostContext` (from `sdk.plugin_host_context`), passed as `host` into `initialize`, provides a read-only, secret-free snapshot of host settings:

- `ui_language: str`, `voice_language: str`
- `base_font_size_px: int`, `theme_color: str`
- `selected_llm_provider: str`, `tts_provider: str`, `live_room_id: str`
- `project_data_dir: Path`, `huggingface_cache_dir: Path`

It exposes **no** `ConfigManager`, API keys, tokens, base URLs, or global save APIs.

### Registry surface at a glance

| Member on `PluginCapabilityRegistry` | Kind | Purpose |
| --- | --- | --- |
| `register_llm_adapter` | method | LLM backend class → `LLMAdapterFactory` |
| `register_tts_adapter` | method | TTS backend class → `TTSAdapterFactory` |
| `register_asr_adapter` | method | ASR backend class → `ASRAdapterFactory` |
| `register_t2i_adapter` | method | T2I backend class → `T2IAdapterFactory` |
| `register_vision_fallback` | method | Optional image-understanding fallback for text-only LLMs |
| `register_avatar_format` | method | Pluggable avatar model format (`ModelAssetAdapter`) |
| `register_dialog_format` | method | Pluggable LLM dialog output format (`DialogOutputFormat`) |
| `register_llm_tool` | method | Callback `(ToolManager) -> None` for imperative tool registration |
| `register_message_handler` | method | Optional `MessageHandler` / `UIOutputMessageHandler` |
| `register_user_input_trigger` | method | Hook `trigger(emit_user_text)` for alternate input sources |
| `register_user_input_processor` | method | `(str) -> str \| None` filter before `UserInputMessage` |
| `register_frontend_config_page` | method | React-renderable schema config page (`settings` or `tools`) |
| `register_frontend_page` | method | Plugin-owned static HTML page served in a sandboxed iframe |
| `register_frontend_chat_ui` / `register_frontend_action` | method | JSON-only action button in Chat or Workspace slots (`register_frontend_action` is an alias) |
| `register_frontend_section` | method | Schema or iframe section embedded inside an existing workspace page |
| `frontend_ui()` | controller | Returns plugin-scoped `FrontendUIController` (`present_page` / `dismiss_page`) |
| `frontend_user_input()` | controller | Returns plugin-scoped `FrontendUserInputController` (`submit_text`) |
| `register_workflow` | method | Selectable workflow YAML with optional `ChatOutputContract` |
| `register_dag_yaml` | method | Convenience wrapper delegating to `register_workflow` |
| `register_output_contract_patch` | method | Patch an existing LLM output contract (fields, requirements) |
| `register_session_behavior` | method | Register a `SessionBehavior` stage controller |
| `register_model_asset` | method | Declare a named Hugging Face model asset owned by the plugin |
| `model_assets()` | controller | Returns plugin-scoped `ModelAssetsController` (`status` / `download`) |
| `perception()` | controller | Returns plugin-scoped `PerceptionController` (`push_state` / `push_event` / `push_frame`) |
| `register_init_chat_hook` | method | One-time, weighted, cancellable work during chat runtime startup |
| `register_before_chat_hook` | method | Modify request-local `messages`, `tools`, `generation_kwargs` before LLM call |
| `register_message_added_hook` | method | Observation hook after a message is appended to history |
| `register_before_compact_hook` | method | Hook before LLM history compaction summary (can append instructions) |
| `register_chat_session_hook` | method | Observe chat session lifecycle milestones (`ChatSessionEvent`) |
| `register_chat_process_hook` | method | Observe bridge-owned chat child-process transitions (`ChatProcessEvent`) |
| `register_compact_hook` | deprecated | Legacy pre-compaction hook receiving raw message list; prefer `register_before_compact_hook` |
| `register_settings_ui` | deprecated | Qt compatibility metadata only; never rendered |
| `register_tools_tab` | deprecated | Qt compatibility metadata only; never rendered |
| `register_chat_ui_widget` | deprecated | Qt compatibility metadata only; never rendered |

Adapter registration stores the **class** (not an instance); registering the same provider name again overwrites the earlier one, including built-ins. Frontend contributions automatically inherit `plugin_id` / `plugin_version` from the initializing plugin when omitted (`None` or `""`).

---

## Part 2 — Frontend UI Extensions, Host Bridge & Auth Isolation

> **Full HTTP / CSS / JS Reference:** See [宿主 AI 能力与插件前端接口规范（`HOST_AI_AND_PLUGIN_API_zh-CN.md`）](HOST_AI_AND_PLUGIN_API_zh-CN.md) for the complete `/api/ai/*` AI Gateway contracts, CSS theme tokens, `window.ShinsekaiHost` JS SDK, and iframe/CORS integration details.

All plugin UI in Shinsekai runs inside the React/Tauri frontend through JSON-safe schemas, allowlisted host actions, or isolated static-page iframes. Plugins cannot inject raw HTML, JavaScript, React nodes, or arbitrary CSS into the host shell.

### `register_frontend_config_page(contribution)`

Use this when the React settings or tools center should render your plugin's schema-driven configuration page (`FrontendConfigContribution` from `sdk.types`).

```python
from pathlib import Path

from sdk.types import FrontendConfigAction, FrontendConfigContribution
from sdk.ui_extensions import load_plugin_locales


def initialize(self, register, plugin_root: Path, host) -> None:
    locales = load_plugin_locales(plugin_root / "locales")

    def load_values() -> dict:
        return {"mode": "local", "endpoint": ""}

    def save_values(values: dict) -> None:
        save_my_config(plugin_root / "config.json", values)

    register.register_frontend_config_page(
        FrontendConfigContribution(
            page_id="my_plugin.settings",
            title="My Plugin",
            kind="settings",  # "settings" | "tools"
            description="Configure the example plugin.",
            restart_hint="Reload the plugin after changing these values.",
            schema=[
                {
                    "id": "main",
                    "title": "Main",
                    "fields": [
                        {
                            "key": "mode",
                            "label": "Mode",
                            "type": "select",
                            "defaultValue": "local",
                            "options": [
                                {"label": "Local", "value": "local"},
                                {"label": "Remote", "value": "remote"},
                            ],
                        },
                        {
                            "key": "endpoint",
                            "label": "Endpoint URL",
                            "type": "url",
                            "visibleWhen": {"mode": "remote"},
                        },
                    ],
                }
            ],
            i18n=locales,
            load_values=load_values,
            save_values=save_values,
            actions=[
                FrontendConfigAction(
                    id="test",
                    label="Test connection",
                    variant="primary",       # "primary" | "ghost" | "danger"
                    confirm="",              # non-empty → confirmation dialog before running
                    run=lambda values: {"ok": True, "message": "Connected."},
                )
            ],
            order=120.0,
        )
    )
```

Key details:
- **Supported field types:** `boolean`, `integer`, `json`, `number`, `password`, `select`, `text`, `textarea`, and `url`.
- **Conditional visibility:** `visibleWhen` (e.g. `{"mode": "remote"}`) hides a field in the UI whenever draft values do not match while preserving stored values.
- **Localization (`i18n` + `load_plugin_locales`):** `load_plugin_locales(dir)` reads `zh_CN.json`, `en.json`, and `ja.json` safely under `dir`. Each language map can override `title`, `description`, `restartHint`, `groups.<group_id>.title` / `description`, and `groups.<group_id>.fields.<key>.{label, description, placeholder, options}`.
- **`actions` (`FrontendConfigAction`):** Rendered next to Save. `run(values)` receives the current form values and may return a dict forwarded to the frontend.

### `register_frontend_page(contribution)`

Ship a self-contained static web page (typically `plugins/<package>/frontend/dist/index.html`) when a plugin needs custom UI beyond the schema renderer. The host serves static files strictly from the entry file's directory and embeds the page in an iframe.

```python
from pathlib import Path

from sdk.types import FrontendConfigContribution, FrontendPageContribution


def initialize(self, register, plugin_root: Path, host) -> None:
    page_id = "my_plugin.dashboard"

    register.register_frontend_config_page(
        FrontendConfigContribution(
            page_id=page_id,
            title="My Tool",
            kind="tools",
            schema=[...],
            load_values=load_values,
            save_values=save_values,
        )
    )
    register.register_frontend_page(
        FrontendPageContribution(
            page_id=page_id,
            title="My Tool",
            kind="tools",
            entry=(Path(__file__).parent / "frontend" / "dist" / "index.html").as_posix(),
            nav_icon="gamepad",       # from PLUGIN_UI_ICONS; unknown falls back to "puzzle"
            nav_label="My Tool",
            show_in_sidebar=True,     # pin a shortcut in the main app sidebar
            inject_host_theme=True,   # auto-inject /api/plugins/sdk/{theme.css,ui.css,host-bridge.js}
            order=80.0,
        )
    )
```

If you register a `FrontendConfigContribution` with the same `page_id` and `kind`, the page can read schema + values via `/api/plugins/<plugin_id>/ui` and save to `/api/plugins/<plugin_id>/ui/<page_id>/config`.

### `register_frontend_action` / `register_frontend_chat_ui`

`register_frontend_action` and `register_frontend_chat_ui` are identical aliases accepting `FrontendChatUIContribution` (alias `FrontendActionContribution`). They contribute host-rendered buttons or icon buttons into Chat and Workspace header slots.

#### Supported slots (`PLUGIN_ACTION_SLOTS`)

- **Chat slots (`PLUGIN_CHAT_ACTION_SLOTS`):**
  - `chat-dialog-actions`, `chat-history-actions`, `chat-input-actions`, `chat-output`, `chat-toolbar`, `chat-top-toolbar` (always rendered `icon-only`), `chat-workspace-actions`
- **Workspace slots (`PLUGIN_WORKSPACE_ACTION_SLOTS`):**
  - `app-topbar-actions`, `character-header-actions`, `api-header-actions`, `background-header-actions`, `effect-header-actions`, `system-header-actions`, `template-header-actions`
- **Allowed `icon` values (`PLUGIN_UI_ICONS`):**
  - `"book"`, `"bot"`, `"brush"`, `"database"`, `"file"`, `"gamepad"`, `"globe"`, `"image"`, `"info"`, `"layers"`, `"play"`, `"puzzle"`, `"settings"`, `"sliders"`, `"smartphone"`, `"sparkles"`, `"terminal"`, `"wand"`, `"wrench"`

#### Action forms & `FrontendActionContext`

An action can be either:
1. A declarative **page opener**: `action={"type": "open-plugin-page", "page_id": "dashboard", "mode": "overlay"}` (`mode`: `"navigate"` or `"overlay"`), or
2. A Python **callback** `def run(ctx: FrontendActionContext) -> Mapping[str, Any] | str | None:` (legacy zero-arg `lambda: ...` callbacks also remain supported). `FrontendActionContext` carries `slot`, `page`, `entity_type`, `entity_id`, `locale`, and sanitized `extra`.

```python
from sdk.register import PluginCapabilityRegistry
from sdk.types import FrontendActionContext, FrontendActionContribution


def initialize(self, register: PluginCapabilityRegistry, plugin_root, host) -> None:
    def insert_dice(ctx: FrontendActionContext) -> dict:
        return {
            "kind": "success",
            "message": "Inserted dice command.",
            "insertText": "/roll 1d100",
            "insertMode": "append",  # "append" | "prepend" | "replace" (chat-input-actions only)
            "refresh": ["chat"],
        }

    register.register_frontend_action(
        FrontendActionContribution(
            contribution_id="my-plugin.roll",
            slot="chat-input-actions",
            title="Roll 1d100",
            icon="wand",
            presentation="icon-only",  # "button" | "icon-only"
            variant="ghost",
            action=insert_dice,
            order=40,
        )
    )
```

Normalized callback return fields (sanitized by the bridge):
- `kind`: `"success"` | `"info"` | `"warning"` | `"error"`
- `message`: string (up to 1000 chars); `i18nMessage`: `{ "zh_CN": "...", "en": "...", "ja": "..." }`
- `refresh`: list of allowlisted UI refresh targets (`"agent"`, `"api"`, `"backgrounds"`, `"character-relations"`, `"characters"`, `"chat"`, `"config"`, `"effects"`, `"novel"`, `"plugins"`, `"sections"`, `"sidebar-pages"`, `"story-library"`, `"system"`, `"templates"`)
- `chat-input-actions` only: `insertText` / `i18nInsertText` (up to 4000 chars) and `insertMode` (`"append"`, `"prepend"`, `"replace"`)
- `chat-workspace-actions` only (with `kind="success"`): `conversationId` to launch/switch a conversation (set `external_launch=True` if launching outside the main workspace)

### `register_frontend_section(contribution)`

Embed a schema block (`renderer="schema"`) or an auto-resizing iframe (`renderer="iframe"`) directly inside an existing host management or settings page (`FrontendSectionContribution` from `sdk.ui_extensions` / `sdk.types`).

Supported `page` → `slot` pairs (`PLUGIN_SECTION_PAGE_SLOTS`):
- `"character"` → `{"body", "top-grid"}`
- `"api"` → `{"body"}`
- `"background"` → `{"body"}`
- `"effect"` → `{"body"}`
- `"system"` → `{"body"}`
- `"template"` → `{"main", "sidebar"}` (passing `"body"` normalizes to `"main"`)
- `"chat-turn-settings"` → `{"body"}`
- `"chat-config"` → `{"body"}`

```python
from sdk.types import FrontendConfigAction, FrontendSectionContext, FrontendSectionContribution


def initialize(self, register, plugin_root, host) -> None:
    def load_values(ctx: FrontendSectionContext) -> dict:
        return {"enabled": True, "character": ctx.entity_id}

    def save_values(values: dict, ctx: FrontendSectionContext) -> dict:
        save_character_flag(ctx.entity_id, bool(values.get("enabled")))
        return {"kind": "success", "message": "Saved.", "refresh": ["sections"]}

    register.register_frontend_section(
        FrontendSectionContribution(
            section_id="my_plugin.character_extra",
            page="character",
            slot="body",
            title="Extra Character Options",
            renderer="schema",
            schema=[
                {
                    "id": "main",
                    "title": "Options",
                    "fields": [{"key": "enabled", "label": "Enabled", "type": "boolean"}],
                }
            ],
            load_values=load_values,
            save_values=save_values,
            actions=[FrontendConfigAction(id="sync", label="Sync", run=lambda vals, ctx: "OK")],
            order=100.0,
        )
    )
```

For `renderer="iframe"`, set `page_id` to a `FrontendPageContribution` registered by the same plugin; `min_height` is clamped to `80..1200` and `max_height` to `min_height..1600`.

### Host-injected iframe SDK (`window.ShinsekaiHost`)

When `FrontendPageContribution.inject_host_theme=True` (the default), the host injects three assets into `<head>` once:
- `/api/plugins/sdk/theme.css` — host CSS variables (`--theme-accent`, `--color-bg-app`, `--color-bg-panel`, `--color-bg-input`, `--color-text-primary`, `--color-text-muted`, `--color-accent-primary`, `--space-*`, `--radius-*`, `--text-*`, and transparent section surface styling when `data-sk-surface="section"`).
- `/api/plugins/sdk/ui.css` — optional host-matched utility classes (`.sk-stack`, `.sk-row`, `.sk-card`, `.sk-card__title`, `.sk-field`, `.sk-label`, `.sk-help`, `.sk-input`, `.sk-select`, `.sk-textarea`, `.sk-btn`, `.sk-btn--primary`, `.sk-btn--ghost`, `.sk-btn--danger`, `.sk-badge`, `.sk-empty`).
- `/api/plugins/sdk/host-bridge.js` — exposes `window.ShinsekaiHost`:
  - `getTheme()`, `getLanguage()`, `getContext()` (`{ surface, page, slot, entityType, entityId }`)
  - `registerMessages({ zh_CN: {...}, en: {...}, ja: {...} })`, `t(key, values)`, `applyI18n(rootEl?)` (automatically updates elements with `data-sk-i18n`, `data-sk-i18n-placeholder`, and `data-sk-i18n-title`)
  - `onThemeChange(fn, { immediate })`, `onLocaleChange(fn, { immediate })`, `onContextChange(fn, { immediate })`
  - `onBehaviorState(fn)`, `onBehaviorEvent(fn)`, `onPresent(fn)`
  - `reportHeight()`, `requestRefresh(targets)`

### Runtime page presentation & user input controllers

Plugins that need to surface asynchronous overlays or inject a user message from a bridge action can retain scoped controllers during `initialize()`:

```python
from pathlib import Path

from sdk.plugin import PluginBase
from sdk.types import FrontendPageContribution


class MyPlugin(PluginBase):
    @property
    def plugin_id(self) -> str:
        return "com.example.myplugin"

    def initialize(self, register, plugin_root: Path, host) -> None:
        self.frontend_ui = register.frontend_ui()
        self.frontend_user_input = register.frontend_user_input()
        register.register_frontend_page(
            FrontendPageContribution(
                page_id="dashboard",
                title="Plugin Dashboard",
                kind="tools",
                entry=(Path(__file__).parent / "frontend" / "dist" / "index.html").as_posix(),
            )
        )

    def show_notice(self, notice_id: str, title: str) -> None:
        # Payload must be a JSON-safe mapping <= 16 KiB; mode is "overlay".
        self.frontend_ui.present_page(
            page_id="dashboard",
            presentation_id=f"notice:{notice_id}",
            payload={"view": "notice", "title": title},
        )

    def hide_notice(self, notice_id: str) -> None:
        self.frontend_ui.dismiss_page(f"notice:{notice_id}")

    def send_prompt(self, text: str) -> None:
        # Submits a non-empty text turn (<= 64 KiB UTF-8) to the active Chat runtime.
        self.frontend_user_input.submit_text(text)
```

In your iframe, listen either via `window.ShinsekaiHost.onPresent(fn)` or directly via `window.addEventListener("message", ...)` checking `event.source === window.parent` and `event.data?.__shinsekai === "plugin-page"` / `type === "present"`.

### Plugin bridge token isolation

Iframe requests are authenticated with an HMAC-signed `shinsekai_plugin_token` cookie scoped strictly to `Path=/api/plugins/<plugin_id>/` (`HttpOnly; SameSite=Strict`), plus safe read-only GET endpoints (`/api/health`, `/api/chat/snapshot`, `/api/chat/runtime-status`, `/api/chat/history`, `/api/characters`, `/api/plugins/session-behaviors`, `/api/plugins/chat-ui-contributions`, `/api/media`, `/api/avatar/file`, `/api/avatar/runtime/file`, `/api/plugins/sdk/*`). One plugin's page cannot invoke another plugin's `POST` endpoints or host mutation routes.

### Chat UI theme mods (`sdk.chat_ui_theme`)

Customizing Chat UI visual themes without writing a Python plugin is supported by `sdk.chat_ui_theme`:

```bash
python -m sdk.chat_ui_theme validate ./my-theme
python -m sdk.chat_ui_theme pack ./my-theme -o my-theme.zip
```

See [docs/guides/CHAT_UI_THEME_GUIDE_zh-CN.md](../guides/CHAT_UI_THEME_GUIDE_zh-CN.md) for manifest fields and token bounds.

### Deprecated Qt registration methods

`register_settings_ui(SettingsUIContribution)`, `register_tools_tab(ToolsTabContribution)`, and `register_chat_ui_widget(ChatUIContribution)` remain accepted so legacy plugins still load, but the host never invokes their `build` callbacks or renders them. Migrate to `register_frontend_config_page`, `register_frontend_section`, `register_frontend_page`, and `register_frontend_chat_ui` / `register_frontend_action`.

---

## Part 3 — AI Adapters, Formats, Tools & Message Pipeline

### Adapter classes: schemas and merged kwargs

Registering an adapter adds a **class** to host factories. Users select backends and enter credentials in React **Settings**; values are merged at construction time by `config.adapter_extra_kwargs.filter_kwargs_for_ctor` (or passed in full if `__init__` accepts `**kwargs`).

| Kind | UI Selection & Config Storage | Constructor & Schema Notes |
| --- | --- | --- |
| **LLM** | API Settings → `llm_provider` (case-sensitive exact match). Persisted in `data/config/api.yaml` (`llm_extra_configs[<provider>]`). | Subclass `LLMAdapter` (`sdk.adapters.llm`). Do not read API keys inside `initialize()`. |
| **TTS** | API Settings → `tts_provider` (lowercase slug). Persisted in `data/config/api.yaml` (`tts_extra_configs[<slug>]`). | Subclass `TTSAdapter` (`sdk.adapters.tts`). Match ctor params to `merged_tts_factory_kwargs`. |
| **ASR** | System Settings → `asr_provider` + `api.yaml` (`asr_extra_configs[<slug>]`). | Subclass `ASRAdapter` (`sdk.adapters.asr`). Fixed base ctor: `__init__(self, language: str, callback: TranscriptionCallback)`. |
| **T2I** | API Settings → `t2i_provider` (lowercased). Persisted in `data/config/api.yaml` (`t2i_extra_configs[<provider>]`). | Subclass `T2IAdapter` (`sdk.adapters.t2i`). |

- **`get_config_schema()`** (optional `@classmethod`): returns `{field_key: meta_dict}` with `type` (`"str"` | `"int"` | `"float"` | `"bool"`), `label`, `default`, `secret`, `min`, `max`, `step`, `choices` (list of strings).
- **Capabilities on adapter bases**:
  - `LLMAdapter`: `supports_native_vision` (bool property), `supported_chat_params` / `get_supported_chat_params()`, `get_unsupported_chat_params(provider)`, `response_codec`, `supports_streaming_tools`, `assistant_message_metadata(reasoning)`, `cancel()`.
  - `TTSAdapter`: `supports_inline_voice_tags` (bool property), `supports_voice_instruction` (bool property), `wait_until_ready(timeout_seconds=None)`.
  - `ASRAdapter`: `finish()` (flush buffered final transcript), `finish_hold(cancel=False) -> bool` (return `True` to keep warm resources paused between push-to-talk holds).
  - `T2IAdapter`: `supports_reference_images = False` class attribute (opt in when `generate_image` supports `reference_image_path`).

#### Minimal adapter examples

```python
# 1) LLM Adapter
from sdk.adapters.llm import LLMAdapter

class EchoLLMAdapter(LLMAdapter):
    def chat(self, messages: list, stream: bool = False, **kwargs):
        for m in reversed(messages or []):
            if isinstance(m, dict) and m.get("role") == "user":
                return m.get("content") or ""
        return "…"

# register.register_llm_adapter("MyEchoLLM", EchoLLMAdapter)
```

```python
# 2) TTS Adapter
from sdk.adapters.tts import TTSAdapter

class SilenceTTSAdapter(TTSAdapter):
    def generate_speech(self, text, file_path=None, **kwargs):
        return None

    def switch_model(self, model_info):
        return None

# register.register_tts_adapter("my-silent-tts", SilenceTTSAdapter)
```

```python
# 3) ASR Adapter
from sdk.adapters.asr import ASRAdapter

class NoopAsrAdapter(ASRAdapter):
    def start(self) -> None: ...
    def stop(self) -> None: ...
    def get_status(self) -> str: return "idle"
    def pause(self) -> None: ...
    def resume(self) -> None: ...

# register.register_asr_adapter("my_noop_asr", NoopAsrAdapter)
```

```python
# 4) T2I Adapter
from typing import Any, Dict, Optional
from sdk.adapters.t2i import T2IAdapter

class StubT2IAdapter(T2IAdapter):
    def generate_image(self, prompt: str, file_path: Optional[str] = None, **kwargs) -> Optional[str]:
        return None

    def switch_model(self, model_info: Dict[str, Any]) -> None:
        return None

# register.register_t2i_adapter("my_stub_t2i", StubT2IAdapter)
```

### `register_vision_fallback(provider, factory, available, *, priority=100)`

Register an optional image-understanding backend used automatically when the active LLM has `supports_native_vision == False`. Lower `priority` runs first; if `available()` returns `False` or raises, the host tries the next candidate.

```python
from sdk.adapters.vision import VisionAdapter


class MyVisionAdapter(VisionAdapter):
    def describe(self, image_bytes: bytes, prompt: str) -> str:
        return f"Described {len(image_bytes)} bytes for {prompt!r}"


def initialize(self, register, plugin_root, host) -> None:
    register.register_vision_fallback(
        "my-vision",
        factory=MyVisionAdapter,
        available=lambda: True,
        priority=50,
    )
```

### `register_avatar_format(format_id, factory, *, label="", priority=100)`

Register a custom animated avatar model format (`ModelAssetAdapter`, `ModelCapabilities`, `ModelFiles`, optional `ModelRuntimeInstaller` from `sdk.adapters.avatar`). `format_id` becomes a `Character.avatar_type` value (`"static"` is reserved).

```python
from pathlib import Path
from sdk.adapters.avatar import ModelAssetAdapter, ModelCapabilities, ModelFiles


class CustomAvatarAdapter(ModelAssetAdapter):
    format_id = "myfmt"
    capabilities = ModelCapabilities(mouth=True, blink=True, motion=False, sampling="single")

    def inspect(self, source: Path) -> ModelFiles:
        return ModelFiles(entry=source, files=(source,))

    def parse_state(self, model: Path, value: object) -> dict:
        return dict(value) if isinstance(value, dict) else {}

    def state_files(self, model: Path, state: dict) -> tuple[Path, ...]:
        return ()


# register.register_avatar_format("myfmt", CustomAvatarAdapter, label="MyFmt", priority=100)
```

### `register_dialog_format(format_or_id, factory=None, *, label="", priority=100)`

Register a custom LLM dialog output format (`DialogOutputFormat`, `DialogStreamParser`, `DialogFormatPromptContext`, `DialogOutfitHintContext`, `DialogOutfitHint`, `DialogPlayerHintContext` from `sdk.adapters.dialog_format`). Built-in IDs are `DEFAULT_DIALOG_FORMAT_ID` (`"json_v1"`), `XML_DIALOG_FORMAT_ID` (`"xml_v1"`), and `RENPY_DIALOG_FORMAT_ID` (`"renpy_v1"`).

A `DialogOutputFormat` implements `create_stream_parser()`, `parse_complete(raw)`, and `validate(raw)`, and may optionally override `render_label`, `can_parse`, `serialize`, `render_schema_hint`, `render_requirements`, `render_outfit_hint`, `render_player_hint`, `render_format_reminder`, `render_tool_protocol`, `render_tools_intro`, and `render_repair_prompt`.

### LLM tools (`@tool`, `register_llm_tool`, `ToolNotReady`)

Prefer module-level `@tool` from `sdk.tool_registry` (the host runs `apply_registered_tools` **before** imperative `register_llm_tool` callbacks). Import your tool module during `initialize()` if tools live in a separate file.

```python
from sdk.tool_effects import ToolEffects
from sdk.tool_registry import ToolNotReady, notify_tool_ready, tool

@tool(
    name="example_lookup",     # defaults to function name
    description="…",           # defaults to docstring
    group="example",           # defaults to "default"
    risk="low",                # "low" | "medium" | "high"
    effects=ToolEffects.of("read", subject="example.catalog"),  # optional
)
def example_lookup(query: str) -> dict:
    return {"query": query}


@tool(name="example_read", group="example", paths=("file_path",))
def example_read(file_path: str) -> dict:
    ...
```

`effects` (from `sdk.tool_effects`) says what a call does, and decides whether it runs directly or asks the user first:

| Kind | Meaning | The user is asked |
| --- | --- | --- |
| `read` | only reads | no |
| `state` | changes only the companion's own conversation state | no |
| `write` | changes the user's files, characters, plugins, settings or another system | yes |
| `send` | sends data off this machine or to a third party | yes |
| `cost` | may be billed | yes |

A tool whose effects depend on one argument declares them per value with `OperationEffects("action", {"list": ToolEffects.of("read")}, otherwise=ToolEffects.of("write"))`. Without `effects` the host goes by `risk`: `low` runs directly, anything else asks. A `medium` or `high` risk is a floor: a call your `effects` would let run directly still asks.

`paths` (optional) names the parameters that take a local file or folder path. When the desktop assistant calls the tool, the host resolves those values (relative ones against the app's working folder) and asks the user before a path outside the assistant's authorized folders is used; the tool then receives the checked absolute path. Undeclared parameters are only recognized conservatively (by a path-like name or an unmistakable local path value), so declare every path parameter. Imperatively registered tools can call `sdk.tool_registry.declare_tool_paths(func, ("file_path",))` before `register_function`.

For imperative registration based on `plugin_root` or dynamic config:

```python
from sdk.tool_protocol import ToolManager

def _register_extra_tools(tm: ToolManager) -> None:
    def roll_report(sides: int = 6) -> str:
        return f"Rolled {sides}-sided die."

    tm.register_function(roll_report, name="roll_report", description="Roll a die.")

# register.register_llm_tool(_register_extra_tools)
```

`ToolManager.execute(name, arguments_json)` matches the host boundary: pass JSON strings (`json.dumps(...)`) and parse returned JSON strings (`json.loads(...)`).

#### Slow model loading tools: `ToolNotReady`

When a `@tool` depends on a model that loads slowly, start background loading and raise `ToolNotReady("...")`. The host's `ToolExecutor` returns `{"status": "loading", "message": "..."}` to the LLM and enforces a group-level cooldown (default: 300 s for `"memory"`, 600 s for `"vision"`, 120 s for others). When loading finishes, call `notify_tool_ready(group, message)` to clear the cooldown and notify the chat UI. Never import `ai.tools` directly.

### `register_message_handler(dialog_media_handler=..., ui_handler=...)`

Extend dialog-media preparation (`MessageHandler` for `LLMDialogMessage`) and/or UI presentation (`UIOutputMessageHandler` for `PresentationMessage`). First handler with `can_handle` wins; optional lifecycle methods are `init()`, `pre_process()`, `handle()`, `post_process()`. Legacy `tts_handler=` remains accepted.

Note that `LLMDialogMessage` exposes canonical fields `name` / `text` / `asset_id` (while accepting aliases `character_name` / `speech` / `sprite` when parsing LLM JSON).

### `register_user_input_trigger` & `register_user_input_processor`

- `register_user_input_trigger(trigger)`: `trigger(emit_user_text)` receives `emit_user_text: Callable[[str], None]` to inject text from external sources (hotkeys, live danmaku, serial ports, etc.).
  - Text emitted this way is shown to the user as their own message. To send a **hidden instruction** to the LLM instead (proactive/heartbeat prompts, supervision nudges), call `emit_user_text(text, source=PLUGIN_PROMPT_SOURCE)` with `from sdk.messages import PLUGIN_PROMPT_SOURCE`. Hidden prompts are never echoed to the dialog box, the visible history, or memory ingestion, are never merged into a pending user batch, never interrupt a reply in progress, and skip every user-input processor. Only the explicit `source=` marks a prompt as hidden; the host never guesses from the text.
  - `PLUGIN_PROMPT_SOURCE` means the character speaks up **on her own**. The host drops such a prompt under do-not-disturb and while the computer shows the user is busy (a call, a full-screen program, the system's do-not-disturb), and the character may decide to stay silent. `emit_user_text` then returns `False`: treat it as "not now" and try again later, not as an error.
  - For something the user asked for (a study reminder, an alarm) use `PLUGIN_REQUEST_SOURCE` (`"plugin_request"`): hidden in the same way, but never held back.
  - Hosts released before `source=` existed reject the keyword with `TypeError`. A plugin that must also run there can fall back to the old call:

    ```python
    try:
        emit_user_text(message, source="plugin_prompt")
    except TypeError:
        emit_user_text(message)
    ```

- `register_user_input_processor(processor)`: `(raw: str) -> str | None` transforms user text or returns `None` to drop the message (raising also drops and logs). Processors only see genuine user input (`source` left as `"user"`); hidden plugin prompts bypass them.

---

## Part 4 — Lifecycle Hooks, Workflows, Output Contracts & Session Behaviors

### Lifecycle hooks

```python
from sdk.chat_init import InitChatContext
from sdk.chat_lifecycle import ChatProcessContext, ChatProcessEvent, ChatSessionContext, ChatSessionEvent
from sdk.hooks import BeforeChatContext, BeforeCompactContext, MessageAddedContext
from sdk.register import PluginCapabilityRegistry


def initialize(self, register: PluginCapabilityRegistry, plugin_root, host) -> None:
    def before_compact(context: BeforeCompactContext) -> None:
        context.add_instruction("Preserve active quest items in the summary.")

    def message_added(context: MessageAddedContext) -> None:
        print(context.session_id, context.turn_seq, context.role)

    def before_chat(context: BeforeChatContext) -> None:
        context.messages.append({"role": "system", "content": "Temporary plugin context."})

    def init_chat(context: InitChatContext) -> None:
        context.report(0.0, "Preparing plugin model.", phase="plugin-model")
        context.raise_if_cancelled()
        context.report(1.0, "Plugin model ready.", phase="plugin-model")

    def on_session_ready(context: ChatSessionContext) -> None:
        print("Session ready:", context.session_id)

    def on_process_stopped(context: ChatProcessContext) -> None:
        print("Process stopped:", context.pid, context.exit_code)

    register.register_before_compact_hook(before_compact)
    register.register_message_added_hook(message_added)
    register.register_before_chat_hook(before_chat)
    register.register_init_chat_hook(init_chat, label="plugin-model", weight=2.0, critical=False)
    register.register_chat_session_hook(ChatSessionEvent.READY, on_session_ready)
    register.register_chat_process_hook(ChatProcessEvent.STOPPED, on_process_stopped)
```

| Context / Event | Fields & Semantics |
| --- | --- |
| `BeforeCompactContext` | `messages`, `older_messages`, `recent_messages`, `session_id`, `up_to_seq`, `extra_instructions`, `.add_instruction(text)` |
| `MessageAddedContext` | Observation snapshot: `role`, `message`, `messages`, `session_id`, `turn_seq` |
| `BeforeChatContext` | Request-local mutable `messages`, `tools`, `generation_kwargs`, `stream` (not persisted back to history) |
| `InitChatContext` | `service`, `session_id`, `character_names`, `tts_provider`, `voice_language`, `memory_enabled`, `runtime_mode`, `headless`, `host`, `metadata`, `cancellation`, `cancelled`, `report()`, `phase_started()`, `phase_completed()`, `raise_if_cancelled()` |
| `ChatSessionEvent` / `ChatSessionContext` | Non-vetoing session milestones (`CONNECTED`, `READY`, `CLOSING`, `ENDED`, `FAILED`) with `event`, `session_id`, `launch_id`, `reason`, `error` |
| `ChatProcessEvent` / `ChatProcessContext` | Non-vetoing bridge process milestones (`STARTING`, `STARTED`, `STOPPING`, `STOPPED`, `FAILED`) with `event`, `session_id`, `pid`, `exit_code`, `reason`, `error`, `launch_id` |

Hook exceptions are caught and logged except `init_chat`: non-critical `init_chat` failures log and continue, while `critical=True` aborts chat startup. Cancellation always aborts remaining initialization hooks.

### Runtime workflows (`DagNode`, `register_workflow`, `register_dag_yaml`)

Runtime workflows are YAML DAGs (`nodes`, `edges`, `exports`) loaded via `application.runtime.workflow`. Only one workflow runs at a time (`--workflow path.yaml`, default `assets/system/workflow/default.yaml`, or `headless.yaml` under `--headless`). Plugin workflows registered via `register_workflow(WorkflowContribution(...))` or `register_dag_yaml(path)` become selectable candidates.

Topology validation rejects **cycles, fan-in, and fan-out**. `DagNode` (`sdk.graph`) is passive by default (`start`/`stop`, `astart`/`astop` are no-ops unless overridden); nodes referencing other nodes by constructor parameter should resolve them in `configure(nodes)` and implement `to_config()` for YAML round-trips.

### Output contract patching (`OutputContractPatch`)

Plugins can customize the default dialog JSON contract (`"default.dialog.v1"`) via `register_output_contract_patch(OutputContractPatch(...))` without replacing the workflow:

- `OutputFieldSpec(key, type="string", description="", required=False, aliases=())`
- `RequirementSpec(id, text, order=100.0, enabled=True)`
- `FieldPatch(description=None, required=None, type=None, enum=None)` (`None` / `""` keeps existing description)
- `RequirementPatch(mode="append"|"prepend"|"replace"|"remove", text="")`
- `OutputContractPatch(id, target_contract, priority=100.0, field_patches=..., add_fields=..., remove_fields=..., requirement_patches=..., add_requirements=...)`
- `ChatOutputContract(id, json_schema, requirements=(), target_export="llm.output", stream_mode="json_object"|"json_lines"|"json_array", format_id="json_v1")`

Stable requirement IDs for `requirement_patches`: `r_format`, `r_cname`, `r_sprite`, `r_non_sprite`, `r_scene`, `r_bgm`, `r_speech`, `r_array`, `r_speech_max_chars`, `r_dialog_max_items`, `r_narration`, `r_choice_pos`, `r_choice_format`, `r_choice_balance`, `r_stats`, `r_cg`, `r_translate`, `r_effect`, `r_cot`. Core fields `character_name`, `speech`, and `sprite` cannot be removed.

### Session behaviors & casting (`sdk.session_behavior`, `sdk.casting`)

`SessionBehavior` lets a plugin own branch-scoped stage state, interaction policies, HUD/options, custom user-input interception, async transitions, and character casting inside a chat session.

```python
from sdk.casting import CastBinding, CastingMap
from sdk.session_behavior import (
    BaseSessionBehavior,
    BehaviorCommand,
    BehaviorOption,
    BehaviorStateEnvelope,
    BehaviorTransition,
    InteractionPolicy,
    SessionBehaviorContribution,
    SessionBehaviorInitContext,
)


class MyGameBehavior(BaseSessionBehavior):
    behavior_id = "my_plugin.story_game"

    def build_initial_state(self, context: SessionBehaviorInitContext) -> dict:
        return {"phase": "intro", "casting": {"bindings": []}}

    def describe_state(self, state: dict, state_version: int) -> BehaviorStateEnvelope:
        return BehaviorStateEnvelope(
            behavior_id=self.behavior_id,
            state_version=state_version,
            stage_policy=InteractionPolicy(
                hide_input_layer=False,
                playback_end_action="show_options",  # "idle" | "auto_advance" | "show_options"
                allow_free_text_interject=True,
                allow_unbound_speakers=True,
                window_topbar="auto",  # "auto" (follow background) | "show" | "hide"
            ),
            hud={"phase": state.get("phase", "intro")},
            options=(BehaviorOption(id="next", label="Continue", action="advance"),),
        )

    def handle_command(self, command: BehaviorCommand, *, state: dict, state_version: int, branch_id: str):
        if command.action == "advance":
            next_state = {**state, "phase": "act_1"}
            return BehaviorTransition(next_state=next_state)
        return super().handle_command(command, state=state, state_version=state_version, branch_id=branch_id)


# In PluginBase.initialize:
# register.register_session_behavior(
#     SessionBehaviorContribution(
#         behavior_id="my_plugin.story_game",
#         factory=lambda ctx: MyGameBehavior(),
#         name="Story Game",
#         description="Turn-based interactive scene behavior.",
#     )
# )
```

Key primitives in `sdk.session_behavior` and `sdk.casting`:
- `SessionRuntimePort`: host callbacks injected via `SessionBehaviorInitContext.runtime` and `on_runtime_bound(runtime)` (`complete_llm`, `list_characters` → `CharacterSummaryView`, `deliver_dialogs`, `commit_async_transition`, `present_plugin_page`, `dismiss_plugin_page`, `emit_custom_event`).
- Lifecycle hooks on `BaseSessionBehavior`: `build_initial_state`, `on_runtime_bound`, `on_session_ready`, `on_user_input` (returning `UserInputInterceptResult` or `None`), `describe_state`, `handle_command` (returning `BehaviorTransition` or `CommandResolution`), `on_playback_idle`, `on_before_compact`, `get_casting_map`, `on_state_restored` (`BehaviorStateSnapshotLike`), `on_shutdown`.
- `CommandIdempotencyCache` and `parse_behavior_command` for optimistic concurrency (`expectedStateVersion`) and duplicate command handling.
- `CastBinding` & `CastingMap`: map speaker names/aliases to bound host characters while cleanly passing unbound NPCs through.

---

## Part 5 — Model Assets, Real-Time Perception & Logging

### Model assets (`sdk.model_assets`)

Plugins that download Hugging Face snapshots should declare assets with `register_model_asset(...)` and manage them through `register.model_assets()` (`ModelAssetsController`), so downloads share the host cache directory, token configuration, locks, and Settings UI progress tracking.

```python
from sdk.model_assets import ModelAssetContribution


def initialize(self, register, plugin_root, host) -> None:
    register.register_model_asset(
        ModelAssetContribution(
            asset_id="my_plugin.encoder",
            repo_id="org/my-encoder",
            title="My Encoder",
            allow_patterns=("*.json", "*.safetensors"),
            required_file_groups=(("config.json",), ("model.safetensors",)),
        )
    )
    self._assets = register.model_assets()

# Later in runtime or an init_chat hook:
# status = self._assets.status(asset_id="my_plugin.encoder")
# if not status.get("ready"):
#     self._assets.download(asset_id="my_plugin.encoder", on_progress=...)
```

Note:
- Host-reserved IDs (`RESERVED_HOST_MODEL_ASSET_IDS`: `"asr.faster-whisper"`, `"huggingface.repo"`, `"memory.embedding"`, `"perception.vlm"`, `"vision.moondream"`) cannot be overwritten by `register_model_asset`.
- Module-level helpers (`inspect_huggingface_model`, `download_huggingface_model`, `inspect_registered_model_asset`, `download_registered_model_asset`) are also available when operating outside a plugin-owned `asset_id`.

### Real-time perception (`sdk.perception`)

Plugins capturing structured game telemetry, discrete events, or screen frames can push them into the host Perception buffer via `register.perception()` (`PerceptionController`):

```python
def initialize(self, register, plugin_root, host) -> None:
    self._perception = register.perception()

# Push JSON game state (<= 8 MiB), discrete events, or compressed image frames:
# self._perception.push_state({"hp": 82, "area": "boss_room"}, game="elden_ring")
# self._perception.push_event("boss_phase_2", {"boss": "Malenia"}, game="elden_ring")
# self._perception.push_frame(jpeg_bytes, mime_type="image/jpeg", width=1280, height=720, game="elden_ring")
```

### Logging (`sdk.logging`)

Use the SDK logging facade instead of configuring Python logging handlers directly:

```python
from sdk.logging import get_logger, log_context, new_log_id, stopwatch

logger = get_logger(__name__, plugin_id="example.my-plugin")
logger.info("Plugin initialized", extra={"event": "plugin.initialized"})

with log_context(task_id=new_log_id("task")):
    logger.info("Background work started", extra={"event": "plugin.task.started"})

with stopwatch("my_plugin.index_build", threshold=0.5):
    build_index()
```

The host owns log levels, files, rotation, formatting, and redaction (`configure_logging` / `shutdown_logging` are host-only). Plugins must not call `logging.basicConfig()`, attach handlers, or log API keys, prompts, user messages, tool arguments, or model responses. Recognised context keys are `session_id`, `turn_id`, `request_id`, `task_id`, `plugin_id`.

---

## Part 6 — Worked Example, Scaffolding, Dependencies, Testing & Wrap-Up

### Worked example: manifest + settings + `@tool`

`data/config/plugins.yaml`

```yaml
- entry: plugins.example_demo.plugin:ExampleDemoPlugin
  enabled: true
```

`plugins/example_demo/__init__.py`

```python
"""example_demo plugin package."""
```

`plugins/example_demo/plugin.py`

```python
from __future__ import annotations

from pathlib import Path

from sdk.plugin import PluginBase
from sdk.plugin_host_context import PluginHostContext
from sdk.register import PluginCapabilityRegistry
from sdk.tool_registry import tool
from sdk.types import FrontendConfigContribution


@tool(name="demo_ping", description="Return a fixed ping string for testing.")
def demo_ping() -> str:
    return "pong"


class ExampleDemoPlugin(PluginBase):
    @property
    def plugin_id(self) -> str:
        return "com.example.demo"

    @property
    def plugin_version(self) -> str:
        return "0.1.0"

    @property
    def plugin_name(self) -> str:
        return "Demo (example)"

    @property
    def priority(self) -> int:
        return 100

    def initialize(
        self,
        register: PluginCapabilityRegistry,
        plugin_root: Path,
        host: PluginHostContext,
    ) -> None:
        _ = plugin_root, host
        values = {"enabled": True}

        register.register_frontend_config_page(
            FrontendConfigContribution(
                page_id="example_demo.settings",
                title="Demo plugin",
                schema=[
                    {
                        "id": "main",
                        "title": "Settings",
                        "fields": [
                            {"key": "enabled", "type": "boolean", "label": "Enabled"}
                        ],
                    }
                ],
                load_values=lambda: dict(values),
                save_values=lambda incoming: values.update(incoming),
                order=500.0,
            )
        )
```

Restart the app after adding the YAML row. The model can call `demo_ping` when tools are enabled for your template.

### Scaffolding and publishing

From the repo root:

```bash
python -m sdk.cli create my_plugin_name
# options: --root PATH  --plugin-id com.you.my_plugin_name  --display-name "My Plugin"  --minimal
```

The package name must match `^[a-z][a-z0-9_]*$`. This generates `plugins/<package>/{__init__.py, plugin.py, README.md}`. Add the printed `entry` to `data/config/plugins.yaml`, restart, and iterate.

To list a plugin in the in-app catalog, publish a row to [Shinsekai-Plugin-Registry](https://github.com/RachelForster/Shinsekai-Plugin-Registry):

```bash
python -m sdk.cli registry-snippet --name "my_plugin_name" --author "You" \
  --repo owner/repo --description "..." --entry "my_plugin_name.plugin:MyPkgPlugin"
```

To merge directly into a local clone of the registry:

```bash
python -m sdk.cli registry-append --registry /path/to/Shinsekai-Plugin-Registry \
  --name "my_plugin_name" --author "You" --repo owner/repo \
  --description "..." --entry "my_plugin_name.plugin:MyPkgPlugin" \
  [--replace] [--dry-run] [--commit] [--message "registry: add my_plugin_name"]
```

Alternatively, submit through the plugin market at <https://plugins.shinsekai.studio> — it generates a normalized JSON payload and opens a prefilled `Publish Plugin` issue (`PLUGIN_PUBLISH.yml`) on the registry; CI infers `entry` automatically from your repository's root-level `plugin.py`. Submission constraints: `display_name` / `desc` / `author` / `repo` required, `desc` ≤ 200 chars, `repo` must be `https://github.com/{owner}/{repo}`, at most 5 `tags`. You may also ship a `plugin.json` (or `shinsekai.plugin.json`) in the repo root carrying these fields.

### Plugin dependencies

Ship a `requirements.txt` next to your plugin. It is installed when the user **installs or updates** the plugin (not on every launch): already-satisfied lines are skipped, `torch`/`torchvision`/`torchaudio` are treated as one binary stack and routed to the PyTorch wheel index with automatic CUDA/CPU channel selection. Plugin-authored PyTorch versions are ignored: declaring any member opts into the host-owned `torch==2.7.1` / `torchvision==0.22.1` / `torchaudio==2.7.1` stack. Supported GPU channels are `cu118`, `cu126`, and `cu128`; driver versions without a matching published channel use CPU wheels.

In frozen builds, PyTorch-enabled plugin dependencies are installed into the bundled runtime and constrained to the host stack, while ordinary plugins without PyTorch continue to use `data/plugin_site_packages`. China-region or China-pip-index installs use the Aliyun PyTorch wheel mirror; global installs use the official PyTorch index (`SHINSEKAI_PYTORCH_WHEEL_BASE` overrides explicitly; `PIP_INDEX_URL`, `SHINSEKAI_PIP_INDEX_URL(S)`, `SHINSEKAI_RUNTIME_SOURCE`, and `SHINSEKAI_MIRROR_REGION` are also honoured; a requirements file specifying its own `-i` / `--index-url` is left untouched).

### Testing plugins

Keep plugin-specific tests with the plugin, not in the host repository's top-level `test/` tree (`test/unit/test_<plugin_name>.py` must not import optional `plugins.<plugin_name>` packages):

- **Plugin business logic:** test in the plugin's own repository or under `plugins/<my_plugin>/tests/`.
- **Host/plugin contract:** test in this repository with fake plugins or fixtures under `test/fixtures/`.
- **SDK behavior:** test shared contracts under `test/unit/sdk/`.

```bash
python -m pip install -e /path/to/Shinsekai
python -m pytest
```

### Before you ship

- Stable `plugin_id` / semver `plugin_version` (bump on every release; the market reads it for display).
- Document the exact `entry` string and any **provider keys** users must select in Settings.
- Optional `requirements.txt`; note GPU / external binaries / model download sizes if needed.
- Restart required after `plugins.yaml` changes.
- Prefer `@tool`, `FrontendConfigContribution`, `FrontendPageContribution`, `FrontendSectionContribution`, and `register.frontend_ui()` over reaching into host internals or retired Qt compatibility symbols.
- Tag a GitHub Release (or at least a tag like `v0.1.0`) — registry CI resolves Latest Release → newest tag → default branch HEAD, and only repackages when the resolved commit changes.

### Source map

| Topic | Location |
| --- | --- |
| Plugin base | `sdk/plugin.py` |
| Capability & discovery registry | `sdk/register/` (`discovery.py`, `providers.py`, `ui.py`, `runtime.py`, `registry.py`) |
| Contribution & contract types | `sdk/types.py`, `sdk/ui_extensions.py` |
| Host snapshot (`PluginHostContext`) | `sdk/plugin_host_context.py` |
| Runtime frontend & input controllers | `sdk/frontend_ui.py`, `sdk/frontend_user_input.py` |
| Adapter & format ABCs | `sdk/adapters/{llm,tts,asr,t2i,vision,avatar,dialog_format}.py` |
| Messages / handler ABCs | `sdk/messages.py` / `sdk/handlers.py` |
| Tool registry | `sdk/tool_registry.py`, `sdk/tool_protocol.py` |
| Lifecycle hooks & chat lifecycle | `sdk/hooks.py`, `sdk/chat_init.py`, `sdk/chat_lifecycle.py` |
| Session behavior & casting | `sdk/session_behavior.py`, `sdk/casting.py` |
| Model assets, tags & perception | `sdk/model_assets.py`, `sdk/asset_tags.py`, `sdk/perception.py` |
| DAG workflows | `sdk/graph.py` |
| Chat UI theme mod SDK | `sdk/chat_ui_theme/` |
| Logging facade | `sdk/logging/` |
| CLI scaffolding & registry tools | `sdk/cli/` |
| Plugin manager | `sdk/manager.py` |
| Host wiring & iframe SDK assets | `plugin_system/host/service.py`, `frontend_bridge_core/plugin_sdk_assets.py`, `frontend_bridge_core/plugin_ui_extensions.py` |
| Requirements install | `plugin_system/requirements/install.py`, `core/runtime_env/pip_index.py` |
| Publisher metadata/validation | `plugin_system/publisher/` |
| Extra ctor kwargs | `config/adapter_extra_kwargs.py`, `config/config_manager.py` |
