"""Parser for SillyTavern / CCv2 / CCv3 Character Cards (PNG and JSON)."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
import json
from pathlib import Path
from typing import Any, Literal
import zipfile

from core.knowledge.lorebook import ParsedLorebook, is_lorebook_payload, parse_lorebook_payload
from core.packaging.png_chunks import (
    PNG_SIGNATURE,
    decode_base64_bytes,
    decode_card_json_payload,
    decode_data_image_uri,
    decode_text_file,
    extract_png_text_chunks,
)
from sdk.exception import AppError
from sdk.host.path_utils import safe_filename

CHARACTER_CARD_EXTENSIONS = frozenset({".png", ".json", ".charx"})
SUPPORTED_CARD_IMAGE_EXTENSIONS = frozenset(
    {".png", ".jpg", ".jpeg", ".webp", ".gif", ".apng", ".avif", ".bmp"}
)
MAX_CHARX_ASSET_BYTES = 32 * 1024 * 1024
MAX_CHARX_TOTAL_BYTES = 128 * 1024 * 1024
MAX_CHARX_SPRITES = 200
DEFAULT_CHARACTER_COLOR = "#d07d7d"

_CARD_SIGNAL_KEYS = frozenset(
    {
        "description",
        "personality",
        "first_mes",
        "scenario",
        "mes_example",
        "system_prompt",
        "post_history_instructions",
        "alternate_greetings",
        "group_only_greetings",
        "char_persona",
        "char_greeting",
        "world_scenario",
        "example_dialogue",
    }
)
_CARD_SPRITE_ASSET_TYPES = frozenset({"icon", "emotion", "expression", "sprite"})


@dataclass(frozen=True, slots=True)
class CardAssetSpec:
    """Single declared entry from CCv3 ``data.assets``."""

    type: str
    uri: str
    name: str
    ext: str


@dataclass(frozen=True, slots=True)
class ParsedCharacterCard:
    """Normalized metadata parsed from CCv1 / CCv2 / CCv3 / CHARX character cards."""

    spec: str
    spec_version: str
    source_format: str
    name: str
    nickname: str
    description: str
    personality: str
    scenario: str
    first_mes: str
    alternate_greetings: tuple[str, ...]
    group_only_greetings: tuple[str, ...]
    mes_example: str
    system_prompt: str
    post_history_instructions: str
    creator: str
    creator_notes: str
    character_version: str
    tags: tuple[str, ...]
    assets: tuple[CardAssetSpec, ...]
    character_book: ParsedLorebook | None


@dataclass(frozen=True, slots=True)
class ExtractedCardImage:
    """Single image payload extracted from a PNG, JSON, or ``.charx`` card."""

    filename: str
    tag: str
    data: bytes
    is_main: bool = False


@dataclass(frozen=True, slots=True)
class ParsedCardSource:
    """Parsed character card together with its extracted sprite/icon images."""

    card: ParsedCharacterCard
    images: tuple[ExtractedCardImage, ...]


def detect_character_import_kind(
    path: Path,
) -> Literal["shinsekai_package", "png_card", "json_card", "charx_card"]:
    """Classify an import file as a Shinsekai ``.char`` package or a Character Card."""
    suffix = path.suffix.lower()
    if suffix in {".char", ".cha"}:
        return "shinsekai_package"
    if suffix == ".charx":
        return "charx_card"
    if suffix in {".png", ".apng"}:
        return "png_card"
    if suffix == ".json":
        return "json_card"
    if suffix == ".zip":
        try:
            with zipfile.ZipFile(path, "r") as zf:
                names = {info.filename.replace("\\", "/").strip("/").lower() for info in zf.infolist()}
        except (OSError, zipfile.BadZipFile) as exc:
            raise AppError(
                "character_card_unsupported_format",
                {"filename": path.name},
                fallback_message=f"Unsupported character file format: {path.name}",
            ) from exc
        if names & {"character.yaml", "characters.yaml", "character.yml"}:
            return "shinsekai_package"
        if "card.json" in names:
            return "charx_card"
        raise AppError(
            "character_card_unsupported_format",
            {"filename": path.name},
            fallback_message=f"Unsupported character file format: {path.name}",
        )

    if path.is_file():
        try:
            with path.open("rb") as handle:
                if handle.read(8) == PNG_SIGNATURE:
                    return "png_card"
        except OSError:
            pass
    raise AppError(
        "character_card_unsupported_format",
        {"filename": path.name},
        fallback_message=f"Unsupported character file format: {path.name}",
    )


def _string_tuple(value: Any) -> tuple[str, ...]:
    if not isinstance(value, (list, tuple)):
        return ()
    return tuple(cleaned for item in value if (cleaned := str(item or "").strip()))


def _resolve_creator_notes(merged: Mapping[str, Any]) -> str:
    notes = str(merged.get("creator_notes") or merged.get("creatorcomment") or "").strip()
    if notes:
        return notes
    multilingual = merged.get("creator_notes_multilingual")
    if isinstance(multilingual, Mapping):
        if isinstance(multilingual.get("en"), str) and multilingual["en"].strip():
            return multilingual["en"].strip()
        for value in multilingual.values():
            if isinstance(value, str) and value.strip():
                return value.strip()
    return ""


def parse_character_card_dict(
    raw: Any,
    *,
    fallback_name: str = "",
    source_hint: str = "json",
    filename: str = "",
) -> ParsedCharacterCard:
    """Parse a CCv1, CCv2, or CCv3 JSON dict into ``ParsedCharacterCard``."""
    if not isinstance(raw, Mapping):
        raise AppError(
            "character_card_invalid_payload",
            {"filename": filename},
            fallback_message=f"Character card JSON must be an object: {filename}",
        )
    spec = str(raw.get("spec") or "").strip()
    spec_version = str(raw.get("spec_version") or "").strip()
    spec_lower = spec.lower()

    if is_lorebook_payload(raw) and spec_lower not in {"chara_card_v2", "chara_card_v3"}:
        raise AppError(
            "character_card_invalid_payload",
            {"filename": filename},
            fallback_message=f"File appears to be a Lorebook rather than a Character Card: {filename}",
        )

    data_raw = raw.get("data")
    if data_raw is not None and not isinstance(data_raw, Mapping):
        raise AppError(
            "character_card_invalid_payload",
            {"filename": filename},
            fallback_message=f"Character card 'data' field must be an object: {filename}",
        )
    data_node = data_raw if isinstance(data_raw, Mapping) else {}

    merged: dict[str, Any] = {
        key: value for key, value in raw.items() if key not in {"data", "spec", "spec_version"}
    }
    for key, value in data_node.items():
        if value is not None or key not in merged:
            merged[key] = value

    is_explicit_spec = spec_lower in {"chara_card_v2", "chara_card_v3"}
    raw_name = str(merged.get("name") or merged.get("char_name") or "").strip()
    if not is_explicit_spec and not (raw_name and bool(set(merged.keys()) & _CARD_SIGNAL_KEYS)):
        raise AppError(
            "character_card_invalid_payload",
            {"filename": filename},
            fallback_message=f"JSON is not a recognized Character Card V2/V3 payload: {filename}",
        )

    name = raw_name or str(fallback_name or "").strip() or "Character"
    raw_book = merged.get("character_book")
    character_book = (
        parse_lorebook_payload(raw_book, fallback_name=f"{name} Lorebook")
        if isinstance(raw_book, Mapping) and is_lorebook_payload(raw_book)
        else None
    )

    assets = tuple(
        CardAssetSpec(
            type=str(item.get("type") or "").strip().lower(),
            uri=str(item.get("uri") or "").strip(),
            name=str(item.get("name") or "").strip(),
            ext=str(item.get("ext") or "").strip().lstrip(".").lower(),
        )
        for item in (merged.get("assets") if isinstance(merged.get("assets"), list) else ())
        if isinstance(item, Mapping) and str(item.get("uri") or "").strip()
    )

    source_format = (
        "character_card_charx"
        if source_hint == "charx"
        else "character_card_v3"
        if spec_lower == "chara_card_v3"
        else "character_card_v2"
        if spec_lower == "chara_card_v2"
        else "character_card_v1"
    )
    return ParsedCharacterCard(
        spec=spec,
        spec_version=spec_version,
        source_format=source_format,
        name=name,
        nickname=str(merged.get("nickname") or "").strip(),
        description=str(merged.get("description") or "").strip(),
        personality=str(merged.get("personality") or merged.get("char_persona") or "").strip(),
        scenario=str(merged.get("scenario") or merged.get("world_scenario") or "").strip(),
        first_mes=str(merged.get("first_mes") or merged.get("char_greeting") or "").strip(),
        alternate_greetings=_string_tuple(merged.get("alternate_greetings")),
        group_only_greetings=_string_tuple(merged.get("group_only_greetings")),
        mes_example=str(merged.get("mes_example") or merged.get("example_dialogue") or "").strip(),
        system_prompt=str(merged.get("system_prompt") or "").strip(),
        post_history_instructions=str(merged.get("post_history_instructions") or "").strip(),
        creator=str(merged.get("creator") or "").strip(),
        creator_notes=_resolve_creator_notes(merged),
        character_version=str(merged.get("character_version") or "").strip(),
        tags=_string_tuple(merged.get("tags")),
        assets=assets,
        character_book=character_book,
    )


def _safe_image_filename(stem: str, ext: str, fallback: str) -> str:
    clean_ext = ext.lstrip(".").lower()
    if f".{clean_ext}" not in SUPPORTED_CARD_IMAGE_EXTENSIONS:
        clean_ext = "png"
    try:
        return safe_filename(f"{stem or fallback}.{clean_ext}")
    except ValueError:
        return f"{fallback}.{clean_ext}"


def try_append_image(
    images: list[ExtractedCardImage],
    *,
    img_bytes: bytes | None,
    ext: str,
    name_stem: str,
    tag: str,
    is_main: bool,
    total_bytes: int,
    fallback_stem: str,
) -> int:
    """Validate bounds/format and append an extracted image to ``images``."""
    if not img_bytes or len(img_bytes) > MAX_CHARX_ASSET_BYTES:
        return total_bytes
    if f".{ext.lstrip('.').lower()}" not in SUPPORTED_CARD_IMAGE_EXTENSIONS:
        return total_bytes
    if total_bytes + len(img_bytes) > MAX_CHARX_TOTAL_BYTES:
        return total_bytes
    images.append(
        ExtractedCardImage(
            filename=_safe_image_filename("main" if is_main else name_stem, ext, fallback_stem),
            tag="default" if is_main else (tag or fallback_stem),
            data=img_bytes,
            is_main=is_main,
        )
    )
    return total_bytes + len(img_bytes)


def is_supported_sprite_asset_type(asset_type: str) -> bool:
    """Return True for card asset types mapped into Shinsekai sprites."""
    return asset_type in _CARD_SPRITE_ASSET_TYPES


def ordered_sprite_assets(card: ParsedCharacterCard) -> list[tuple[int, CardAssetSpec]]:
    """Order sprite-eligible card assets with ``icon`` (``main`` first) ahead of expressions."""
    def _sort_key(pair: tuple[int, CardAssetSpec]) -> tuple[int, int]:
        idx, asset = pair
        rank = 0 if asset.type == "icon" and asset.name.lower() == "main" else (1 if asset.type == "icon" else 2)
        return (rank, idx)

    indexed = [
        (idx, asset) for idx, asset in enumerate(card.assets) if is_supported_sprite_asset_type(asset.type)
    ]
    return sorted(indexed, key=_sort_key)


def is_ignored_external_uri(uri: str) -> bool:
    """Reject default placeholder and outbound network URIs for security."""
    return uri.lower().startswith(("ccdefault:", "http://", "https://"))


def is_main_asset(asset: CardAssetSpec, images: list[ExtractedCardImage]) -> bool:
    """Determine whether ``asset`` should serve as the card's primary ``default`` sprite."""
    return asset.type == "icon" and (
        asset.name.lower() == "main" or not any(img.is_main for img in images)
    )


