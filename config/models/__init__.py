"""Pure in-memory domain and settings Pydantic models."""

from config.models.api_settings import ApiConfig, normalize_api_config_dict, normalize_saved_api_config_dict
from config.models.app_config import AppConfig
from config.models.character import (
    Character,
    CharacterSummary,
    ModelSprites,
    PortraitCrop,
    RelationEdge,
    RelationGraph,
    RelationNode,
    Sprite,
    SpriteTransition,
    VoiceReference,
    build_default_self_persona,
)
from config.models.common import (
    COMPACT_TARGET_RATIO_MIN_GAP,
    DEFAULT_SPRITE_GROUP,
    DefaultIfNone,
    SELF_PERSONA_ID,
    SELF_PERSONA_NAME,
    SELF_PERSONA_SPRITE_PREFIX,
    clamp_compact_target_ratio,
    default_if_none,
    find_self_persona,
    is_self_persona,
    is_self_persona_id,
    is_self_persona_name,
)
from config.models.mcp_settings import McpConfig
from config.models.media_catalog import Background, Effect
from config.models.prompt_presets import (
    UserPromptPreset,
    UserPromptPresetLibrary,
    normalize_applied_presets_list,
    normalize_user_prompt_presets_dict,
)
from config.models.remote_access import (
    DEFAULT_IROH_RELAY_QUIC_PORT,
    DEFAULT_IROH_RELAY_URL,
    DEFAULT_P2P_BOOTSTRAP_URL,
    PairedDeviceRecord,
    PairedDevicesDocument,
    RemoteAccessConfig,
)
from config.models.system_settings import SystemConfig, normalize_system_config_dict
from config.models.ui_state import UiRuntimeState

__all__ = [
    "ApiConfig",
    "AppConfig",
    "Background",
    "COMPACT_TARGET_RATIO_MIN_GAP",
    "Character",
    "CharacterSummary",
    "DEFAULT_IROH_RELAY_QUIC_PORT",
    "DEFAULT_IROH_RELAY_URL",
    "DEFAULT_P2P_BOOTSTRAP_URL",
    "DEFAULT_SPRITE_GROUP",
    "DefaultIfNone",
    "Effect",
    "McpConfig",
    "ModelSprites",
    "PairedDeviceRecord",
    "PairedDevicesDocument",
    "PortraitCrop",
    "RelationEdge",
    "RelationGraph",
    "RelationNode",
    "RemoteAccessConfig",
    "SELF_PERSONA_ID",
    "SELF_PERSONA_NAME",
    "SELF_PERSONA_SPRITE_PREFIX",
    "Sprite",
    "SpriteTransition",
    "VoiceReference",
    "SystemConfig",
    "UiRuntimeState",
    "UserPromptPreset",
    "UserPromptPresetLibrary",
    "build_default_self_persona",
    "clamp_compact_target_ratio",
    "default_if_none",
    "find_self_persona",
    "is_self_persona",
    "is_self_persona_id",
    "is_self_persona_name",
    "normalize_api_config_dict",
    "normalize_applied_presets_list",
    "normalize_saved_api_config_dict",
    "normalize_system_config_dict",
    "normalize_user_prompt_presets_dict",
]
