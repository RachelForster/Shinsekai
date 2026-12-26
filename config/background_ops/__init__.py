"""Cohesive background domain operations decoupled from persistence backends."""

from config.background_ops.bgms import (
    delete_all_background_bgms,
    delete_single_background_bgm,
    save_background_bgm_tags_op,
    upload_background_bgms,
)
from config.background_ops.prefix_relocation import (
    plan_background_prefix_relocation,
    rewrite_background_prefix_paths,
)
from config.background_ops.profile import (
    delete_background_and_assets,
    save_background_patch,
)
from config.background_ops.sprites import (
    delete_all_background_sprites,
    delete_single_background_sprite,
    save_background_image_tags_op,
    upload_background_sprites,
)
from config.background_ops.target import (
    BACKGROUND_MUTATION_LOCK,
    BackgroundPersistenceTarget,
    BackgroundProfileError,
    ConfigManagerBackgroundTarget,
)

__all__ = [
    "BACKGROUND_MUTATION_LOCK",
    "BackgroundPersistenceTarget",
    "BackgroundProfileError",
    "ConfigManagerBackgroundTarget",
    "delete_all_background_bgms",
    "delete_all_background_sprites",
    "delete_background_and_assets",
    "delete_single_background_bgm",
    "delete_single_background_sprite",
    "plan_background_prefix_relocation",
    "rewrite_background_prefix_paths",
    "save_background_bgm_tags_op",
    "save_background_image_tags_op",
    "save_background_patch",
    "upload_background_bgms",
    "upload_background_sprites",
]