def parse_png_character_card(path: Path) -> ParsedCardSource:
    """Parse a Character Card V2/V3 PNG file and its embedded images."""
    png_bytes = path.read_bytes()
    chunks = extract_png_text_chunks(png_bytes, filename=path.name)
    raw_meta = chunks.get("ccv3") or chunks.get("chara")
    if not raw_meta:
        raise AppError(
            "character_card_missing_metadata",
            {"filename": path.name},
            fallback_message=f"PNG file does not contain Character Card metadata: {path.name}",
        )

    payload = decode_card_json_payload(raw_meta, filename=path.name)
    card = parse_character_card_dict(payload, fallback_name=path.stem, source_hint="png", filename=path.name)

    images: list[ExtractedCardImage] = [
        ExtractedCardImage(filename="main.png", tag="default", data=png_bytes, is_main=True)
    ]
    total_bytes = 0
    for idx, asset in ordered_sprite_assets(card):
        remaining_bytes = MAX_CHARX_TOTAL_BYTES - total_bytes
        if len(images) >= MAX_CHARX_SPRITES or remaining_bytes <= 0:
            break
        if is_ignored_external_uri(asset.uri):
            continue
        decoded_bytes: bytes | None = None
        ext = asset.ext
        if asset.uri.startswith("__asset:"):
            asset_key = asset.uri[len("__asset:") :].lstrip("/")
            chunk_raw = chunks.get(f"chara-ext-asset_:{asset_key}") or chunks.get(
                f"chara-ext-asset_:{asset_key.lower()}"
            )
            if chunk_raw is not None:
                decoded_bytes = decode_base64_bytes(chunk_raw)
                ext = ext or Path(asset_key).suffix.lstrip(".").lower()
        elif asset.uri.startswith("data:"):
            parsed_uri = decode_data_image_uri(
                asset.uri, max_bytes=min(MAX_CHARX_ASSET_BYTES, remaining_bytes)
            )
            if parsed_uri is not None:
                decoded_bytes, ext = parsed_uri

        total_bytes = try_append_image(
            images,
            img_bytes=decoded_bytes,
            ext=ext,
            name_stem=asset.name,
            tag=asset.name,
            is_main=False,
            total_bytes=total_bytes,
            fallback_stem=f"sprite_{idx + 1}",
        )
    return ParsedCardSource(card=card, images=tuple(images))


