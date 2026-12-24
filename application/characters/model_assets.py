"""Shared model import/state operations; formats only interpret files."""

from __future__ import annotations

import json
import re
import shutil
import tempfile
import uuid
from collections.abc import Iterable, Sequence
from pathlib import Path

from application.characters.model_files import owned_model_file
from config.character_ops import save_character_avatar_bank
from config.models import Character, ModelSprites, Sprite
from config.sprites.files import sprite_field
from core.media.asset_import import PendingAssetBatch
from core.media.avatar.registry import adapter_for
from core.media.avatar.state_dependencies import index_path, indexed_state_files, publish_state_bundle
from i18n import current_language, normalize_lang, tr_in_bundle
from sdk.adapters import ModelBootstrapState
from sdk.host.path_utils import safe_child_path, safe_existing_file_path

_MAX_FALLBACK_BOOTSTRAP_STATES = 32
_TAG_KEY_PATTERN = re.compile(r"^[A-Za-z0-9_.-]+\Z")


def _resolve_ui_locale(use_case) -> str:
    state = getattr(use_case, "_state", None)
    stores = getattr(state, "stores", None)
    if stores is not None:
        try:
            raw = str(getattr(stores.system_settings.get(), "ui_language", "") or "").strip()
            if raw:
                return normalize_lang(raw)
        except Exception:
            pass
    cfg_mgr = getattr(state, "config_manager", None)
    cfg = getattr(cfg_mgr, "config", None)
    sys_cfg = getattr(cfg, "system_config", None)
    raw = str(getattr(sys_cfg, "ui_language", "") or "").strip()
    if raw:
        return normalize_lang(raw)
    return current_language()


def _resolve_bootstrap_tag(item: ModelBootstrapState, locale: str) -> str:
    if item.tag_key:
        key = f"bridge.avatar_preset.{item.tag_key}"
        translated = tr_in_bundle(key, locale)
        if translated and translated != key:
            return translated
    cleaned = " ".join(str(item.tag or "").splitlines()).strip()
    fallback_key = " ".join(str(item.tag_key or "").splitlines()).strip()
    return cleaned or fallback_key


def _canonical_state_json(value: dict) -> str:
    return json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True)


def _existing_valid_state_keys(
    model: Path, sprites: Sequence[object], tags: Sequence[str], kind: str
) -> tuple[set[str], set[str]]:
    signatures: set[str] = set()
    valid_tags: set[str] = set()
    root = model.resolve(strict=True).parent
    for index, sprite in enumerate(sprites):
        raw_path = str(sprite_field(sprite, "path") or "")
        if not raw_path:
            continue
        try:
            saved = safe_existing_file_path(raw_path, roots=[root])
            indexed_state_files(model, saved, kind)
            data = json.loads(saved.read_text(encoding="utf-8"))
        except (OSError, ValueError, KeyError, json.JSONDecodeError):
            continue
        if isinstance(data, dict):
            signatures.add(_canonical_state_json(data))
            if index < len(tags) and tags[index].strip():
                valid_tags.add(tags[index].strip().lower())
    return signatures, valid_tags


def _parse_fallback_bootstrap_states(raw: object) -> tuple[ModelBootstrapState, ...]:
    if raw is None:
        return ()
    if not isinstance(raw, list) or len(raw) > _MAX_FALLBACK_BOOTSTRAP_STATES:
        raise ValueError(f"Fallback presets must be a list of at most {_MAX_FALLBACK_BOOTSTRAP_STATES} items")
    items: list[ModelBootstrapState] = []
    for entry in raw:
        if not isinstance(entry, dict) or not isinstance(entry.get("state"), dict):
            raise ValueError("Invalid fallback preset entry")
        tag = entry.get("tag", "")
        tag_key = entry.get("tag_key", "")
        if (
            not isinstance(tag, str)
            or not isinstance(tag_key, str)
            or tag_key != " ".join(tag_key.splitlines())
            or (tag_key and not _TAG_KEY_PATTERN.fullmatch(tag_key))
        ):
            raise ValueError("Invalid fallback preset tag")
        if len(tag) > 200 or len(tag_key) > 64:
            raise ValueError("Fallback preset tag is too long")
        items.append(ModelBootstrapState(state=entry["state"], tag=tag, tag_key=tag_key))
    return tuple(items)


