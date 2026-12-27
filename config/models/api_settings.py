"""Pure API/provider settings model and pre-decode legacy normalizers."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Dict, Union

from pydantic import BaseModel, Field, HttpUrl, model_validator

from config.models.common import DefaultIfNone, clamp_compact_target_ratio
from config.models.llm_routing import LlmRoutingSettings
from config.providers.perception import (
    DEFAULT_FRAME_MAX_SIDE,
    DEFAULT_PERCEPTION_MODEL,
    DEFAULT_SALIENCE_THRESHOLD,
    GGUF_MODEL_ID,
    LEGACY_DEFAULT_FRAME_MAX_SIDE,
)
from config.providers.tts_server import (
    LEGACY_DEFAULT_TTS_SERVER_URL,
    is_official_fish_audio_url,
    normalize_tts_provider,
    normalize_tts_provider_map,
    resolve_legacy_fish_audio_provider,
    resolve_legacy_openai_speech_provider,
    supports_tts_work_path,
    uses_shared_tts_server_config,
)
from config.providers.tts_emotion_cues import migrate_emotion_cue_extras

_FISH_AUDIO_CLOUD_FIELDS = frozenset(
    {
        "api_key",
        "base_url",
        "model",
        "reference_id",
        "character_reference_ids",
        "enable_inline_tags",
        "latency",
        "chunk_length",
        "temperature",
        "top_p",
        "repetition_penalty",
        "normalize",
        "request_timeout",
    }
)
_FISH_AUDIO_GGUF_FIELDS = frozenset(
    {
        "enable_inline_tags",
        "model_path",
        "mmproj_path",
        "llama_server_path",
        "n_gpu_layers",
        "ctx_size",
        "threads",
        "request_timeout",
        "extra_args",
    }
)
_FISH_AUDIO_LOCAL_FIELDS = frozenset(
    {
        "api_key",
        "model",
        "reference_id",
        "character_reference_ids",
        "enable_inline_tags",
        "latency",
        "chunk_length",
        "temperature",
        "top_p",
        "repetition_penalty",
        "normalize",
        "request_timeout",
        "llama_checkpoint_path",
        "decoder_checkpoint_path",
        "decoder_config_name",
        "python_path",
        "compile_model",
        "half_precision",
        "extra_args",
    }
)


def _pick_non_empty_bucket(extras: Mapping[str, Any], key: str) -> dict[str, Any]:
    raw = extras.get(key)
    return dict(raw) if isinstance(raw, Mapping) else {}


def _migrate_legacy_tts_config(migrated: dict[str, Any]) -> None:
    provider_raw = str(migrated.get("tts_provider") or "").strip().lower()
    if provider_raw not in {"fish-audio-s2-pro", "openai-speech"}:
        return

    raw_extras = migrated.get("tts_extra_configs")
    extras = dict(raw_extras) if isinstance(raw_extras, Mapping) else {}

    if provider_raw == "fish-audio-s2-pro":
        legacy_fish = _pick_non_empty_bucket(extras, "fish-audio-s2-pro")
        target_slug = resolve_legacy_fish_audio_provider(legacy_fish)
        migrated["tts_provider"] = target_slug

        allowed_fields = (
            _FISH_AUDIO_GGUF_FIELDS
            if target_slug == "fish-audio-gguf"
            else _FISH_AUDIO_LOCAL_FIELDS
            if target_slug == "fish-audio-local"
            else _FISH_AUDIO_CLOUD_FIELDS
        )
        target_bucket = _pick_non_empty_bucket(extras, target_slug)
        for field in allowed_fields:
            if field in legacy_fish and field not in target_bucket:
                target_bucket[field] = legacy_fish[field]
        if target_bucket:
            extras[target_slug] = target_bucket
            migrated["tts_extra_configs"] = extras

        if target_slug in {"fish-audio-gguf", "fish-audio-local"}:
            legacy_url = str(legacy_fish.get("base_url") or "").strip()
            current_url = str(migrated.get("gpt_sovits_url") or "").strip()
            if (
                legacy_url
                and not is_official_fish_audio_url(legacy_url)
                and (not current_url or current_url.rstrip("/") == LEGACY_DEFAULT_TTS_SERVER_URL)
            ):
                migrated["gpt_sovits_url"] = legacy_url
                url_map = dict(migrated.get("tts_server_urls") or {})
                url_map.setdefault(target_slug, legacy_url)
                migrated["tts_server_urls"] = url_map
        if target_slug == "fish-audio-local":
            fish_dir = str(legacy_fish.get("fish_speech_dir") or "").strip()
            current_path = str(migrated.get("gpt_sovits_api_path") or "").strip()
            if fish_dir and not current_path:
                migrated["gpt_sovits_api_path"] = fish_dir
                path_map = dict(migrated.get("tts_work_paths") or {})
                path_map.setdefault(target_slug, fish_dir)
                migrated["tts_work_paths"] = path_map
        return

    legacy_openai = _pick_non_empty_bucket(extras, "openai-speech")
    target_slug = resolve_legacy_openai_speech_provider(legacy_openai)
    migrated["tts_provider"] = target_slug
    target_bucket = _pick_non_empty_bucket(extras, target_slug)
    for key, val in legacy_openai.items():
        if key == "base_api_url":
            target_bucket.setdefault("base_url", val)
        elif key == "default_voice_id":
            target_bucket.setdefault("voice", val)
        else:
            target_bucket.setdefault(key, val)
    if target_bucket:
        extras[target_slug] = target_bucket
        migrated["tts_extra_configs"] = extras


def _migrate_frame_max_side(migrated: dict[str, Any]) -> None:
    """Version 2 raises the saved former default once; choosing that size again afterwards is kept."""
    version = migrated.get("vision_config_version")
    if not isinstance(version, int) or version >= 2:
        return
    migrated["vision_config_version"] = 2
    if migrated.get("perception_frame_max_side") == LEGACY_DEFAULT_FRAME_MAX_SIDE:
        migrated["perception_frame_max_side"] = DEFAULT_FRAME_MAX_SIDE


def _migrate_emotion_cue_switches(migrated: dict[str, Any]) -> None:
    """Doubao's two cue switches became one ``emotion_cue_style`` choice."""
    raw_extras = migrated.get("tts_extra_configs")
    if not isinstance(raw_extras, Mapping):
        return
    extras = dict(raw_extras)
    changed = False
    for slug, bucket in raw_extras.items():
        if normalize_tts_provider(str(slug or "")) != "doubao-tts" or not isinstance(bucket, Mapping):
            continue
        upgraded = migrate_emotion_cue_extras(bucket)
        if upgraded != dict(bucket):
            extras[slug] = upgraded
            changed = True
    if changed:
        migrated["tts_extra_configs"] = extras