def parse_json_character_card(path: Path) -> ParsedCardSource:
    """Parse a raw Character Card V1/V2/V3 ``.json`` file."""
    text = decode_text_file(path.read_bytes(), filename=path.name)
    try:
        payload = json.loads(text)
    except json.JSONDecodeError as exc:
        raise AppError(
            "character_card_invalid_payload",
            {"filename": path.name},
            fallback_message=f"Invalid JSON in character card {path.name}",
        ) from exc

    card = parse_character_card_dict(payload, fallback_name=path.stem, source_hint="json", filename=path.name)
    images: list[ExtractedCardImage] = []
    total_bytes = 0
    for idx, asset in ordered_sprite_assets(card):
        remaining_bytes = MAX_CHARX_TOTAL_BYTES - total_bytes
        if len(images) >= MAX_CHARX_SPRITES or remaining_bytes <= 0:
            break
        if not asset.uri.startswith("data:"):
            continue
        parsed_uri = decode_data_image_uri(
            asset.uri, max_bytes=min(MAX_CHARX_ASSET_BYTES, remaining_bytes)
        )
        if parsed_uri is None:
            continue
        decoded_bytes, ext = parsed_uri
        total_bytes = try_append_image(
            images,
            img_bytes=decoded_bytes,
            ext=ext,
            name_stem=asset.name,
            tag=asset.name,
            is_main=is_main_asset(asset, images),
            total_bytes=total_bytes,
            fallback_stem=f"sprite_{idx + 1}",
        )
    return ParsedCardSource(card=card, images=tuple(images))


__all__ = [
    "CHARACTER_CARD_EXTENSIONS",
    "CardAssetSpec",
    "DEFAULT_CHARACTER_COLOR",
    "ExtractedCardImage",
    "MAX_CHARX_ASSET_BYTES",
    "MAX_CHARX_SPRITES",
    "MAX_CHARX_TOTAL_BYTES",
    "ParsedCardSource",
    "ParsedCharacterCard",
    "SUPPORTED_CARD_IMAGE_EXTENSIONS",
    "detect_character_import_kind",
    "is_ignored_external_uri",
    "is_main_asset",
    "is_supported_sprite_asset_type",
    "ordered_sprite_assets",
    "parse_character_card_dict",
    "parse_json_character_card",
    "parse_png_character_card",
    "try_append_image",
]
