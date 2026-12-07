"""Parser for CCv3 ``.charx`` archive character cards."""

from __future__ import annotations

import json
from pathlib import Path
import zipfile

from core.packaging.character_card_parser import (
    ExtractedCardImage,
    MAX_CHARX_ASSET_BYTES,
    MAX_CHARX_SPRITES,
    ParsedCardSource,
    SUPPORTED_CARD_IMAGE_EXTENSIONS,
    is_ignored_external_uri,
    is_main_asset,
    is_supported_sprite_asset_type,
    ordered_sprite_assets,
    parse_character_card_dict,
    try_append_image,
)
from core.packaging.png_chunks import decode_data_image_uri, decode_text_file
from core.packaging.zip_io import safe_package_relpath
from sdk.exception import AppError

_EMBEDDED_URI_PREFIXES = ("embeded://", "embedded://", "__asset:")


def _strip_embedded_uri(uri: str) -> str | None:
    lowered = uri.lower()
    for prefix in _EMBEDDED_URI_PREFIXES:
        if lowered.startswith(prefix):
            return uri[len(prefix) :].lstrip("/")
    return None


def _extract_charx_member_bytes(zf: zipfile.ZipFile, info: zipfile.ZipInfo, *, filename: str) -> bytes:
    if info.file_size > MAX_CHARX_ASSET_BYTES:
        raise AppError(
            "character_card_charx_invalid",
            {"filename": filename},
            fallback_message=f"CHARX asset exceeds size limit in {filename}",
        )
    with zf.open(info, "r") as handle:
        data = handle.read(MAX_CHARX_ASSET_BYTES + 1)
    if len(data) > MAX_CHARX_ASSET_BYTES:
        raise AppError(
            "character_card_charx_invalid",
            {"filename": filename},
            fallback_message=f"CHARX asset exceeds size limit in {filename}",
        )
    return data


def _index_charx_members(
    zf: zipfile.ZipFile, *, filename: str
) -> tuple[dict[str, zipfile.ZipInfo], dict[str, zipfile.ZipInfo]]:
    exact_map: dict[str, zipfile.ZipInfo] = {}
    lower_map: dict[str, zipfile.ZipInfo] = {}
    for info in zf.infolist():
        raw_member = str(info.filename or "").replace("\\", "/").rstrip("/")
        if not raw_member:
            continue
        try:
            safe_rel = safe_package_relpath(raw_member, "zip member").as_posix()
        except ValueError as exc:
            raise AppError(
                "character_card_charx_invalid",
                {"filename": filename},
                fallback_message=f"Unsafe path in .charx archive: {filename}",
            ) from exc
        if not info.is_dir():
            exact_map[safe_rel] = info
            lower_map[safe_rel.lower()] = info
    return exact_map, lower_map


def _collect_charx_fallback_images(
    zf: zipfile.ZipFile,
    exact_map: dict[str, zipfile.ZipInfo],
    *,
    filename: str,
) -> list[ExtractedCardImage]:
    candidates: list[tuple[int, str, zipfile.ZipInfo]] = []
    for rel_key, info in sorted(exact_map.items()):
        parts = rel_key.split("/")
        if len(parts) < 3 or parts[0].lower() != "assets":
            continue
        asset_type = parts[1].lower()
        if not is_supported_sprite_asset_type(asset_type):
            continue
        if Path(rel_key).suffix.lower() not in SUPPORTED_CARD_IMAGE_EXTENSIONS:
            continue
        priority = (
            0
            if asset_type == "icon" and Path(rel_key).stem.lower() == "main"
            else (1 if asset_type == "icon" else 2)
        )
        candidates.append((priority, rel_key, info))

    images: list[ExtractedCardImage] = []
    total_bytes = 0
    for idx, (priority, rel_key, info) in enumerate(sorted(candidates, key=lambda item: (item[0], item[1]))):
        if len(images) >= MAX_CHARX_SPRITES:
            break
        stem = Path(rel_key).stem
        ext = Path(rel_key).suffix.lstrip(".").lower()
        total_bytes = try_append_image(
            images,
            img_bytes=_extract_charx_member_bytes(zf, info, filename=filename),
            ext=ext,
            name_stem=stem,
            tag=stem,
            is_main=priority == 0,
            total_bytes=total_bytes,
            fallback_stem=f"sprite_{idx + 1}",
        )
    return images


def parse_charx_character_card(path: Path) -> ParsedCardSource:
    """Parse a CCv3 ``.charx`` archive and safely extract its icon and emotion sprites."""
    try:
        zf = zipfile.ZipFile(path, "r")
    except (OSError, zipfile.BadZipFile) as exc:
        raise AppError(
            "character_card_charx_invalid",
            {"filename": path.name},
            fallback_message=f"Invalid .charx archive: {path.name}",
        ) from exc

    with zf:
        exact_map, lower_map = _index_charx_members(zf, filename=path.name)
        card_info = exact_map.get("card.json") or lower_map.get("card.json")
        if card_info is None:
            raise AppError(
                "character_card_charx_missing_card",
                {"filename": path.name},
                fallback_message=f"Missing card.json in .charx archive: {path.name}",
            )

        card_text = decode_text_file(
            _extract_charx_member_bytes(zf, card_info, filename=path.name),
            filename=path.name,
        )
        try:
            payload = json.loads(card_text)
        except json.JSONDecodeError as exc:
            raise AppError(
                "character_card_invalid_payload",
                {"filename": path.name},
                fallback_message=f"Invalid card.json in .charx archive: {path.name}",
            ) from exc

        card = parse_character_card_dict(
            payload, fallback_name=path.stem, source_hint="charx", filename=path.name
        )

        images: list[ExtractedCardImage] = []
        seen_members: set[str] = set()
        total_bytes = 0
        for idx, asset in ordered_sprite_assets(card):
            if len(images) >= MAX_CHARX_SPRITES or is_ignored_external_uri(asset.uri):
                continue
            is_main = is_main_asset(asset, images)
            if asset.uri.startswith("data:"):
                parsed_uri = decode_data_image_uri(asset.uri, max_bytes=MAX_CHARX_ASSET_BYTES)
                if parsed_uri is not None:
                    img_bytes, ext = parsed_uri
                    total_bytes = try_append_image(
                        images,
                        img_bytes=img_bytes,
                        ext=ext,
                        name_stem=asset.name,
                        tag=asset.name,
                        is_main=is_main,
                        total_bytes=total_bytes,
                        fallback_stem=f"sprite_{idx + 1}",
                    )
                continue

            stripped_uri = _strip_embedded_uri(asset.uri)
            if not stripped_uri:
                continue
            try:
                rel_key = safe_package_relpath(stripped_uri, "asset uri").as_posix()
            except ValueError:
                continue
            info = exact_map.get(rel_key) or lower_map.get(rel_key.lower())
            if info is None or info.filename.replace("\\", "/") in seen_members:
                continue
            ext = asset.ext or Path(rel_key).suffix.lstrip(".")
            before_count = len(images)
            total_bytes = try_append_image(
                images,
                img_bytes=_extract_charx_member_bytes(zf, info, filename=path.name),
                ext=ext,
                name_stem=asset.name or Path(rel_key).stem,
                tag=asset.name or Path(rel_key).stem,
                is_main=is_main,
                total_bytes=total_bytes,
                fallback_stem=f"sprite_{idx + 1}",
            )
            if len(images) > before_count:
                seen_members.add(info.filename.replace("\\", "/"))

        if not images:
            images = _collect_charx_fallback_images(zf, exact_map, filename=path.name)

    return ParsedCardSource(card=card, images=tuple(images))


__all__ = ["parse_charx_character_card"]