def normalize_api_config_dict(value: Any) -> Any:
    """Upgrade legacy ApiConfig mappings at codec/model boundaries without disk I/O."""
    if not isinstance(value, Mapping):
        return value
    migrated = dict(value)
    if migrated.get("vision_config_version") is None:
        migrated["vision_config_version"] = 1
        selected = str(migrated.get("vision_provider") or "auto").strip().lower() or "auto"
        models = migrated.get("vision_model")
        if (
            selected == "auto"
            and isinstance(models, Mapping)
            and str(models.get("deepseek") or "").strip() == "deepseek-flash"
        ):
            # Mark migration so choosing deepseek-flash explicitly afterward is preserved.
            migrated["vision_model"] = {
                key: model for key, model in models.items() if key != "deepseek"
            }
    _migrate_frame_max_side(migrated)
    if str(migrated.get("perception_model") or "").strip() == GGUF_MODEL_ID:
        migrated["perception_model"] = DEFAULT_PERCEPTION_MODEL
        migrated["perception_use_gguf"] = True
    _migrate_legacy_tts_config(migrated)
    _migrate_emotion_cue_switches(migrated)
    url_map = normalize_tts_provider_map(migrated.get("tts_server_urls"), kaggle_allowed=True)
    path_map = normalize_tts_provider_map(migrated.get("tts_work_paths"), kaggle_allowed=False)
    active_tts = normalize_tts_provider(str(migrated.get("tts_provider") or ""))
    if uses_shared_tts_server_config(active_tts):
        flat_url = str(migrated.get("gpt_sovits_url") or "").strip()
        if flat_url and active_tts not in url_map:
            url_map[active_tts] = flat_url
        flat_path = str(migrated.get("gpt_sovits_api_path") or "").strip()
        if flat_path and supports_tts_work_path(active_tts) and active_tts not in path_map:
            path_map[active_tts] = flat_path
    migrated["tts_server_urls"] = url_map
    migrated["tts_work_paths"] = path_map
    return migrated


