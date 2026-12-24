from __future__ import annotations

from http import HTTPStatus
from types import SimpleNamespace

import pytest

from application.characters import CharacterOperation
from application.effects import EffectOperation
from frontend_bridge_core.routes.api import FrontendBridgeHandler
from frontend_bridge_core.routes.background_routes import BACKGROUND_ROUTES
from frontend_bridge_core.routes.character_routes import CHARACTER_ROUTES
from frontend_bridge_core.routes.effect_routes import EFFECT_ROUTES
from frontend_bridge_core.routes.router import (
    ApiRequest,
    BodyKind,
    JsonResponse,
    Router,
)

RESOURCE_ROUTES = (
    *CHARACTER_ROUTES,
    *BACKGROUND_ROUTES,
    *EFFECT_ROUTES,
)


def test_character_revision_does_not_read_or_serialize_character_details():
    from frontend_bridge_core.routes.character_routes import _list_characters

    class Manager:
        characters_revision = "saved-version"

        @property
        def config(self):
            raise AssertionError("Version polling must not read the full character catalog")

    response = _list_characters(ApiRequest(
        state=SimpleNamespace(config_manager=Manager()),
        method="GET", path="/api/characters", query={"view": ["revision"]}, params={}, body={},
    ))
    assert response == JsonResponse("saved-version")


def _contracts(routes) -> set[tuple[str, str]]:
    return {(method, route.pattern) for route in routes for method in route.methods}


def _request(
    router: Router,
    state,
    method: str,
    path: str,
    body: dict | None = None,
) -> ApiRequest:
    matched = router.match(method, path)
    assert matched is not None
    return ApiRequest(
        state=state,
        method=method,
        path=path,
        query={},
        params=matched.params,
        body=body or {},
    )


def test_character_route_contracts_remain_stable() -> None:
    assert _contracts(CHARACTER_ROUTES) == {
        ("GET", "/api/characters"),
        ("POST", "/api/characters"),
        ("POST", "/api/characters/ai-brief"),
        ("POST", "/api/characters/ai-setting"),
        ("POST", "/api/characters/ensure-briefs"),
        ("POST", "/api/characters/emotion-tags"),
        ("POST", "/api/characters/model/import"),
        ("POST", "/api/characters/model/mmd-motion/preview"),
        ("POST", "/api/characters/model/mmd-motion/save"),
        ("POST", "/api/characters/model/state"),
        ("POST", "/api/characters/model/states/bootstrap"),
        ("POST", "/api/characters/model/states/delete"),
        ("POST", "/api/characters/model/states/import"),
        ("POST", "/api/characters/{name}/model/annotate"),
        ("POST", "/api/characters/sprite-scale"),
        ("POST", "/api/characters/sprite-voice/delete"),
        ("POST", "/api/characters/sprite-voice/text"),
        ("POST", "/api/characters/sprite-voice/upload"),
        ("POST", "/api/characters/sprite-voice/voice-type"),
        ("POST", "/api/characters/sprites/animate"),
        ("GET", "/api/characters/sprites/mouth/profile"),
        ("POST", "/api/characters/sprites/mouth/status"),
        ("POST", "/api/characters/sprites/mouth/configure"),
        ("POST", "/api/characters/sprites/mouth/models/import"),
        ("POST", "/api/characters/sprites/mouth/models/download"),
        ("POST", "/api/characters/sprites/mouth/runtime/install"),
        ("POST", "/api/characters/sprites/mouth/generate"),
        ("POST", "/api/characters/sprites/mouth/read"),
        ("POST", "/api/characters/sprites/mouth/save"),
        ("POST", "/api/characters/sprites/mouth/remove"),
        ("POST", "/api/characters/sprites/transitions/analyze"),
        ("POST", "/api/characters/sprites/transitions/generate"),
        ("POST", "/api/characters/sprites/transitions/save"),
        ("POST", "/api/characters/sprites/auto-group"),
        ("POST", "/api/characters/sprites/auto-label"),
        ("POST", "/api/characters/sprites/delete"),
        ("POST", "/api/characters/sprites/delete-all"),
        ("POST", "/api/characters/sprites/frame"),
        ("POST", "/api/characters/sprites/groups"),
        ("POST", "/api/characters/sprites/remove-background"),
        ("POST", "/api/characters/sprites/import-generated"),
        ("POST", "/api/characters/sprites/plan"),
        ("POST", "/api/characters/sprites/render"),
        ("POST", "/api/characters/sprites/upload"),
        ("POST", "/api/characters/translate"),
        ("POST", "/api/characters/voice/prepare"),
        ("PUT", "/api/characters"),
        ("DELETE", "/api/characters/{name}"),
    }


