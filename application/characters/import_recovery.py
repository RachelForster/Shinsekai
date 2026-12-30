"""Recover preset transactions before the bridge accepts requests."""

from pathlib import Path

from application.characters.management import CharacterUseCase
from config.sprites.files import sprite_field
from core.media.asset_import import PENDING_MARKER, recover_asset_batches
from core.media.avatar.registry import adapter_for
from core.media.avatar.state_dependencies import indexed_state_files
from core.packaging.voice_sample import recover_voice_samples
from core.storage.layout import StorageLayout
from core.storage.prefix_relocation_journal import recover_pending_prefix_relocations
from sdk.host.path_utils import safe_child_path, safe_existing_path


def recover_prefix_relocations(state) -> int:
    """Converge interrupted ``sprite_prefix`` directory relocations with committed storage."""
    stores = getattr(state, "stores", None)
    layout = (
        getattr(stores, "layout", None)
        if stores is not None
        else None
    )
    if layout is None:
        layout = StorageLayout(Path(state.project_root_dir))

    with CharacterUseCase._mutation_lock:
        if stores is not None:
            def _lookup_prefix(char_id: str) -> str | None:
                found = stores.characters.get(char_id)
                return getattr(found, "sprite_prefix", None) if found is not None else None
        else:
            state.config_manager.reload()

            def _lookup_prefix(char_id: str) -> str | None:
                chars = getattr(getattr(state.config_manager, "config", None), "characters", None) or ()
                for item in chars:
                    if getattr(item, "id", None) == char_id:
                        return getattr(item, "sprite_prefix", None)
                return None

        return recover_pending_prefix_relocations(
            layout.state_dir,
            allowed_roots={
                "sprite": layout.media_dir("sprite"),
                "speech": layout.media_dir("speech"),
                "models": layout.media_dir("models"),
            },
            get_character_prefix=_lookup_prefix,
        )


def recover_voice_designs(state) -> None:
    """Resolve interrupted voice saves against the persisted character catalog."""
    with CharacterUseCase._mutation_lock:
        use_case = CharacterUseCase(state)

        def referenced(batch: Path) -> bool:
            # Re-read only after the OS lease has excluded concurrent writers.
            use_case._refresh_characters_catalog()
            for character in use_case._persistence_target().list_all():
                paths = [character.refer_audio_path, *(ref.path for ref in character.voice_references)]
                if any(raw and batch in Path(raw).resolve().parents for raw in paths):
                    return True
            return False

        recover_voice_samples(use_case._media_dir("speech"), referenced)


def recover_model_imports(state) -> None:
    root = Path(state.project_root_dir)
    with CharacterUseCase._mutation_lock:
        sprite_root = safe_child_path(root, "data/sprite")
        parents = set()
        # Include replaced/deleted banks: an interrupted batch may no longer
        # live beneath the current model. Only the reserved managed tree is scanned.
        for owned in sprite_root.glob("*/avatars/*"):
            try:
                checked = safe_child_path(sprite_root, owned.relative_to(sprite_root))
                for marker in checked.rglob(PENDING_MARKER):
                    bounded = safe_child_path(checked, marker.relative_to(checked))
                    if bounded == marker and marker.parent.parent.name == "states":
                        parents.add(marker.parent.parent)
            except (OSError, ValueError):
                continue

        def is_referenced(batch):
            # Read the durable commit after acquiring this batch's OS lease.
            # Another process may have committed since startup loaded config.
            state.config_manager.reload()
            for character in state.config_manager.config.characters:
                for kind, bank in character.avatars.items():
                    if not bank.model_path:
                        continue
                    owned = safe_child_path(root, f"data/sprite/{character.sprite_prefix}/avatars/{kind}")
                    model = safe_existing_path(bank.model_path, roots=[owned])
                    references = {model}
                    if model.parent == batch.parent.parent:
                        # Also preserve a model's declared texture dependencies.
                        references.update(adapter_for(kind).inspect(model).files)
                        for sprite in bank.sprites:
                            raw = sprite_field(sprite, "path", "")
                            saved = safe_existing_path(raw, roots=[model.parent])
                            references.add(saved)
                            if batch in saved.parents:
                                return True
                            references.update(indexed_state_files(model, saved, kind))
                        for raw in character.avatar_state_history.get(bank.model_path, ()):
                            try:
                                saved = safe_existing_path(raw, roots=[model.parent])
                                if batch in saved.parents:
                                    return True
                                references.update(indexed_state_files(model, saved, kind))
                            except (ValueError, OSError, KeyError):
                                # A stale historical state cannot authorize new dependencies.
                                continue
                    if any(path == batch or batch in path.parents for path in references):
                        return True
            return False

        for parent in parents:
            recover_asset_batches(parent, is_referenced)
