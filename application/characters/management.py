"""Character configuration-and-resource use cases."""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Iterable

from application.media.resource_paths import MediaResourcePaths
from application.runtime.state import _jsonify
from config.character_ops import CHARACTER_MUTATION_LOCK, CharacterPersistenceTarget

from .package_transfer import (
    CharacterExportResult,
    export_character_package_asset,
    import_character_packages,
)
from .persistence import (
    CatalogCharacterTarget,
    refresh_characters_catalog,
    resolve_character_media_dir,
    resolve_character_target,
)
from .profile_mutations import (
    bind_character_voice,
    delete_character_profile,
    save_character_emotion_tags,
    save_character_profile,
    save_character_sprite_scale,
)
from .deletion_guard import deletion_guard, run_unless_persona_removed
from .reset_self_persona import reset_self_persona
from .sprite_assets import (
    auto_group_sprites,
    delete_all_sprites,
    delete_sprite,
    delete_sprite_voice,
    save_sprite_groups,
    save_sprite_voice_text,
    save_sprite_voice_type,
    upload_sprite_voice,
    upload_sprites,
)
from .validation import (
    is_remote_url,
    normalize_voice_type,
    sprite_voice_path,
    uses_remote_gpt_sovits,
    validate_character_payload,
    validate_reference_audio,
    validate_sprite_voice_duration,
)
from .voice_references import (
    delete_voice_references,
    update_voice_references,
    upload_voice_references,
)

_CatalogCharacterTarget = CatalogCharacterTarget


class CharacterOperation(str, Enum):
    IMPORT_MODEL = "import-model"
    IMPORT_MODEL_STATES = "import-model-states"
    BOOTSTRAP_MODEL_STATES = "bootstrap-model-states"
    DELETE_MODEL_STATES = "delete-model-states"
    SAVE_MODEL_STATE = "save-model-state"
    PREVIEW_MMD_MOTION = "preview-mmd-motion"
    SAVE_MMD_MOTION = "save-mmd-motion"
    SAVE = "save"
    SAVE_EMOTION_TAGS = "save-emotion-tags"
    SAVE_SPRITE_SCALE = "save-sprite-scale"
    BIND_VOICE = "bind-voice"
    DELETE = "delete"
    DELETION_GUARD = "deletion-guard"
    RESET_SELF_PERSONA = "reset-self-persona"
    UPLOAD_SPRITES = "upload-sprites"
    DELETE_SPRITE = "delete-sprite"
    DELETE_ALL_SPRITES = "delete-all-sprites"
    UPLOAD_SPRITE_VOICE = "upload-sprite-voice"
    SAVE_SPRITE_VOICE_TEXT = "save-sprite-voice-text"
    SAVE_SPRITE_VOICE_TYPE = "save-sprite-voice-type"
    DELETE_SPRITE_VOICE = "delete-sprite-voice"
    SAVE_SPRITE_GROUPS = "save-sprite-groups"
    AUTO_GROUP_SPRITES = "auto-group-sprites"
    UPLOAD_VOICE_REFERENCES = "upload-voice-references"
    UPDATE_VOICE_REFERENCES = "update-voice-references"
    DELETE_VOICE_REFERENCES = "delete-voice-references"
    IMPORT = "import"
    EXPORT = "export"


@dataclass(frozen=True)
class CharacterRequest:
    operation: CharacterOperation
    payload: dict[str, Any]


def parse_character_request(
    operation: CharacterOperation,
    payload: dict[str, Any],
) -> CharacterRequest:
    if not isinstance(payload, dict):
        raise ValueError("character payload must be an object")
    return CharacterRequest(operation=operation, payload=dict(payload))