def test_bootstrap_presets_route_executes_bootstrap_operation(monkeypatch):
    from application.characters import CharacterOperation
    from frontend_bridge_core.routes import character_routes

    state = SimpleNamespace()
    captured = []
    monkeypatch.setattr(
        character_routes,
        "_execute_character_request",
        lambda st, op, body: captured.append((st, op, body)) or {"ok": True},
    )
    body = {"name": "Alice", "avatar_type": "vrm", "model_path": "/models/alice.vrm"}
    router = Router(list(CHARACTER_ROUTES))
    request = _request(router, state, "POST", "/api/characters/model/states/bootstrap", body)
    response = router.match(request.method, request.path).route.handler(request)
    assert response.data == {"ok": True}
    assert captured == [(state, CharacterOperation.BOOTSTRAP_MODEL_STATES, body)]


def test_batch_presets_route_uses_character_task_and_copies_payload(monkeypatch):
    state = SimpleNamespace()
    body = {"name": "Alice", "avatar_type": "mmd", "source_paths": ["pose.vpd", "nod.vmd"]}
    calls = []
    monkeypatch.setattr("frontend_bridge_core.routes.character_routes._execute_character_request",
                        lambda state, operation, payload: calls.append((operation, payload)) or "imported")
    router = Router(list(CHARACTER_ROUTES))
    request = _request(router, state, "POST", "/api/characters/model/states/import", body)
    response = router.match(request.method, request.path).route.handler(request)
    assert response.kind == "character-preset-import"
    assert response.worker("task") == "imported"
    assert calls == [(CharacterOperation.IMPORT_MODEL_STATES, body)]
    assert calls[0][1] is not body


def test_mmd_motion_preview_is_a_task_and_save_is_explicit(monkeypatch):
    state = SimpleNamespace()
    calls = []
    monkeypatch.setattr("frontend_bridge_core.routes.character_routes._execute_character_request",
                        lambda state, operation, payload: calls.append((operation, payload)) or "result")
    router = Router(list(CHARACTER_ROUTES))
    body = {"name": "Alice", "model_path": "model.pmx", "prompt": "nod"}
    preview = router.match("POST", "/api/characters/model/mmd-motion/preview").route.handler(
        _request(router, state, "POST", "/api/characters/model/mmd-motion/preview", body))
    assert preview.kind == "mmd-motion-preview"
    assert preview.title_key == "character.avatar.mmd.generateTitle"
    assert preview.message_key == "task.phase.queued"
    assert calls == []
    assert preview.worker("task") == "result"
    assert calls == [(CharacterOperation.PREVIEW_MMD_MOTION, body)]
    assert calls[0][1] is not body
    saved = router.match("POST", "/api/characters/model/mmd-motion/save").route.handler(
        _request(router, state, "POST", "/api/characters/model/mmd-motion/save", body))
    assert isinstance(saved, JsonResponse)
    assert calls[-1] == (CharacterOperation.SAVE_MMD_MOTION, body)


