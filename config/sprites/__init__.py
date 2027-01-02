"""Character avatar asset views, sprite metadata, outfit groups, mouth bundles, and voice helpers."""

from config.sprites.assets import (
    STATIC_AVATAR_TYPE,
    get_character_assets,
    get_character_avatar_type,
    iter_character_asset_banks,
)
from config.sprites.files import sprite_field, sprite_fingerprint
from config.sprites.groups import (
    allows_default_group_fallback,
    filter_sprite_indices_for_group,
    has_multiple_sprite_groups,
    list_character_sprite_groups,
    normalize_sprite_group,
    normalize_sprite_group_list,
    raw_sprite_group,
    resolve_default_sprite_group,
    resolve_effective_sprite_group,
    set_sprite_group_value,
    sprite_group_of,
)
from config.sprites.mouth import (
    MAX_DURATION,
    MAX_FRAMES,
    MAX_JSON_BYTES,
    POSES,
    correction,
    read_manifest,
    suggested_mouth_box,
    valid_mouth_sync,
)
from config.sprites.voice import (
    VALID_SPRITE_VOICE_TYPES,
    normalize_sprite_voice_types,
    plays_fixed_recording,
)

__all__ = [
    "MAX_DURATION",
    "MAX_FRAMES",
    "MAX_JSON_BYTES",
    "POSES",
    "STATIC_AVATAR_TYPE",
    "VALID_SPRITE_VOICE_TYPES",
    "allows_default_group_fallback",
    "correction",
    "filter_sprite_indices_for_group",
    "get_character_assets",
    "get_character_avatar_type",
    "has_multiple_sprite_groups",
    "iter_character_asset_banks",
    "list_character_sprite_groups",
    "normalize_sprite_group",
    "normalize_sprite_group_list",
    "normalize_sprite_voice_types",
    "plays_fixed_recording",
    "raw_sprite_group",
    "read_manifest",
    "resolve_default_sprite_group",
    "resolve_effective_sprite_group",
    "set_sprite_group_value",
    "sprite_field",
    "sprite_fingerprint",
    "sprite_group_of",
    "suggested_mouth_box",
    "valid_mouth_sync",
]
