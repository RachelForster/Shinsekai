from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest

from application.media import open_asset_folder as open_asset_folder_mod
from config.models import Background, Character, Effect
from core.storage.layout import StorageLayout
from frontend_bridge_core.routes.router import ApiRequest
from frontend_bridge_core.routes.utility_routes import _open_asset_folder
from sdk.exception import AppError


class _MemoryCatalog:
    def __init__(self, items: list[object]) -> None:
        self._by_id = {getattr(item, "id"): item for item in items}
        self._by_name = {getattr(item, "name"): item for item in items}

    def get(self, entity_id: str) -> object | None:
        return self._by_id.get(entity_id)

    def get_by_name(self, name: str) -> object | None:
        return self._by_name.get(name)

    def list_all(self) -> list[object]:
        return list(self._by_id.values())


def _make_state(tmp_path: Path) -> SimpleNamespace:
    character = Character(id="char-1", name="Alice", color="#5b8def", sprite_prefix="alice_pref")
    no_prefix_character = Character(id="char-2", name="Empty", color="#5b8def", sprite_prefix="")
    traversal_character = Character(id="char-3", name="Bad", color="#5b8def", sprite_prefix="../escape")
    background = Background(id="bg-1", name="School", sprite_prefix="school_bg")
    effect = Effect(id="fx-1", name="Rainstorm")
    layout = StorageLayout(tmp_path)
    stores = SimpleNamespace(
        layout=layout,
        characters=_MemoryCatalog([character, no_prefix_character, traversal_character]),
        backgrounds=_MemoryCatalog([background]),
        effects=_MemoryCatalog([effect]),
    )
    return SimpleNamespace(
        project_root_dir=str(tmp_path),
        stores=stores,
        config_manager=None,
    )


@pytest.mark.parametrize(
    ("entity_type", "name", "category", "expected_parts"),
    [
        ("character", "Alice", "sprites", ("data", "sprite", "alice_pref")),
        ("character", "Alice", "voice_refs", ("data", "speech", "alice_pref", "voice_refs")),
        ("background", "School", "images", ("data", "backgrounds", "school_bg")),
        ("background", "School", "bgm", ("data", "bgm", "school_bg")),
        ("effect", "Rainstorm", "audio", ("data", "effects", "Rainstorm", "audio")),
        ("effect", "Rainstorm", "images", ("data", "effects", "Rainstorm", "images")),
        ("effect", "Rainstorm", "ambient", ("data", "effects", "Rainstorm", "ambient")),
    ],
)
def test_open_asset_folder_resolves_and_creates_managed_directories(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    entity_type: str,
    name: str,
    category: str,
    expected_parts: tuple[str, ...],
) -> None:
    state = _make_state(tmp_path)
    opened: list[str] = []
    monkeypatch.setattr(
        open_asset_folder_mod,
        "open_local_path",
        lambda path: opened.append(path) or {"status": "opened", "path": path},
    )

    result = open_asset_folder_mod.open_asset_folder(
        state,
        tmp_path,
        entity_type=entity_type,
        name=name,
        category=category,
    )

    expected = tmp_path.joinpath(*expected_parts).resolve(strict=False)
    assert expected.is_dir()
    assert result == {"path": expected.as_posix()}
    assert opened == [str(expected)]