def test_background_route_contracts_remain_stable() -> None:
    assert _contracts(BACKGROUND_ROUTES) == {
        ("GET", "/api/backgrounds"),
        ("POST", "/api/backgrounds"),
        ("POST", "/api/backgrounds/bgm-tags"),
        ("POST", "/api/backgrounds/bgm/delete"),
        ("POST", "/api/backgrounds/bgm/delete-all"),
        ("POST", "/api/backgrounds/bgm/upload"),
        ("POST", "/api/backgrounds/images/auto-label"),
        ("POST", "/api/backgrounds/images/delete"),
        ("POST", "/api/backgrounds/images/delete-all"),
        ("POST", "/api/backgrounds/images/upload"),
        ("POST", "/api/backgrounds/tags"),
        ("POST", "/api/backgrounds/translate"),
        ("PUT", "/api/backgrounds"),
        ("DELETE", "/api/backgrounds/{name}"),
    }


def test_effect_route_contracts_remain_stable() -> None:
    assert _contracts(EFFECT_ROUTES) == {
        ("GET", "/api/effects"),
        ("POST", "/api/effects"),
        ("POST", "/api/effects/audio-tags"),
        ("POST", "/api/effects/audio/delete"),
        ("POST", "/api/effects/audio/delete-all"),
        ("POST", "/api/effects/audio/upload"),
        ("POST", "/api/effects/ambient-tags"),
        ("POST", "/api/effects/ambient-layers"),
        ("POST", "/api/effects/ambient/audio/upload"),
        ("POST", "/api/effects/ambient/delete"),
        ("POST", "/api/effects/ambient/upload"),
        ("POST", "/api/effects/image-tags"),
        ("POST", "/api/effects/images/audio/upload"),
        ("POST", "/api/effects/images/delete"),
        ("POST", "/api/effects/images/upload"),
        ("PUT", "/api/effects"),
        ("DELETE", "/api/effects/{name}"),
    }


def test_resource_list_routes_return_existing_config_collections() -> None:
    characters = [SimpleNamespace(name="A")]
    backgrounds = [SimpleNamespace(name="B")]
    effects = [SimpleNamespace(name="C")]
    state = SimpleNamespace(
        config_manager=SimpleNamespace(
            config=SimpleNamespace(
                characters=characters,
                background_list=backgrounds,
                effect_list=effects,
            )
        )
    )
    router = Router(list(RESOURCE_ROUTES))

    responses = [
        router.match("GET", path).route.handler(  # type: ignore[union-attr]
            _request(router, state, "GET", path)
        )
        for path in ("/api/characters", "/api/backgrounds", "/api/effects")
    ]

    assert [response.data for response in responses] == [
        characters,
        backgrounds,
        effects,
    ]


def test_character_json_route_forwards_the_unchanged_body(monkeypatch) -> None:
    state = object()
    body = {"name": "Alice", "avatar": "alice.png"}
    saved = {"name": "Alice"}
    received: list[tuple[object, CharacterOperation, dict]] = []
    monkeypatch.setattr(
        "frontend_bridge_core.routes.character_routes._execute_character_request",
        lambda request_state, operation, request_body: (
            received.append((request_state, operation, request_body)) or saved
        ),
    )
    router = Router(list(CHARACTER_ROUTES))
    request = _request(router, state, "PUT", "/api/characters", body)

    matched = router.match(request.method, request.path)
    assert matched is not None
    response = matched.route.handler(request)

    assert response.data == saved
    assert received == [(state, CharacterOperation.SAVE, body)]


def test_handler_dispatches_registered_resource_route() -> None:
    characters = [SimpleNamespace(name="Alice")]
    handler = FrontendBridgeHandler.__new__(FrontendBridgeHandler)
    handler.server = SimpleNamespace(
        state=SimpleNamespace(
            config_manager=SimpleNamespace(
                config=SimpleNamespace(characters=characters)
            )
        )
    )
    handler.path = "/api/characters"
    handler._require_authorized_read = lambda _path: None
    sent: list[tuple[object, HTTPStatus]] = []
    handler._send_json = lambda data, status=HTTPStatus.OK: sent.append((data, status))

    handler.do_GET()

    assert sent == [(characters, HTTPStatus.OK)]


