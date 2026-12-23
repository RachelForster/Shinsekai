"""Character multi-emotion voice reference storage and mutation operations."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
import hashlib
from pathlib import Path
import re
import shutil
from typing import Any
from uuid import uuid4
import wave

from config.character_ops.profile import resolve_mutable_character
from config.character_ops.target import (
    CharacterPersistenceTarget,
    CharacterProfileError,
    _with_character_lock,
)
from config.models import VoiceReference
from sdk.host.voice_tags import (
    dedupe_voice_trigger_tag,
    normalize_voice_trigger_tag,
)

VOICE_REF_SUBDIR = "voice_refs"
DurationProbe = Callable[[Path], float | None]


def _default_wav_duration_probe(path: Path) -> float | None:
    if path.suffix.lower() != ".wav" or not path.is_file():
        return None
    try:
        with wave.open(str(path), "rb") as handle:
            rate = handle.getframerate()
            frames = handle.getnframes()
            if rate > 0 and frames >= 0:
                return round(float(frames) / float(rate), 3)
    except (OSError, wave.Error, EOFError):
        return None
    return None


def voice_ref_filename(source_path: Path, digest: str) -> str:
    """Build a collision-free filename inside ``voice_refs/``."""
    safe_stem = re.sub(r"[^A-Za-z0-9._-]+", "_", source_path.stem).strip("._-")
    if not safe_stem:
        safe_stem = "voice"
    suffix = source_path.suffix.lower() or ".wav"
    return f"vref_{safe_stem[:48]}_{digest[:10]}{suffix}"


def _voice_refs_dir(voice_dir: str | Path, sprite_prefix: str) -> Path:
    prefix = str(sprite_prefix or "").strip()
    if not prefix:
        raise CharacterProfileError("Character sprite_prefix is required for voice storage.")
    return (Path(voice_dir) / prefix / VOICE_REF_SUBDIR).resolve(strict=False)


def _norm_path_key(raw: str | None) -> str:
    text = str(raw or "").strip()
    if not text:
        return ""
    return str(Path(text).resolve(strict=False)).lower()


def _coerce_voice_refs(raw_refs: Sequence[Any] | None) -> list[VoiceReference]:
    items: list[VoiceReference] = []
    for entry in raw_refs or ():
        if isinstance(entry, VoiceReference):
            items.append(entry)
        elif isinstance(entry, Mapping):
            items.append(VoiceReference.model_validate(dict(entry)))
    return items


def _ensure_unique_trigger_tags(entries: Sequence[VoiceReference]) -> None:
    seen: dict[str, str] = {}
    for entry in entries:
        raw_tag = str(entry.trigger_tag or "").strip()
        if not raw_tag:
            continue
        normalized = normalize_voice_trigger_tag(raw_tag, coerce=False)
        existing_id = seen.get(normalized)
        if existing_id is not None and existing_id != entry.id:
            raise ValueError(f"Duplicate voice trigger tag: {normalized}")
        seen[normalized] = entry.id


def _is_path_inside_dir(candidate: Path, root: Path) -> bool:
    try:
        candidate.resolve(strict=False).relative_to(root.resolve(strict=False))
        return True
    except (OSError, ValueError):
        return False


@_with_character_lock
def upload_character_voice_references(
    target: CharacterPersistenceTarget,
    character_name: str,
    voice_files: Sequence[str | Path],
    *,
    voice_dir: str | Path,
    duration_probe: DurationProbe | None = None,
    transcript: str = "",
    language: str = "",
) -> tuple[Any, list[VoiceReference]]:
    """Copy audio files into ``data/speech/<prefix>/voice_refs/`` and append entries."""
    cleaned_name = str(character_name or "").strip()
    if not cleaned_name:
        raise CharacterProfileError("Character name is required.")
    character = resolve_mutable_character(target, cleaned_name)
    if character is None:
        raise KeyError(f"Character not found: {cleaned_name}")
    if not voice_files:
        raise ValueError("At least one voice file path is required.")

    refs_dir = _voice_refs_dir(voice_dir, character.sprite_prefix)
    refs_dir.mkdir(parents=True, exist_ok=True)
    probe = duration_probe or _default_wav_duration_probe

    existing = _coerce_voice_refs(getattr(character, "voice_references", None))
    created_files: list[Path] = []
    added: list[VoiceReference] = []

    try:
        for raw_file in voice_files:
            src = Path(raw_file).expanduser().resolve(strict=True)
            if not src.is_file():
                raise FileNotFoundError(f"Voice file not found: {src}")
            digest = hashlib.sha1(src.read_bytes()).hexdigest()
            dest = refs_dir / voice_ref_filename(src, digest)
            if not dest.exists():
                shutil.copyfile(src, dest)
                created_files.append(dest)
            duration = probe(dest)
            added.append(
                VoiceReference(
                    id=uuid4().hex,
                    path=dest.as_posix(),
                    text=transcript,
                    lang=language,
                    duration_seconds=(
                        round(float(duration), 3) if duration is not None else None
                    ),
                )
            )
        updated = character.model_copy(
            update={"voice_references": [*existing, *added]}
        )
        target.save_character(updated)
    except Exception:
        for path in created_files:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass
        raise

    return updated, added


@_with_character_lock
def update_character_voice_references(
    target: CharacterPersistenceTarget,
    character_name: str,
    items: Sequence[Mapping[str, Any]],
) -> Any:
    """Update metadata fields (emotion, trigger_tag, text, lang) for existing entries."""
    cleaned_name = str(character_name or "").strip()
    if not cleaned_name:
        raise CharacterProfileError("Character name is required.")
    character = resolve_mutable_character(target, cleaned_name)
    if character is None:
        raise KeyError(f"Character not found: {cleaned_name}")

    current = _coerce_voice_refs(getattr(character, "voice_references", None))
    updates_by_id: dict[str, Mapping[str, Any]] = {}
    for item in items:
        entry_id = str(item.get("id") or "").strip()
        if entry_id:
            updates_by_id[entry_id] = item

    next_refs: list[VoiceReference] = []
    for entry in current:
        patch = updates_by_id.get(entry.id)
        if patch is None:
            next_refs.append(entry)
            continue
        changes: dict[str, Any] = {}
        if "emotion" in patch:
            changes["emotion"] = str(patch.get("emotion") or "").strip()
        if "trigger_tag" in patch:
            changes["trigger_tag"] = normalize_voice_trigger_tag(
                patch.get("trigger_tag"), coerce=False
            )
        if "text" in patch:
            changes["text"] = str(patch.get("text") or "").strip()
        if "lang" in patch:
            changes["lang"] = str(patch.get("lang") or "").strip().lower()
        if "detected_emotion" in patch:
            changes["detected_emotion"] = str(patch.get("detected_emotion") or "").strip().lower()
        if "duration_seconds" in patch and patch.get("duration_seconds") is not None:
            changes["duration_seconds"] = max(0.0, float(patch["duration_seconds"]))
        next_refs.append(entry.model_copy(update=changes))

    _ensure_unique_trigger_tags(next_refs)
    updated = character.model_copy(update={"voice_references": next_refs})
    target.save_character(updated)
    return updated


@_with_character_lock
def append_character_voice_references(
    target: CharacterPersistenceTarget,
    character_name: str,
    new_entries: Sequence[VoiceReference],
) -> Any:
    """Append voice reference entries atomically while keeping trigger tags unique."""
    cleaned_name = str(character_name or "").strip()
    if not cleaned_name:
        raise CharacterProfileError("Character name is required.")
    character = resolve_mutable_character(target, cleaned_name)
    if character is None:
        raise KeyError(f"Character not found: {cleaned_name}")

    current = _coerce_voice_refs(getattr(character, "voice_references", None))
    used_tags = {
        normalize_voice_trigger_tag(entry.trigger_tag, coerce=True)
        for entry in current
        if str(entry.trigger_tag or "").strip()
    }
    used_tags.discard("")

    normalized_new: list[VoiceReference] = []
    for entry in new_entries:
        raw_tag = str(entry.trigger_tag or "").strip()
        if raw_tag:
            unique_tag = dedupe_voice_trigger_tag(raw_tag, used_tags)
            used_tags.add(unique_tag)
        else:
            unique_tag = ""
        normalized_new.append(
            entry.model_copy(
                update={
                    "id": str(entry.id or "").strip() or uuid4().hex,
                    "trigger_tag": unique_tag,
                }
            )
        )

    updated = character.model_copy(
        update={"voice_references": [*current, *normalized_new]}
    )
    target.save_character(updated)
    return updated


@_with_character_lock
def publish_character_voice_references(
    target: CharacterPersistenceTarget,
    character_name: str,
    source_items: Sequence[tuple[str | Path, VoiceReference]],
    *,
    voice_dir: str | Path,
    character_id: str = "",
    is_cancelled: Callable[[], bool] | None = None,
    on_cancelled: Callable[[], Exception] | None = None,
) -> Any:
    """Atomically copy new audio files under current ``sprite_prefix`` and append metadata."""
    if is_cancelled and is_cancelled():
        raise (on_cancelled() if on_cancelled else RuntimeError("Voice reference publish cancelled"))

    cleaned_id = str(character_id or "").strip()
    cleaned_name = str(character_name or "").strip()
    if not cleaned_id and not cleaned_name:
        raise CharacterProfileError("Character name is required.")
    character = (
        target.get_by_id(cleaned_id)
        if cleaned_id
        else resolve_mutable_character(target, cleaned_name)
    )
    if character is None:
        raise KeyError(f"Character not found: {cleaned_name or cleaned_id}")

    refs_dir = _voice_refs_dir(voice_dir, character.sprite_prefix)
    refs_dir.mkdir(parents=True, exist_ok=True)
    current = _coerce_voice_refs(getattr(character, "voice_references", None))
    used_tags = {
        normalize_voice_trigger_tag(entry.trigger_tag, coerce=True)
        for entry in current
        if str(entry.trigger_tag or "").strip()
    }
    used_tags.discard("")

    created_files: list[Path] = []
    added: list[VoiceReference] = []
    try:
        for raw_source, template in source_items:
            src = Path(raw_source).expanduser().resolve(strict=True)
            if not src.is_file():
                raise FileNotFoundError(f"Voice file not found: {src}")
            digest = hashlib.sha1(src.read_bytes()).hexdigest()
            dest = refs_dir / voice_ref_filename(src, digest)
            if not dest.exists():
                shutil.copyfile(src, dest)
                created_files.append(dest)
            raw_tag = str(template.trigger_tag or "").strip()
            unique_tag = dedupe_voice_trigger_tag(raw_tag, used_tags) if raw_tag else ""
            if unique_tag:
                used_tags.add(unique_tag)
            added.append(
                template.model_copy(
                    update={
                        "id": str(template.id or "").strip() or uuid4().hex,
                        "path": dest.as_posix(),
                        "trigger_tag": unique_tag,
                    }
                )
            )
        if is_cancelled and is_cancelled():
            raise (
                on_cancelled()
                if on_cancelled
                else RuntimeError("Voice reference publish cancelled")
            )
        updated = character.model_copy(
            update={"voice_references": [*current, *added]}
        )
        target.save_character(updated)
    except BaseException:
        for created in created_files:
            try:
                created.unlink(missing_ok=True)
            except OSError:
                pass
        raise
    return updated


@_with_character_lock
def delete_character_voice_references(
    target: CharacterPersistenceTarget,
    character_name: str,
    ids: Sequence[str],
    *,
    voice_dir: str | Path,
) -> Any:
    """Delete selected voice reference entries and remove unreferenced managed files."""
    cleaned_name = str(character_name or "").strip()
    if not cleaned_name:
        raise CharacterProfileError("Character name is required.")
    character = resolve_mutable_character(target, cleaned_name)
    if character is None:
        raise KeyError(f"Character not found: {cleaned_name}")

    target_ids = {str(item_id or "").strip() for item_id in ids if str(item_id or "").strip()}
    if not target_ids:
        return character

    current = _coerce_voice_refs(getattr(character, "voice_references", None))
    remaining: list[VoiceReference] = []
    removed_paths: list[str] = []
    for entry in current:
        if entry.id in target_ids:
            if entry.path:
                removed_paths.append(entry.path)
        else:
            remaining.append(entry)

    updated = character.model_copy(update={"voice_references": remaining})
    target.save_character(updated)

    still_referenced = {
        _norm_path_key(entry.path) for entry in remaining if entry.path
    }
    if getattr(updated, "refer_audio_path", None):
        still_referenced.add(_norm_path_key(updated.refer_audio_path))
    for sprite in getattr(updated, "sprites", None) or ():
        sp_voice = (
            sprite.get("voice_path")
            if isinstance(sprite, Mapping)
            else getattr(sprite, "voice_path", None)
        )
        if sp_voice:
            still_referenced.add(_norm_path_key(sp_voice))

    refs_dir = _voice_refs_dir(voice_dir, updated.sprite_prefix)
    for raw_path in removed_paths:
        if _norm_path_key(raw_path) in still_referenced:
            continue
        candidate = Path(raw_path).resolve(strict=False)
        if _is_path_inside_dir(candidate, refs_dir) and candidate.is_file():
            try:
                candidate.unlink()
            except OSError:
                pass

    return updated


__all__ = [
    "VOICE_REF_SUBDIR",
    "append_character_voice_references",
    "delete_character_voice_references",
    "publish_character_voice_references",
    "update_character_voice_references",
    "upload_character_voice_references",
    "voice_ref_filename",
]