def _write_bootstrap_states(
    adapter,
    model: Path,
    entries: Sequence[ModelBootstrapState],
    locale: str,
    *,
    target_dir: Path | None = None,
    existing_signatures: set[str] | None = None,
    existing_tags: set[str] | None = None,
) -> tuple[list[Sprite], list[str], list[Path]]:
    sprites: list[Sprite] = []
    tags: list[str] = []
    written: list[Path] = []
    seen_signatures = set(existing_signatures or ())
    seen_tags = set(existing_tags or ())
    try:
        for entry in entries:
            parsed = adapter.parse_state(model, entry.state)
            signature = _canonical_state_json(parsed)
            tag = _resolve_bootstrap_tag(entry, locale)
            tag_lower = tag.lower()
            if signature in seen_signatures or (tag_lower and tag_lower in seen_tags):
                continue
            if target_dir is not None:
                target = safe_child_path(target_dir, f"{len(written)}/state.json")
            else:
                target = safe_child_path(model.parent, f"states/{uuid.uuid4().hex}.json")
            published = publish_state_bundle(adapter, model, target, parsed)
            written.append(published)
            sprites.append(Sprite(path=published))
            tags.append(tag)
            seen_signatures.add(signature)
            if tag_lower:
                seen_tags.add(tag_lower)
    except Exception:
        for path in written:
            path.unlink(missing_ok=True)
            index_path(path).unlink(missing_ok=True)
        raise
    return sprites, tags, written


def _retired_state_paths(
    project_root: Path, character: Character, kind: str, paths: Iterable[str | Path],
) -> tuple[str, ...]:
    """Keep the existing grants for valid states, even after they leave the preset list."""
    retained: list[str] = []
    try:
        model = owned_model_file(project_root, character.sprite_prefix, kind, character.avatars[kind].model_path)
    except (ValueError, OSError):
        return ()
    for path in paths:
        try:
            saved = safe_existing_file_path(path, roots=[model.parent])
            indexed_state_files(model, saved, kind)
        except (ValueError, OSError, KeyError):
            # A broken legacy preset can still be removed from the list.
            continue
        retained.append(saved.relative_to(model.parent).as_posix())
    return tuple(retained)


def _save_avatar_bank(
    use_case, name: str, kind: str, bank: ModelSprites, *,
    activate: bool = False, retired_states: tuple[str, ...] = (),
) -> None:
    save_character_avatar_bank(
        use_case._persistence_target(), name, kind, bank,
        activate=activate, retired_states=retired_states,
    )


def import_model_states(use_case, body: dict) -> dict:
    """Stage an entire batch, then publish it with one rollback-safe config write."""
    name, kind = str(body["name"]), str(body["avatar_type"]).strip().lower()
    paths = body["source_paths"]
    if not isinstance(paths, list) or not 1 <= len(paths) <= 100:
        raise ValueError("Select between 1 and 100 preset files")
    character = use_case._character(name)
    expected = character.model_dump(mode="json")
    bank = character.avatars[kind].model_copy(deep=True)
    bank.sprites = [Sprite.model_validate(sprite) for sprite in bank.sprites]
    if bank.model_path != body["model_path"]:
        raise ValueError("Model changed; refresh and retry")
    model = use_case._file(bank.model_path, field="model")
    sources = [use_case._file(path, field="preset") for path in paths]
    adapter = adapter_for(kind)
    tags_to_add: list[str] = []
    with PendingAssetBatch(safe_child_path(model.parent, "states")) as transaction:
        staged = transaction.path
        batch = staged.relative_to(model.parent).as_posix()
        for index, source in enumerate(sources):
            # Managed names avoid URL-unsafe exporter filenames and collisions.
            relative = f"{index}/preset{source.suffix.lower()}"
            target = safe_child_path(staged, relative)
            target.parent.mkdir(parents=True, exist_ok=True)
            try:
                adapter.import_state(model, source, f"{batch}/{relative}", body["state"])
                shutil.copy2(source, target)
                value = adapter.import_state(model, target, f"{batch}/{relative}", body["state"])
            except ValueError as error:
                raise ValueError(f"{source.name}: {error}") from error
            parsed = adapter.parse_state(model, value)
            publish_state_bundle(adapter, model, target.with_name("state.json"), parsed)
            tags_to_add.append(" ".join(source.stem.splitlines()))
        with use_case._mutation_lock:
            if use_case._character(name).model_dump(mode="json") != expected:
                raise ValueError("Character changed during preset import; refresh and retry")
            for index in range(len(sources)):
                bank.sprites.append(Sprite(path=staged / str(index) / "state.json"))
            from core.media.asset_tags import numbered_tags, tag_contents
            old_count = len(bank.sprites) - len(sources)
            tags = tag_contents(bank.emotion_tags, old_count)
            bank.emotion_tags = numbered_tags("立绘", [*tags, *tags_to_add])
            try:
                _save_avatar_bank(use_case, name, kind, bank)
            except Exception as exc:
                if getattr(exc, "published", False):
                    transaction.preserve()
                raise
            transaction.commit()
    return use_case._after_reload(name)