def test_handler_delete_resource_route_does_not_read_a_json_body(monkeypatch) -> None:
    state = SimpleNamespace()
    deleted: list[tuple[object, EffectOperation, str]] = []
    monkeypatch.setattr(
        "frontend_bridge_core.routes.effect_routes._execute_effect",
        lambda request, operation, *, name="": (
            deleted.append((request.state, operation, name))
            or JsonResponse({"message": "deleted"})
        ),
    )
    handler = FrontendBridgeHandler.__new__(FrontendBridgeHandler)
    handler.server = SimpleNamespace(state=state)
    handler.path = "/api/effects/Thunder%20Clap"
    handler._require_authorized_write = lambda _path: None
    handler._read_json = lambda: pytest.fail("DELETE route must not read a JSON body")
    sent: list[tuple[object, HTTPStatus]] = []
    handler._send_json = lambda data, status=HTTPStatus.OK: sent.append((data, status))

    handler._handle_write("DELETE")

    assert deleted == [(state, EffectOperation.DELETE, "Thunder Clap")]
    assert sent == [({"message": "deleted"}, HTTPStatus.OK)]


def test_dynamic_delete_routes_decode_names_and_do_not_require_bodies(
    monkeypatch,
) -> None:
    deleted: list[tuple[str, str]] = []
    invalidated = []
    monkeypatch.setattr(
        "application.chat.conversation_library.update_conversation_character",
        lambda _state, name: invalidated.append(name),
    )
    class _CharactersCatalog:
        def __init__(self) -> None:
            self.items = {
                "alice": SimpleNamespace(id="alice", name="Alice A", sprite_prefix=""),
            }

        def get(self, char_id: str):
            return self.items.get(char_id)

        def get_by_name(self, name: str):
            return next((c for c in self.items.values() if c.name == name), None)

        def list_all(self):
            return list(self.items.values())

        def ensure_self_persona(self):
            return None

        def put(self, char_id: str, char):
            self.items[char_id] = char

        def delete(self, char_id: str) -> bool:
            removed = self.items.pop(char_id, None)
            if removed is None:
                return False
            deleted.append(("character", removed.name))
            return True

    catalog = _CharactersCatalog()
    state = SimpleNamespace(
        config_manager=SimpleNamespace(
            get_character_by_name=catalog.get_by_name,
            reload=lambda: None,
        ),
        stores=SimpleNamespace(characters=catalog),
        background_manager=SimpleNamespace(
            delete_background=lambda name: (
                deleted.append(("background", name)) or ("deleted", ["Remaining"])
            )
        ),
    )
    monkeypatch.setattr(
        "frontend_bridge_core.routes.effect_routes._execute_effect",
        lambda request, operation, *, name="": (
            deleted.append(("effect", name)) or JsonResponse({"message": "deleted"})
        ),
    )
    router = Router(list(RESOURCE_ROUTES))

    for path in (
        "/api/characters/Alice%20A",
        "/api/backgrounds/Room%201",
        "/api/effects/Thunder%20Clap",
    ):
        request = _request(router, state, "DELETE", path)
        matched = router.match("DELETE", path)
        assert matched is not None
        assert matched.route.body_kind is BodyKind.NONE
        matched.route.handler(request)

    assert deleted == [
        ("character", "Alice A"),
        ("background", "Room 1"),
        ("effect", "Thunder Clap"),
    ]
    assert invalidated == ["Alice A"]


@pytest.mark.parametrize(
    "message",
    [
        "找不到背景",
        "请选择背景",
        "删除失败",
    ],
)
def test_background_delete_preserves_error_detection(message: str) -> None:
    state = SimpleNamespace(
        background_manager=SimpleNamespace(
            delete_background=lambda _name: (message, [])
        )
    )
    router = Router(list(BACKGROUND_ROUTES))
    request = _request(router, state, "DELETE", "/api/backgrounds/Room")
    matched = router.match(request.method, request.path)
    assert matched is not None

    with pytest.raises(RuntimeError, match=message):
        matched.route.handler(request)
