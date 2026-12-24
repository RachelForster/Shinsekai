import json
from pathlib import Path
from types import SimpleNamespace
import pytest
from application.characters.management import CharacterOperation, CharacterRequest, CharacterUseCase
from config.character_ops.manager import CharacterManager
from config.models import Character
from core.media.avatar.registry import configure_builtin_formats
from test.fixtures.pmx import pmx_bytes
from test.fixtures.mmd_motion import vpd_bytes, vmd_bytes


@pytest.fixture
def harness(tmp_path):
    configure_builtin_formats()
    source = tmp_path / "source"
    source.mkdir()
    (source / "sample.moc3").write_text("moc")
    (source / "texture.png").write_text("texture")
    entry = source / "sample.model3.json"
    entry.write_text(json.dumps({"Version": 3, "FileReferences": {"Moc": "sample.moc3", "Textures": ["texture.png"]}}))
    character = Character(name="Haru", color="#fff", sprite_prefix="haru")
    class Config:
        config = SimpleNamespace(characters=[character])
        def get_character_by_name(self, name):
            return next((c for c in self.config.characters if c.name == name), None)
        def save_characters_config(self):
            (tmp_path / "characters.json").write_text(json.dumps([c.model_dump(mode="json") for c in self.config.characters]))
        def reload(self):
            self.config.characters = [Character.model_validate(c) for c in json.loads((tmp_path / "characters.json").read_text())]
    config = Config()
    manager = CharacterManager.__new__(CharacterManager)
    manager._config_manager = config
    state = SimpleNamespace(config_manager=config, character_manager=manager, project_root_dir=str(tmp_path))
    return state, CharacterUseCase(state), entry


@pytest.fixture(params=["config", "catalog"])
def preset_persistence_harness(harness, request):
    if request.param == "config":
        yield harness
        return

    from application.runtime.stores import build_app_stores

    state, _, entry = harness
    stores = build_app_stores(Path(state.project_root_dir), bind_globals=False)
    try:
        character = state.config_manager.get_character_by_name("Haru")
        stores.characters.put(character.id, character)
        state.stores = stores
        state.character_manager = None

        def refresh_characters():
            state.config_manager.config.characters = list(stores.characters.list_all())

        state.config_manager.refresh_characters = refresh_characters
        refresh_characters()
        yield state, CharacterUseCase(state), entry
    finally:
        stores.close()


def execute(use_case, operation, **body):
    return use_case.execute(CharacterRequest(operation, body))


def _mmd_batch(harness):
    state, use_case, entry = harness
    model = entry.with_name("sample.pmx")
    model.write_bytes(pmx_bytes())
    imported = execute(use_case, CharacterOperation.IMPORT_MODEL, name="Haru", avatar_type="mmd", source_path=str(model))
    pose = entry.with_name("wave.vpd")
    pose.write_bytes(vpd_bytes())
    motion = entry.with_name("wave.vmd")
    motion.write_bytes(vmd_bytes())
    body = dict(name="Haru", avatar_type="mmd", model_path=imported["avatars"]["mmd"]["model_path"],
                source_paths=[str(pose), str(motion)],
                state={"morphs": {}, "mouthMorph": "", "blinkMorph": "",
                       "camera": {"yaw": 20, "pitch": 0, "zoom": 2, "panX": 0, "panY": 0}})
    return state, use_case, body
