"""The files a validated chat_ui theme manifest refers to, so a theme directory can be checked for them."""

from __future__ import annotations

from typing import Any, Dict, Iterator

from .decor import DIALOG_ASSET_FIELDS

# Fields that name a picture, wherever they sit in ``tokens`` (a theme's own blocks or a tier's).
IMAGE_REF_FIELDS = ("backgroundImage", "frameImage", "microphoneImage", *DIALOG_ASSET_FIELDS)


def iter_asset_refs(manifest: Dict[str, Any]) -> Iterator[str]:
    """Yield every theme-relative asset path the manifest uses: preview, pictures, typing sound, fonts."""
    if manifest.get("preview"):
        yield manifest["preview"]
    tokens = manifest.get("tokens", {})
    yield from _iter_image_refs(tokens)
    if tokens.get("typewriter", {}).get("sound"):
        yield tokens["typewriter"]["sound"]
    for fnt in tokens.get("fonts", []) or []:
        if fnt.get("src"):
            yield fnt["src"]


def _iter_image_refs(value: Any) -> Iterator[str]:
    if isinstance(value, dict):
        for key in IMAGE_REF_FIELDS:
            ref = value.get(key)
            if isinstance(ref, str) and ref:
                yield ref
        for child in value.values():
            yield from _iter_image_refs(child)
    elif isinstance(value, list):
        for child in value:
            yield from _iter_image_refs(child)