def normalize_saved_api_config_dict(value: Any) -> Any:
    """Upgrade an ``api.yaml`` read from disk; only configs built from defaults skip this.

    Files saved before ``perception_reflex_enabled`` existed ran with the reflex on, so a
    saved file without the key keeps it on. New installs get the model default (off).
    """
    migrated = normalize_api_config_dict(value)
    if isinstance(migrated, dict) and "perception_reflex_enabled" not in migrated:
        migrated["perception_reflex_enabled"] = True
    return migrated


class ApiConfig(LlmRoutingSettings):
    """API 相关的配置，如 GPT-SoVITS 和 LLM 的设置（含分功能模型路由，见 LlmRoutingSettings）"""

    gpt_sovits_api_path: DefaultIfNone[str] = Field(default="", description="TTS 服务启动目录（历史字段名）")
    gpt_sovits_url: DefaultIfNone[Union[HttpUrl, str]] = Field(
        default="http://127.0.0.1:9880", description="TTS 服务访问 URL"
    )
    tts_provider: DefaultIfNone[str] = Field(
        default="gpt-sovits",
        description=(
            "TTS 提供器: openai-tts / siliconflow-tts / qwen-tts / minimax-tts / fish-audio-cloud / "
            "elevenlabs-tts / moss-tts / qwen3-tts-gguf / genie-tts / gpt-sovits / fish-audio-gguf / "
            "fish-audio-local / index-tts / kaggle-gpt-sovits / cosyvoice / none（不使用语音合成）"
        ),
    )
    tts_server_urls: DefaultIfNone[Dict[str, str]] = Field(
        default_factory=dict,
        description="按本地 TTS 服务商分别保存的服务地址映射",
    )
    tts_work_paths: DefaultIfNone[Dict[str, str]] = Field(
        default_factory=dict,
        description="按本地 TTS 服务商分别保存的工作目录/模型目录映射",
    )
    tts_speed: DefaultIfNone[float] = Field(default=1.0, description="TTS 语速 (默认值 1.0)")

    tts_split_enabled: DefaultIfNone[bool] = Field(default=False, description="是否启用TTS分句发送")
    tts_max_sentence_length: DefaultIfNone[int] = Field(default=15, description="TTS分句最大长度（字符数）")

    t2i_provider: DefaultIfNone[str] = Field(
        default="comfyui",
        description="T2I 引擎标识（与 T2IAdapterFactory 注册名一致，含插件）",
    )
    t2i_work_path: DefaultIfNone[str] = Field(default="", description="T2I API 的工作目录")
    t2i_api_url: DefaultIfNone[Union[HttpUrl, str]] = Field(
        default="http://127.0.0.1:8188", description="T2I API 的访问 URL"
    )
    t2i_default_workflow_path: DefaultIfNone[str] = Field(default="", description="T2I API 默认工作流路径")
    t2i_prompt_node_id: DefaultIfNone[str] = Field(default="6", description="T2I 工作流的 Prompt 节点ID")
    t2i_output_node_id: DefaultIfNone[str] = Field(default="9", description="T2I 工作流的 保存图片 节点id")

    llm_api_key: DefaultIfNone[Dict[str, str]] = Field(
        default_factory=dict, description="不同 LLM 服务商的 API Key 字典"
    )
    llm_base_url: DefaultIfNone[Union[HttpUrl, str]] = Field(default="", description="LLM 服务的 Base URL")
    llm_base_urls: DefaultIfNone[Dict[str, str]] = Field(
        default_factory=dict,
        description="不同模型服务商共用的 Base URL 字典",
    )
    llm_model: DefaultIfNone[Dict[str, str]] = Field(
        default_factory=dict, description="不同 LLM 服务商使用的具体模型名称字典"
    )
    llm_provider: DefaultIfNone[str] = Field(default="Deepseek", description="LLM 服务器商名字")
    is_streaming: DefaultIfNone[bool] = Field(default=True, description="是否使用流式响应")
    stage_director_enabled: DefaultIfNone[bool] = Field(
        default=True,
        description=(
            "Stage director: a separate request before each voiced line picks its tone, expression and "
            "motion (model slot stage_cues). Off is compatibility mode: only two-step voices such as Doubao use it"
        ),
    )

    vision_provider: DefaultIfNone[str] = Field(
        default="auto",
        description="视觉理解适配器：auto 默认跟随当前 LLM / remote provider / moondream",
    )
    vision_model: DefaultIfNone[Dict[str, str]] = Field(
        default_factory=dict,
        description="不同视觉服务商使用的模型名称字典；未指定时沿用该服务商的 LLM 模型",
    )
    vision_config_version: DefaultIfNone[int] = Field(
        default=2,
        ge=1,
        description="视觉配置迁移版本，用于区分历史默认值与显式模型选择",
    )

    # --- Interrupt & Batch Input ---
    interrupt_enabled: DefaultIfNone[bool] = Field(
        default=True, description="是否启用打断功能：新消息可中断正在生成的回复"
    )
    is_batch_input_enabled: DefaultIfNone[bool] = Field(
        default=False, description="启用批量消息输入：连续发送多条后合并为一条"
    )
    batch_input_timeout: DefaultIfNone[float] = Field(
        default=5.0,
        description="输入框空闲等待时间（秒）：空输入这么长后自动提交批量消息",
        ge=0.3,
        le=120.0,
    )
    batch_input_separator: DefaultIfNone[str] = Field(
        default="\n---\n", description="合并批量消息的分隔符"
    )
    temperature: DefaultIfNone[float] = Field(default=0.7, description="LLM 采样温度")
    repetition_penalty: DefaultIfNone[float] = Field(default=1.0, description="重复惩罚")
    presence_penalty: DefaultIfNone[float] = Field(default=0.0, description="存在惩罚")
    frequency_penalty: DefaultIfNone[float] = Field(default=0.0, description="频率惩罚")
    max_context_tokens: DefaultIfNone[int] = Field(default=128000, description="最大上下文 token")
    compact_threshold: DefaultIfNone[float] = Field(default=0.4, description="触发历史压缩的上下文占比")
    compact_target_ratio: DefaultIfNone[float] = Field(default=0.3, description="历史压缩后的目标上下文占比")
    history_recent_messages: DefaultIfNone[int] = Field(default=20, description="压缩或加载历史时保留的最近消息数")
    max_tool_result_chars: DefaultIfNone[int] = Field(default=6000, description="写入历史的单次工具结果最大字符数")
    max_active_tool_groups: DefaultIfNone[int] = Field(default=3, description="同时启用的工具组数量上限")

    knowledge_enabled: DefaultIfNone[bool] = Field(default=False, description="Automatic knowledge retrieval enabled")
    knowledge_search_limit: DefaultIfNone[int] = Field(
        default=5, ge=1, le=20, description="Knowledge search result limit per turn"
    )
    memory_auto_enabled: DefaultIfNone[bool] = Field(
        default=False, description="Automatic long-term memory extraction enabled"
    )
    memory_extract_interval_turns: DefaultIfNone[int] = Field(
        default=5, ge=1, le=50, description="Turns between automatic long-term memory extraction"
    )
    memory_search_limit: DefaultIfNone[int] = Field(
        default=5, ge=1, le=20, description="Long-term memory search result limit per turn"
    )
    memory_recent_buffer_messages: DefaultIfNone[int] = Field(
        default=16, ge=2, le=64, description="Recent messages used for automatic memory extraction"
    )

    # --- Real-time Game Perception (Local VLM Reflex + RP Input Cache + Gatekeeper) ---
    perception_enabled: DefaultIfNone[bool] = Field(default=False, description="是否启用实时画面/游戏状态感知模块")
    perception_base_url: DefaultIfNone[str] = Field(
        default="http://127.0.0.1:8091/v1", description="本地感知小模型 OpenAI 兼容服务地址"
    )
    perception_api_key: DefaultIfNone[str] = Field(default="", description="本地感知模型 API Key（本地服务可留空）")
    perception_model: DefaultIfNone[str] = Field(default=DEFAULT_PERCEPTION_MODEL, description="常规感知模型名称")
    perception_use_gguf: DefaultIfNone[bool] = Field(default=True, description="使用本地 Q4 GGUF 感知模型")
    perception_python_path: DefaultIfNone[str] = Field(
        default="", description="一键启动本地感知推理服务的 Python 解释器或环境路径（默认使用新世界自带 Python 运行时）"
    )
    perception_interval_sec: DefaultIfNone[float] = Field(
        default=2.0, ge=0.5, le=30.0, description="本地感知模型的常规识别间隔（秒）"
    )
    perception_capture_interval_sec: DefaultIfNone[float] = Field(
        default=0.5, ge=0.2, le=5.0, description="共享屏幕画面变化检测间隔（秒）"
    )
    perception_ocr_interval_sec: DefaultIfNone[float] = Field(
        default=1.0, ge=0.5, le=10.0, description="共享屏幕文字识别间隔（秒）"
    )
    perception_frame_max_side: DefaultIfNone[int] = Field(
        default=DEFAULT_FRAME_MAX_SIDE, ge=256, le=1280, description="共享屏幕上传帧最大边长（像素）"
    )
    perception_diff_threshold: DefaultIfNone[float] = Field(
        default=0.06, ge=0.0, le=0.5, description="画面像素变化跳过阈值（0 表示每周期都采样）"
    )
    perception_ocr_enabled: DefaultIfNone[bool] = Field(
        default=True, description="由内置本地感知服务识别共享画面中的文字"
    )
    perception_reflex_enabled: DefaultIfNone[bool] = Field(
        default=False, description="启用本地小模型快速反应（实时立绘切换 + 短促气泡台词，无语音）"
    )
    perception_reflex_cooldown_sec: DefaultIfNone[float] = Field(
        default=15.0, ge=0.5, le=60.0, description="气泡反应最小冷却时间（秒）"
    )
    perception_proactive_enabled: DefaultIfNone[bool] = Field(
        default=True, description="启用 Gatekeeper 主动触发主 RP 大模型发言"
    )
    perception_salience_threshold: DefaultIfNone[float] = Field(
        default=DEFAULT_SALIENCE_THRESHOLD,
        ge=0.1,
        le=1.0,
        description="Gatekeeper 放行主动 RP 发言的事件重要度阈值",
    )
    perception_proactive_cooldown_sec: DefaultIfNone[float] = Field(
        default=25.0, ge=3.0, le=600.0, description="主动 RP 发言最小冷却时间（秒）"
    )
    perception_cursor_reading_enabled: DefaultIfNone[bool] = Field(
        default=False,
        description="共享屏幕时读取光标附近的文字与选中文字（仅 Windows，且只在焦点就是共享窗口时读取）",
    )
    perception_excluded_windows: DefaultIfNone[list[str]] = Field(
        default_factory=list,
        description="共享屏幕时永远不读取、不上传的程序或窗口（程序文件名，或窗口标题中的文字）",
    )

    hugging_face_access_token: DefaultIfNone[str] = Field(default="", description="Hugging Face Access Token")

    llm_extra_configs: DefaultIfNone[Dict[str, Dict[str, Any]]] = Field(
        default_factory=dict,
        description="LLM 适配器扩展参数：provider 名 -> 字段名 -> 值",
    )
    tts_extra_configs: DefaultIfNone[Dict[str, Dict[str, Any]]] = Field(
        default_factory=dict,
        description="TTS 适配器扩展参数：引擎 slug -> 字段名 -> 值",
    )
    asr_extra_configs: DefaultIfNone[Dict[str, Dict[str, Any]]] = Field(
        default_factory=dict,
        description="ASR 适配器扩展参数：后端 slug -> 字段名 -> 值",
    )
    t2i_extra_configs: DefaultIfNone[Dict[str, Dict[str, Any]]] = Field(
        default_factory=dict,
        description="T2I 适配器扩展参数：引擎名（如 comfyui） -> 字段名 -> 值",
    )
    vision_extra_configs: DefaultIfNone[Dict[str, Dict[str, Any]]] = Field(
        default_factory=dict,
        description="视觉适配器扩展参数：provider 名 -> 字段名 -> 值",
    )

    @model_validator(mode="before")
    @classmethod
    def _migrate_legacy_defaults(cls, value: Any) -> Any:
        return normalize_api_config_dict(value)

    @model_validator(mode="after")
    def _clamp_compact_ratios(self):
        self.compact_target_ratio = clamp_compact_target_ratio(
            self.compact_threshold,
            self.compact_target_ratio,
        )
        return self


__all__ = ["ApiConfig", "normalize_api_config_dict", "normalize_saved_api_config_dict"]
