"""The built-in persona can be changed like any character and put back to its preset."""

from __future__ import annotations

from pathlib import Path
import shutil
from types import SimpleNamespace

import pytest

from application.characters.management import (
    CharacterOperation,
    CharacterRequest,
    CharacterUseCase,
)
from application.runtime.stores import build_app_stores
from config.models import SELF_PERSONA_ID, SELF_PERSONA_NAME, SELF_PERSONA_SPRITE_PREFIX
from frontend_bridge_core.routes.api import _API_ROUTER

_PNG_1X1 = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x06\x00\x00\x00\x1f\x15c4\x00\x00\x00\rIDATx\x9cc`\x00\x00\x00"
    b"\x02\x00\x01H\xaf\xa4q\x00\x00\x00\x00IEND\xaeB`\x82"
)


@pytest.fixture
def persona(tmp_path: Path):
    stores = build_app_stores(tmp_path, bind_globals=False)
    state = SimpleNamespace(
        project_root_dir=str(tmp_path),
        template_dir_path=str(tmp_path / "templates"),
        stores=stores,
        character_manager=None,
        background_manager=None,
        config_manager=SimpleNamespace(
            config=SimpleNamespace(characters=[], background_list=[]),
            refresh_characters=lambda: None,
            reload=lambda: None,
            get_character_by_name=stores.characters.get_by_name,
        ),
    )
    use_case = CharacterUseCase(state, file_access_roots=[tmp_path])

    def run(operation: CharacterOperation, payload: dict):
        return use_case.execute(CharacterRequest(operation, payload))

    def save(**fields):
        body = {"id": SELF_PERSONA_ID, "name": SELF_PERSONA_NAME, **fields}
        return run(
            CharacterOperation.SAVE,
            {"originalName": fields.pop("_from", SELF_PERSONA_NAME), "character": body},
        )

    def add_picture(name: str = SELF_PERSONA_NAME):
        picture = tmp_path / "me.png"
        picture.write_bytes(_PNG_1X1)
        return run(CharacterOperation.UPLOAD_SPRITES, {"name": name, "paths": [str(picture)]})

    try:
        yield SimpleNamespace(
            run=run, save=save, add_picture=add_picture, stores=stores,
            sprites=Path(stores.layout.media_dir("sprite")),
            speech=Path(stores.layout.media_dir("speech")),
        )
    finally:
        stores.close()


@pytest.mark.parametrize("renamed", [False, True])
def test_explicit_persona_delete_survives_reload(persona, tmp_path, renamed):
    from config.config_manager import ConfigManager
    from application.runtime.stores import AppStoresConfigBackend

    catalog = persona.stores.characters
    name = SELF_PERSONA_NAME
    if renamed:
        name = "My persona"
        persona.save(name=name, sprite_prefix="me")
        persona.add_picture(name)
    with pytest.raises(ValueError):
        persona.run(CharacterOperation.DELETE, {"name": name})
    result = persona.run(CharacterOperation.DELETE, {"name": name, "id": SELF_PERSONA_ID})
    assert name not in result["names"]
    assert catalog.get(SELF_PERSONA_ID) is None
    assert catalog.get_by_name(SELF_PERSONA_NAME) is None
    assert not (persona.sprites / "me").exists()
    reopened = build_app_stores(tmp_path, bind_globals=False)
    try:
        assert reopened.characters.deletion.persona_removed
        assert not reopened.characters.list_catalog()
        manager = SimpleNamespace(
            active_backend=AppStoresConfigBackend(reopened),
            config=SimpleNamespace(characters=reopened.characters.list_all()),
        )
        assert ConfigManager.list_characters_catalog(manager) == []
        assert ConfigManager.get_character_by_name(manager, SELF_PERSONA_NAME) is None
    finally:
        reopened.close()