def test_open_asset_folder_prefers_entity_id_lookup(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    state = _make_state(tmp_path)
    monkeypatch.setattr(
        open_asset_folder_mod,
        "open_local_path",
        lambda path: {"status": "opened", "path": path},
    )

    result = open_asset_folder_mod.open_asset_folder(
        state,
        tmp_path,
        entity_type="character",
        name="StaleName",
        entity_id="char-1",
        category="sprites",
    )

    expected = (tmp_path / "data" / "sprite" / "alice_pref").resolve(strict=False)
    assert result == {"path": expected.as_posix()}


def test_open_asset_folder_rejects_missing_entity(tmp_path: Path) -> None:
    state = _make_state(tmp_path)
    with pytest.raises(AppError) as exc_info:
        open_asset_folder_mod.open_asset_folder(
            state,
            tmp_path,
            entity_type="character",
            name="Unknown",
            category="sprites",
        )
    assert exc_info.value.error_code == "asset_folder_entity_not_found"
    assert exc_info.value.http_status == 404


@pytest.mark.parametrize(
    ("entity_type", "name", "category"),
    [
        ("unknown", "Alice", "sprites"),
        ("character", "Alice", "audio"),
        ("background", "School", "voice_refs"),
        ("effect", "Rainstorm", "bgm"),
        ("character", "", "sprites"),
    ],
)
def test_open_asset_folder_rejects_invalid_requests(
    tmp_path: Path,
    entity_type: str,
    name: str,
    category: str,
) -> None:
    state = _make_state(tmp_path)
    with pytest.raises(AppError) as exc_info:
        open_asset_folder_mod.open_asset_folder(
            state,
            tmp_path,
            entity_type=entity_type,
            name=name,
            category=category,
        )
    assert exc_info.value.error_code == "asset_folder_invalid_request"
    assert exc_info.value.http_status == 400


@pytest.mark.parametrize("name", ["Empty", "Bad"])
def test_open_asset_folder_rejects_missing_or_unsafe_prefix(tmp_path: Path, name: str) -> None:
    state = _make_state(tmp_path)
    with pytest.raises(AppError) as exc_info:
        open_asset_folder_mod.open_asset_folder(
            state,
            tmp_path,
            entity_type="character",
            name=name,
            category="sprites",
        )
    assert exc_info.value.error_code == "asset_folder_prefix_missing"
    assert exc_info.value.http_status == 400


def test_open_asset_folder_surfaces_host_open_error(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    state = _make_state(tmp_path)
    monkeypatch.setattr(
        open_asset_folder_mod,
        "open_local_path",
        lambda _path: {"error": "explorer unavailable"},
    )
    with pytest.raises(AppError) as exc_info:
        open_asset_folder_mod.open_asset_folder(
            state,
            tmp_path,
            entity_type="character",
            name="Alice",
            category="voice_refs",
        )
    assert exc_info.value.error_code == "asset_folder_open_failed"
    assert exc_info.value.http_status == 500


def test_utility_route_enforces_local_desktop_only(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    state = _make_state(tmp_path)
    monkeypatch.setattr(
        open_asset_folder_mod,
        "open_local_path",
        lambda path: {"status": "opened", "path": path},
    )

    remote_req = ApiRequest(
        state=state,
        method="POST",
        path="/api/files/asset-folder/open",
        query={},
        params={},
        body={"entityType": "character", "name": "Alice", "category": "sprites"},
        is_local_desktop=False,
    )
    with pytest.raises(AppError) as remote_exc:
        _open_asset_folder(remote_req)
    assert remote_exc.value.error_code == "local_app_required"
    assert remote_exc.value.http_status == 403

    plugin_req = ApiRequest(
        state=state,
        method="POST",
        path="/api/files/asset-folder/open",
        query={},
        params={},
        body={"entityType": "character", "name": "Alice", "category": "sprites"},
        auth_plugin_id="plugin-a",
        is_local_desktop=True,
    )
    with pytest.raises(AppError) as plugin_exc:
        _open_asset_folder(plugin_req)
    assert plugin_exc.value.error_code == "local_app_required"
    assert plugin_exc.value.http_status == 403

    local_req = ApiRequest(
        state=state,
        method="POST",
        path="/api/files/asset-folder/open",
        query={},
        params={},
        body={"entityType": "character", "id": "char-1", "name": "Alice", "category": "sprites"},
        is_local_desktop=True,
    )
    response = _open_asset_folder(local_req)
    expected = (tmp_path / "data" / "sprite" / "alice_pref").resolve(strict=False)
    assert response.data == {"path": expected.as_posix()}