def import_model(use_case, body: dict) -> dict:
    name, kind = str(body["name"]), str(body["avatar_type"]).strip().lower()
    character = use_case._character(name)
    expected = character.model_dump(mode="json")
    source = use_case._file(body["source_path"], field="model entry")
    adapter = adapter_for(kind)
    files = adapter.inspect(source)
    # Each dependency is separately checked against the input grant.
    for file in files.files:
        use_case._file(str(file), field="model dependency")
    root = (
        use_case._media_dir("sprite")
        if hasattr(use_case, "_media_dir")
        else safe_child_path(use_case._resource_paths.project_root, "data/sprite")
    )
    parent = safe_child_path(root, f"{character.sprite_prefix}/avatars/{kind}")
    parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".import-", dir=parent) as directory:
        staged = Path(directory)
        for file in files.files:
            target = safe_child_path(staged, file.relative_to(files.entry.parent).as_posix())
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(file, target)
        adapter.inspect(staged / files.entry.name)
        auto_presets = body.get("auto_presets", True)
        if not isinstance(auto_presets, bool):
            raise ValueError("Invalid auto_presets flag")
        bootstrap_entries = adapter.default_states(staged / files.entry.name) if auto_presets else ()
        locale = _resolve_ui_locale(use_case)
        final = parent / uuid.uuid4().hex
        with use_case._mutation_lock:
            current = use_case._character(name)
            if current.model_dump(mode="json") != expected:
                raise ValueError("Character changed during model import; refresh and retry")
            # Old files remain recoverable, but are not validated for this model.
            # Publish no old states/tags until the user saves states for the new model.
            final_entry = final / files.entry.name
            try:
                shutil.copytree(staged, final)
                sprites: list[Sprite] = []
                tags: list[str] = []
                if bootstrap_entries:
                    sprites, tags, _ = _write_bootstrap_states(adapter, final_entry, bootstrap_entries, locale)
                elif auto_presets and kind == "mmd":
                    from core.media.avatar.mmd_preset import create_default_idle

                    sprites = [Sprite(path=create_default_idle(final_entry))]
                    tags = [tr_in_bundle("bridge.avatar_preset.idle", locale)]
                from core.media.asset_tags import numbered_tags

                bank = ModelSprites(
                    model_path=str(final_entry),
                    sprites=sprites,
                    emotion_tags=numbered_tags("立绘", tags) if sprites else "",
                )
                _save_avatar_bank(use_case, name, kind, bank, activate=True)
            except Exception as exc:
                if not getattr(exc, "published", False) and final.exists():
                    shutil.rmtree(final)
                raise
    return use_case._after_reload(name)


def bootstrap_model_states(use_case, body: dict) -> dict:
    """Append auto-detected starter presets to an already-imported model without duplicating existing states."""
    from core.media.asset_tags import numbered_tags, tag_contents

    name, kind = str(body["name"]), str(body["avatar_type"]).strip().lower()
    fallback_entries = _parse_fallback_bootstrap_states(body.get("fallback_states"))
    adapter = adapter_for(kind)
    locale = _resolve_ui_locale(use_case)
    with use_case._mutation_lock:
        character = use_case._character(name)
        current = character.avatars.get(kind)
        if current is None or not current.model_path or current.model_path != body["model_path"]:
            raise ValueError("Model changed; refresh and retry")
        bank = current.model_copy(deep=True)
        bank.sprites = [Sprite.model_validate(sprite) for sprite in bank.sprites]
        model = use_case._file(bank.model_path, field="model")
        candidates = adapter.default_states(model)
        if not candidates and fallback_entries:
            candidates = fallback_entries
        if not candidates:
            return use_case._after_reload(name)
        existing_tags_list = tag_contents(bank.emotion_tags, len(bank.sprites))
        existing_signatures, existing_tag_set = _existing_valid_state_keys(
            model, bank.sprites, existing_tags_list, kind
        )
        with PendingAssetBatch(safe_child_path(model.parent, "states")) as transaction:
            sprites, tags, _ = _write_bootstrap_states(
                adapter,
                model,
                candidates,
                locale,
                target_dir=transaction.path,
                existing_signatures=existing_signatures,
                existing_tags=existing_tag_set,
            )
            if not sprites:
                return use_case._after_reload(name)
            bank.sprites.extend(sprites)
            bank.emotion_tags = numbered_tags("立绘", [*existing_tags_list, *tags])
            try:
                _save_avatar_bank(use_case, name, kind, bank)
            except Exception as exc:
                if getattr(exc, "published", False):
                    transaction.preserve()
                raise
            transaction.commit()
    return use_case._after_reload(name)