def test_a_late_save_does_not_bring_a_deleted_persona_back(persona):
    from config.models import build_default_self_persona

    catalog = persona.stores.characters
    persona.save(character_setting="made-up notes")
    persona.run(CharacterOperation.DELETE, {"name": SELF_PERSONA_NAME, "id": SELF_PERSONA_ID})
    by_old_name = {"originalName": SELF_PERSONA_NAME, "character": {"name": SELF_PERSONA_NAME}}

    # A page that was still open, a request on its way, or a write straight to the store.
    for late in (
        lambda: persona.save(character_setting="written after the delete"),
        lambda: persona.run(CharacterOperation.SAVE, by_old_name),
        persona.add_picture,
        lambda: persona.run(CharacterOperation.RESET_SELF_PERSONA, {}),
        lambda: catalog.put(SELF_PERSONA_ID, build_default_self_persona()),
        lambda: catalog.replace_all([build_default_self_persona()]),
        catalog.ensure_self_persona,
    ):
        with pytest.raises((ValueError, KeyError)):
            late()
        assert catalog.get(SELF_PERSONA_ID) is None
        assert catalog.deletion.persona_removed
        assert not catalog.list_catalog()

    # Making it anew is the one way back, and it starts from the preset.
    again = persona.run(CharacterOperation.SAVE, {"character": {"name": SELF_PERSONA_NAME}})
    assert again["id"] == SELF_PERSONA_ID
    assert "made-up notes" not in str(again)
    assert not catalog.deletion.persona_removed
    assert persona.save(character_setting="mine again")["character_setting"] == "mine again"


@pytest.mark.parametrize("is_persona", [False, True])
def test_lock_survives_rename_and_blocks_delete_until_it_is_taken_off(persona, is_persona):
    catalog = persona.stores.characters
    assert _API_ROUTER.match("POST", "/api/characters/deletion-guard").route.name == "characters.deletion-guard"
    saved = persona.save() if is_persona else _add_mika(persona, "mika")
    key = saved["id"]

    def guard(action):
        return persona.run(CharacterOperation.DELETION_GUARD, {"id": key, "action": action})

    assert guard("status") == {"ok": True, "locked": False}
    assert guard("lock") == {"ok": True, "locked": True}
    assert guard("lock") == {"ok": True, "locked": True}
    updated = persona.run(CharacterOperation.SAVE, {
        "originalName": saved["name"], "character": {**saved, "name": "NewName"},
    })
    assert updated["id"] == key
    assert "lock" not in str(updated)
    assert guard("status")["locked"]
    request = {"id": key, "name": "NewName"}
    with pytest.raises(ValueError):
        persona.run(CharacterOperation.DELETE, request)
    if is_persona:
        with pytest.raises(ValueError):
            persona.run(CharacterOperation.RESET_SELF_PERSONA, {})
    with pytest.raises(ValueError):
        catalog.replace_all([])
    with pytest.raises(ValueError):
        catalog.delete(key)
    assert guard("unlock") == {"ok": True, "locked": False}
    assert guard("unlock") == {"ok": True, "locked": False}
    assert catalog.get(key).name == "NewName"
    with pytest.raises(ValueError):
        persona.run(CharacterOperation.DELETE, {**request, "id": "stale"})
    persona.run(CharacterOperation.DELETE, request)
    assert catalog.get(key) is None


def test_only_a_character_that_exists_can_be_locked(persona):
    def guard(payload):
        return persona.run(CharacterOperation.DELETION_GUARD, payload)

    assert guard({"id": "nobody", "action": "lock"}) == {"ok": False, "locked": False}
    assert guard({"id": "nobody", "action": "unlock"}) == {"ok": True, "locked": False}
    for bad in ({"action": "lock"}, {"id": "", "action": "lock"}, {"id": "nobody", "action": "open"}):
        with pytest.raises(ValueError):
            guard(bad)


def test_list_deletion_locks_returns_only_active_locks(persona):
    def guard(payload):
        return persona.run(CharacterOperation.DELETION_GUARD, payload)

    persona.save()
    mika = _add_mika(persona, "mika")
    assert guard({"action": "list"}) == {"ok": True, "ids": []}

    assert guard({"id": mika["id"], "action": "lock"}) == {"ok": True, "locked": True}
    assert guard({"id": SELF_PERSONA_ID, "action": "lock"}) == {"ok": True, "locked": True}
    listed = guard({"action": "list"})
    assert listed["ok"] is True
    assert set(listed["ids"]) == {mika["id"], SELF_PERSONA_ID}

    assert guard({"id": SELF_PERSONA_ID, "action": "unlock"}) == {"ok": True, "locked": False}
    persona.run(CharacterOperation.DELETE, {"name": SELF_PERSONA_NAME, "id": SELF_PERSONA_ID})
    # Deleted self-persona tombstone (removed=1) must not appear as locked.
    assert guard({"action": "list"}) == {"ok": True, "ids": [mika["id"]]}


