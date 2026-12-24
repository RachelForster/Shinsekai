"""chat_ui 主题 mod SDK —— 主题清单的权威模型、校验器与打包/读取工具。

这是"自定义 chat_ui 样式"的**单一事实来源**：bridge 安装上传主题时调用本模块校验，
主题作者也可用本模块在本地校验/打包：

    python -m sdk.chat_ui_theme validate ./my-theme
    python -m sdk.chat_ui_theme pack ./my-theme -o my-theme.zip

仅依赖标准库，可在最小环境运行。
"""

from __future__ import annotations

from .archive import _main, locate_manifest_root, pack_theme, safe_extract
from .schema import (
    ALLOWED_ASSET_EXTENSIONS,
    ALLOWED_TOKEN_BLOCKS,
    ALLOWED_VISUAL_PROPS,
    ASSET_REF_FIELDS,
    ASSETS_DIR,
    CHAT_THEME_SCHEMA,
    EXTRA_BLOCK_PROPS,
    FRAME_TOKEN_BLOCKS,
    FRAME_VISUAL_PROPS,
    MANIFEST_NAME,
    NUMERIC_BOUNDS,
    AssetKind,
    ThemeValidationResult,
    classify_asset_kind,
)
from .validator import slugify_theme_id, validate_manifest, validate_theme_dir

__all__ = [
    "ALLOWED_ASSET_EXTENSIONS",
    "ALLOWED_TOKEN_BLOCKS",
    "ALLOWED_VISUAL_PROPS",
    "ASSETS_DIR",
    "ASSET_REF_FIELDS",
    "AssetKind",
    "CHAT_THEME_SCHEMA",
    "EXTRA_BLOCK_PROPS",
    "FRAME_TOKEN_BLOCKS",
    "FRAME_VISUAL_PROPS",
    "MANIFEST_NAME",
    "NUMERIC_BOUNDS",
    "ThemeValidationResult",
    "_main",
    "classify_asset_kind",
    "locate_manifest_root",
    "pack_theme",
    "safe_extract",
    "slugify_theme_id",
    "validate_manifest",
    "validate_theme_dir",
]