def save_model_state(use_case, body: dict) -> dict:
    name, kind = str(body["name"]), str(body["avatar_type"]).strip().lower()
    index = body["sprite_index"]
    if isinstance(index, bool) or not isinstance(index, int) or index < -1:
        raise ValueError("Invalid sprite_index")
    with use_case._mutation_lock:
        character = use_case._character(name)
        bank = character.avatars[kind].model_copy(deep=True)
        bank.sprites = [Sprite.model_validate(sprite) for sprite in bank.sprites]
        if bank.model_path != body["model_path"]:
            raise ValueError("Model changed; refresh and retry")
        if index == -1:
            if body["path"]:
                raise ValueError("Append requires an empty path")
        elif index >= len(bank.sprites) or str(bank.sprites[index].path) != body["path"]:
            raise ValueError("State changed; refresh and retry")
        model = use_case._file(bank.model_path, field="model")
        adapter = adapter_for(kind)
        state = adapter.parse_state(model, body["state"])
        # New immutable durable state + index pair first; config persistence is the commit point.
        target = safe_child_path(model.parent, f"states/{uuid.uuid4().hex}.json")
        try:
            publish_state_bundle(adapter, model, target, state)
            from core.media.asset_tags import numbered_tags, tag_contents
            tags = tag_contents(bank.emotion_tags, len(bank.sprites))
            sprite = Sprite(path=target) if index == -1 else bank.sprites[index].model_copy(update={"path": str(target)})
            retired = ()
            if index == -1:
                bank.sprites.append(sprite)
                tags.append(str(body["tags"]))
            else:
                retired = _retired_state_paths(
                    use_case._resource_paths.project_root, character, kind, [bank.sprites[index].path],
                )
                bank.sprites[index] = sprite
                tags[index] = str(body["tags"])
            bank.emotion_tags = numbered_tags("立绘", tags)
            _save_avatar_bank(use_case, name, kind, bank, retired_states=retired)
        except Exception as exc:
            if not getattr(exc, "published", False):
                target.unlink(missing_ok=True)
                index_path(target).unlink(missing_ok=True)
            raise
    return use_case._after_reload(name)


def delete_model_states(use_case, body: dict) -> dict:
    from core.media.asset_tags import numbered_tags, tag_contents

    name, kind = str(body["name"]), str(body["avatar_type"]).strip().lower()
    targets = body["states"]
    if not isinstance(targets, list) or not targets:
        raise ValueError("Select at least one model preset")
    adapter_for(kind)
    with use_case._mutation_lock:
        character = use_case._character(name)
        current = character.avatars.get(kind)
        if current is None or not current.model_path or current.model_path != body["model_path"]:
            raise ValueError("Model changed; refresh and retry")
        bank = current.model_copy(deep=True)
        removed: dict[int, str] = {}
        for target in targets:
            if not isinstance(target, dict):
                raise ValueError("Invalid model preset selection")
            index = target.get("sprite_index")
            if isinstance(index, bool) or not isinstance(index, int) or not 0 <= index < len(bank.sprites):
                raise ValueError("State changed; refresh and retry")
            path = str(sprite_field(bank.sprites[index], "path") or "")
            if path != target.get("path") or index in removed:
                raise ValueError("State changed; refresh and retry")
            removed[index] = path
        retired = _retired_state_paths(use_case._resource_paths.project_root, character, kind, removed.values())
        tags = tag_contents(bank.emotion_tags, len(bank.sprites))
        bank.sprites = [sprite for i, sprite in enumerate(bank.sprites) if i not in removed]
        bank.emotion_tags = numbered_tags("立绘", [tag for i, tag in enumerate(tags) if i not in removed])
        _save_avatar_bank(use_case, name, kind, bank, retired_states=retired)
    return use_case._after_reload(name)