def test_a_lock_kept_by_an_earlier_build_is_a_plain_lock(persona):
    """Earlier builds kept a password check in extra columns of the same table."""
    catalog = persona.stores.characters
    saved = _add_mika(persona, "mika")
    key = saved["id"]
    with catalog.deletion.engine.write_connection() as db:
        db.execute("DROP TABLE character_deletion")
        db.execute(
            "CREATE TABLE character_deletion (character_id TEXT PRIMARY KEY, salt BLOB, verifier BLOB,"
            " iterations INTEGER, removed INTEGER NOT NULL DEFAULT 0)"
        )
        db.execute(
            "INSERT INTO character_deletion(character_id,salt,verifier,iterations) VALUES(?,?,?,?)",
            (key, b"made-up", b"made-up", 1),
        )
        catalog.deletion.migrate(db)

    def guard(action):
        return persona.run(CharacterOperation.DELETION_GUARD, {"id": key, "action": action})

    request = {"id": key, "name": saved["name"]}
    assert guard("status") == {"ok": True, "locked": True}
    with pytest.raises(ValueError):
        persona.run(CharacterOperation.DELETE, request)
    assert guard("unlock") == {"ok": True, "locked": False}
    assert guard("lock") == {"ok": True, "locked": True}
    assert guard("unlock") == {"ok": True, "locked": False}
    persona.run(CharacterOperation.DELETE, request)
    assert catalog.get(key) is None


def test_folder_can_be_renamed_and_pictures_move_along(persona) -> None:
    persona.save(sprite_prefix=SELF_PERSONA_SPRITE_PREFIX)
    uploaded = persona.add_picture()
    old_file = Path(uploaded["sprites"][0]["path"]).name
    assert (persona.sprites / SELF_PERSONA_SPRITE_PREFIX / old_file).is_file()

    saved = persona.save(sprite_prefix="me")

    assert saved["id"] == SELF_PERSONA_ID
    assert saved["sprite_prefix"] == "me"
    assert "me" in Path(saved["sprites"][0]["path"]).parts
    assert (persona.sprites / "me" / old_file).is_file()
    assert not (persona.sprites / SELF_PERSONA_SPRITE_PREFIX).exists()
    # It is still the same persona after the next read, and can go back to the old folder.
    assert persona.stores.characters.get(SELF_PERSONA_ID).sprite_prefix == "me"
    back = persona.save(sprite_prefix=SELF_PERSONA_SPRITE_PREFIX)
    assert back["sprite_prefix"] == SELF_PERSONA_SPRITE_PREFIX
    assert (persona.sprites / SELF_PERSONA_SPRITE_PREFIX / old_file).is_file()


def test_folder_rules_that_protect_other_characters_stay(persona) -> None:
    persona.run(
        CharacterOperation.SAVE,
        {"character": {"name": "Mika", "color": "#fff", "sprite_prefix": "mika"}},
    )
    with pytest.raises(RuntimeError, match="Mika"):
        persona.save(sprite_prefix="mika")
    persona.save(sprite_prefix="me")
    # The preset's own folder stays reserved, or a reset could land in someone else's files.
    with pytest.raises(RuntimeError, match=SELF_PERSONA_SPRITE_PREFIX):
        persona.run(
            CharacterOperation.SAVE,
            {
                "originalName": "Mika",
                "character": {"name": "Mika", "sprite_prefix": SELF_PERSONA_SPRITE_PREFIX},
            },
        )


def test_reset_clears_everything_but_the_identity(persona) -> None:
    persona.save(sprite_prefix="me", name="浅羽", character_setting="爱喝咖啡", color="#112233")
    persona.add_picture("浅羽")
    (persona.speech / "me").mkdir(parents=True)
    (persona.speech / "me" / "line.wav").write_bytes(b"voice")

    result = persona.run(CharacterOperation.RESET_SELF_PERSONA, {})

    character = result["character"]
    assert result["filesRemain"] is False
    assert character["id"] == SELF_PERSONA_ID
    assert character["name"] == SELF_PERSONA_NAME
    assert character["sprite_prefix"] == SELF_PERSONA_SPRITE_PREFIX
    assert character["character_setting"] == ""
    assert character["sprites"] == []
    assert not (persona.sprites / "me").exists()
    assert not (persona.speech / "me").exists()
    stored = persona.stores.characters.get(SELF_PERSONA_ID)
    assert (stored.name, stored.character_setting, stored.sprites) == (SELF_PERSONA_NAME, "", [])
    assert persona.stores.characters.get_by_name("浅羽") is None


