"""Schema definitions and validation bounds for chat_ui themes."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

CHAT_THEME_SCHEMA = 1
MANIFEST_NAME = "theme.json"
ASSETS_DIR = "assets"

AssetKind = Literal["image", "font", "audio"]

ALLOWED_ASSET_EXTENSIONS: Dict[AssetKind, frozenset[str]] = {
    "image": frozenset({".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"}),
    "font": frozenset({".woff2", ".woff", ".ttf", ".otf"}),
    "audio": frozenset({".wav", ".mp3", ".ogg", ".m4a"}),
}

ALLOWED_VISUAL_PROPS = frozenset(
    {
        "background",
        "backgroundImage",
        "borderColor",
        "borderRadius",
        "boxShadow",
        "color",
        # schema=1 historically accepted these on every visual block. Keep accepting
        # them for installed-theme compatibility; unsupported UI blocks ignore them.
        "frameImage",
        "frameSlice",
        "padding",
    }
)

FRAME_VISUAL_PROPS = frozenset({"backgroundSlice", "frameOutsetPx", "frameWidthPx"})
FRAME_TOKEN_BLOCKS = frozenset({"dialog", "options", "input", "toolbar", "name"})

EXTRA_BLOCK_PROPS: Dict[str, frozenset[str]] = {
    "dialog": frozenset(
        {
            "backdropBlurPx",
            "bleed",
            "chrome",
            "ctcColor",
            "heightPx",
            "letterSpacingEm",
            "lineHeight",
            "nameInputGapVh",
            "offsetY",
            "paddingInlinePx",
            "sheen",
            "textAlign",
            "textShadow",
            "textSizePx",
            "textWeight",
            "widthPct",
        }
    ),
    "options": frozenset(
        {
            "active",
            "gap",
            "hover",
            "icon",
            "maxWidthVw",
            "minHeightPx",
            "minHeightVh",
            "minWidthVw",
            "nameClearanceVh",
            "placement",
            "textShadow",
            "textSizePx",
            "textSizeVh",
            "textWeight",
            "widthMode",
            "widthPx",
        }
    ),
    "input": frozenset(
        {
            "bottomInsetPx",
            "fieldBackground",
            "fieldBorderRadius",
            "layout",
            "maxWidthPx",
            "microphoneImage",
            "sendPlacement",
        }
    ),
    "name": frozenset(
        {
            "align",
            "decoration",
            "fontFamily",
            "hideWhenStartOption",
            "overlapPx",
            "sheen",
            "textShadow",
            "textSizePx",
            "textWeight",
        }
    ),
    "toolbar": frozenset({"captions", "placement", "reveal"}),
    "topTools": frozenset({"backdropBlurPx", "buttonBackground", "buttonColor", "labelColor"}),
    "status": frozenset(
        {
            "accentColor",
            "errorColor",
            "flow",
            "mediaColor",
            "ribbon",
            "systemColor",
            "textSizePx",
            "toolColor",
            "voiceColor",
            "voiceMeter",
            "wording",
        }
    ),
}

ALLOWED_TOKEN_BLOCKS = frozenset(
    {
        "global",
        "fonts",
        "dialog",
        "options",
        "input",
        "toolbar",
        "send",
        "name",
        "typewriter",
        "topTools",
        "status",
        "tiers",
        "panel",
    }
)

ASSET_REF_FIELDS = (
    "backgroundImage",
    "frameImage",
    "microphoneImage",
    "sound",
    "src",
    "preview",
    "overlayImage",
    "overlayImage2",
    "ctcImage",
    "ribbonEmblem",
)

NUMERIC_BOUNDS: Dict[str, tuple[float, float]] = {
    "padding": (8, 72),
    "widthPct": (30, 100),
    "heightPx": (96, 260),
    "nameInputGapVh": (12, 32),
    "offsetY": (-240, 240),
    "paddingInlinePx": (8, 128),
    "backdropBlurPx": (0, 32),
    "lineHeight": (1.2, 2.4),
    "letterSpacingEm": (-0.02, 0.15),
    "scrimOpacity": (0.0, 1.0),
    "gap": (0, 36),
    "cps": (1, 200),
    "backgroundSlice": (1, 200),
    "frameSlice": (1, 200),
    "frameWidthPx": (0, 96),
    "frameOutsetPx": (0, 96),
    "minHeightPx": (36, 96),
    "minHeightVh": (3, 8),
    "minWidthVw": (12, 42),
    "maxWidthVw": (20, 60),
    "maxWidthPx": (320, 900),
    "bottomInsetPx": (0, 96),
    "nameClearanceVh": (2, 12),
    "overlapPx": (0, 48),
    "textSizeVh": (1, 4),
    "textSizePx": (12, 64),
    "textWeight": (300, 900),
    "widthPx": (260, 720),
}


@dataclass
class ThemeValidationResult:
    """校验结果。``ok`` 为 ``True`` 时 ``normalized`` 为可安全使用的 manifest。"""

    ok: bool
    errors: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)
    normalized: Dict[str, Any] = field(default_factory=dict)


def classify_asset_kind(filename_or_path: str) -> Optional[AssetKind]:
    """Return the asset kind for a supported theme asset filename, or None."""
    suffix = Path(str(filename_or_path or "").strip()).suffix.lower()
    if not suffix:
        return None
    for kind, extensions in ALLOWED_ASSET_EXTENSIONS.items():
        if suffix in extensions:
            return kind
    return None