class CharacterUseCase:
    """Single application entry point for character resource mutations."""

    _mutation_lock = CHARACTER_MUTATION_LOCK
    _is_remote_url = staticmethod(is_remote_url)
    _normalize_voice_type = staticmethod(normalize_voice_type)
    _sprite_voice_path = staticmethod(sprite_voice_path)
    _validate_reference_audio = staticmethod(validate_reference_audio)
    _validate_sprite_voice_duration = staticmethod(validate_sprite_voice_duration)

    def __init__(
        self,
        state: Any,
        *,
        file_access_roots: Iterable[Path] = (),
        characters: Any | None = None,
    ):
        self._state = state
        self._characters = characters or getattr(
            getattr(state, "stores", None), "characters", None
        )
        project_root = Path(getattr(state, "project_root_dir", "") or Path.cwd())
        self._resource_paths = MediaResourcePaths(
            project_root,
            file_access_roots=file_access_roots,
        )

    def execute(self, request: CharacterRequest) -> Any:
        from application.characters.generate_mmd_motion import preview_generated_mmd_motion, save_generated_mmd_motion
        from application.characters.model_assets import (
            bootstrap_model_states,
            delete_model_states,
            import_model,
            import_model_states,
            save_model_state,
        )

        handlers = {
            CharacterOperation.IMPORT_MODEL: lambda body: import_model(self, body),
            CharacterOperation.IMPORT_MODEL_STATES: lambda body: import_model_states(self, body),
            CharacterOperation.BOOTSTRAP_MODEL_STATES: lambda body: bootstrap_model_states(self, body),
            CharacterOperation.DELETE_MODEL_STATES: lambda body: delete_model_states(self, body),
            CharacterOperation.SAVE_MODEL_STATE: lambda body: save_model_state(self, body),
            CharacterOperation.PREVIEW_MMD_MOTION: lambda body: preview_generated_mmd_motion(self, body),
            CharacterOperation.SAVE_MMD_MOTION: lambda body: save_generated_mmd_motion(self, body),
            CharacterOperation.SAVE: self._save,
            CharacterOperation.SAVE_EMOTION_TAGS: lambda body: save_character_emotion_tags(self, body),
            CharacterOperation.SAVE_SPRITE_SCALE: lambda body: save_character_sprite_scale(self, body),
            CharacterOperation.BIND_VOICE: lambda body: bind_character_voice(self, body),
            CharacterOperation.DELETE: lambda body: delete_character_profile(self, body),
            CharacterOperation.DELETION_GUARD: lambda body: deletion_guard(self, body),
            CharacterOperation.RESET_SELF_PERSONA: lambda body: reset_self_persona(self, body),
            CharacterOperation.UPLOAD_SPRITES: lambda body: upload_sprites(self, body),
            CharacterOperation.DELETE_SPRITE: lambda body: delete_sprite(self, body),
            CharacterOperation.DELETE_ALL_SPRITES: lambda body: delete_all_sprites(self, body),
            CharacterOperation.UPLOAD_SPRITE_VOICE: lambda body: upload_sprite_voice(self, body),
            CharacterOperation.SAVE_SPRITE_VOICE_TEXT: lambda body: save_sprite_voice_text(self, body),
            CharacterOperation.SAVE_SPRITE_VOICE_TYPE: lambda body: save_sprite_voice_type(self, body),
            CharacterOperation.DELETE_SPRITE_VOICE: lambda body: delete_sprite_voice(self, body),
            CharacterOperation.SAVE_SPRITE_GROUPS: lambda body: save_sprite_groups(self, body),
            CharacterOperation.AUTO_GROUP_SPRITES: lambda body: auto_group_sprites(self, body),
            CharacterOperation.UPLOAD_VOICE_REFERENCES: lambda body: upload_voice_references(self, body),
            CharacterOperation.UPDATE_VOICE_REFERENCES: lambda body: update_voice_references(self, body),
            CharacterOperation.DELETE_VOICE_REFERENCES: lambda body: delete_voice_references(self, body),
            CharacterOperation.IMPORT: lambda body: import_character_packages(self, body),
            CharacterOperation.EXPORT: lambda body: export_character_package_asset(self, body),
        }
        # Import prepares outside the lock, then checks the original config at commit.
        if request.operation in (
            CharacterOperation.IMPORT_MODEL,
            CharacterOperation.IMPORT_MODEL_STATES,
            CharacterOperation.PREVIEW_MMD_MOTION,
        ):
            return run_unless_persona_removed(handlers[request.operation], request.payload)
        with self._mutation_lock:
            return run_unless_persona_removed(handlers[request.operation], request.payload)

    def _catalog_target(self) -> CatalogCharacterTarget | None:
        if self._characters is None:
            return None
        return CatalogCharacterTarget(self._characters)

    def _persistence_target(self) -> CharacterPersistenceTarget:
        return resolve_character_target(self._state, characters=self._characters)

    def _media_dir(self, category: str) -> Path:
        return resolve_character_media_dir(
            self._state, self._resource_paths.project_root, category
        )

    def _character(self, name: str) -> Any:
        if self._characters is not None:
            character = self._characters.get_by_name(name)
        else:
            character = self._state.config_manager.get_character_by_name(name)
        if character is None:
            raise KeyError(f"character not found: {name}")
        return character

    def _refresh_characters_catalog(self) -> None:
        refresh_characters_catalog(self._state)

    def _after_reload(self, name: str) -> dict[str, Any]:
        self._refresh_characters_catalog()
        return _jsonify(self._character(name))

    def _file(self, raw: Any, *, field: str) -> Path:
        return self._resource_paths.input_file(raw, field=field)

    def _files(self, raw_paths: Any) -> list[Any]:
        return [
            SimpleNamespace(name=str(path))
            for path in self._resource_paths.input_files(
                raw_paths,
                field="character file",
            )
        ]

    def _uses_remote_gpt_sovits(self) -> bool:
        return uses_remote_gpt_sovits(self._state)

    def _save(self, payload: dict[str, Any]) -> dict[str, Any]:
        return save_character_profile(
            self, payload, validate_payload=validate_character_payload
        )

    def _persist_character(self, character: Any) -> None:
        if self._characters is not None and getattr(character, "id", None):
            self._characters.put(character.id, character)
        else:
            self._state.config_manager.save_characters_config()

    def _update_character_fields(self, name: str, **updates: Any) -> dict[str, Any]:
        character = self._character(name)
        char_id = getattr(character, "id", None)
        patch_fn = (
            getattr(self._characters, "patch", None)
            if self._characters is not None
            else None
        )
        if self._characters is not None and char_id and callable(patch_fn):
            patch_fn(char_id, lambda current: current.model_copy(update=updates))
        else:
            for field, value in updates.items():
                setattr(character, field, value)
            self._persist_character(character)
        return self._after_reload(name)