def test_reset_twice_and_without_any_files_is_harmless(persona) -> None:
    for _ in range(2):
        result = persona.run(CharacterOperation.RESET_SELF_PERSONA, {})
        assert result["character"]["name"] == SELF_PERSONA_NAME
        assert result["filesRemain"] is False


@pytest.mark.parametrize("theirs", ["shared/mika", "Shared\\Mika", "shared/", "__self__/mika"])
def test_a_folder_inside_around_or_equal_to_another_one_is_refused(persona, theirs) -> None:
    persona.save(sprite_prefix="shared")
    with pytest.raises(RuntimeError):
        _add_mika(persona, theirs)
    _add_mika(persona, "mika/pictures")
    with pytest.raises(RuntimeError, match="Mika"):
        persona.save(sprite_prefix="mika")
    with pytest.raises(RuntimeError, match="Mika"):
        persona.save(sprite_prefix="mika/pictures/me")
    persona.save(sprite_prefix="mika2")


def _add_mika(persona, prefix: str) -> dict:
    return persona.run(
        CharacterOperation.SAVE,
        {"character": {"name": "Mika", "color": "#fff", "sprite_prefix": prefix}},
    )


def _nest_mika_in_the_persona_folder(persona) -> Path:
    """Such folders could be chosen in earlier versions. Returns Mika's picture."""
    persona.save(sprite_prefix="shared")
    _add_mika(persona, "mika")
    mika = persona.stores.characters.get_by_name("Mika")
    persona.stores.characters.put(
        mika.id, mika.model_copy(update={"sprite_prefix": "shared/group/mika"})
    )
    persona.add_picture("Mika")
    (picture,) = (persona.sprites / "shared/group/mika").rglob("*.png")
    return picture


def test_moving_the_folder_does_not_take_another_character_along(persona) -> None:
    picture = _nest_mika_in_the_persona_folder(persona)
    persona.add_picture()

    with pytest.raises(RuntimeError, match="shared/group/mika"):
        persona.save(sprite_prefix="me")
    assert persona.stores.characters.get(SELF_PERSONA_ID).sprite_prefix == "shared"
    persona.save(sprite_prefix="shared", character_setting="still editable")
    assert picture.is_file()

    # Once the other character has a folder of its own, the way is free.
    mika = persona.run(
        CharacterOperation.SAVE,
        {"originalName": "Mika", "character": {"name": "Mika", "sprite_prefix": "mika"}},
    )
    assert "shared" not in Path(mika["sprites"][0]["path"]).parts
    assert persona.save(sprite_prefix="me")["sprite_prefix"] == "me"
    assert len(list((persona.sprites / "mika").rglob("*.png"))) == 1


def test_reset_removes_only_the_personas_files_from_a_folder_it_shares(persona) -> None:
    picture = _nest_mika_in_the_persona_folder(persona)
    persona.add_picture()
    (persona.sprites / "shared" / "group" / "mine.png").write_bytes(_PNG_1X1)
    (persona.speech / "shared" / "voice_refs").mkdir(parents=True)

    result = persona.run(CharacterOperation.RESET_SELF_PERSONA, {})

    assert result["filesRemain"] is False
    left = [item for item in (persona.sprites / "shared").rglob("*") if item.is_file()]
    assert left == [picture]
    assert not (persona.speech / "shared").exists()


def test_reset_reports_files_that_are_in_use(persona, monkeypatch) -> None:
    persona.save(sprite_prefix="me", character_setting="old text")
    persona.add_picture()

    def locked(_path, *_args, **_kwargs):
        raise PermissionError("in use")

    monkeypatch.setattr(shutil, "rmtree", locked)
    result = persona.run(CharacterOperation.RESET_SELF_PERSONA, {})

    assert result["filesRemain"] is True
    assert result["character"]["character_setting"] == ""
    assert persona.stores.characters.get(SELF_PERSONA_ID).sprites == []


def test_the_plain_delete_still_refuses_the_persona(persona) -> None:
    persona.save(sprite_prefix="me", character_setting="keep me")
    with pytest.raises(ValueError):
        persona.run(CharacterOperation.DELETE, {"name": SELF_PERSONA_NAME})
    assert persona.stores.characters.get(SELF_PERSONA_ID).character_setting == "keep me"


def test_reset_is_reachable_over_http() -> None:
    matched = _API_ROUTER.match("POST", "/api/characters/self/reset")
    assert matched is not None
    assert matched.route.name == "characters.self.reset"
