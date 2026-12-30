"""Unit tests for HTTP routes handling character multi-emotion voice references."""

from __future__ import annotations

from http import HTTPStatus
from types import SimpleNamespace

import pytest

from frontend_bridge_core.routes import character_voice_routes
from frontend_bridge_core.routes.api import FrontendBridgeHandler
from frontend_bridge_core.routes.character_voice_routes import CHARACTER_VOICE_ROUTES
from frontend_bridge_core.routes.router import ApiRequest, Router
from sdk.exception import AppError


def test_character_voice_route_contracts() -> None:
    assert {
        (method, route.pattern)
        for route in CHARACTER_VOICE_ROUTES
        for method in route.methods
    } == {
        ("POST", "/api/characters/voice-design/{action}"),
        ("POST", "/api/characters/voice-references/upload"),
        ("POST", "/api/characters/voice-references/update"),
        ("POST", "/api/characters/voice-references/delete"),
        ("POST", "/api/characters/voice-references/annotate"),
        ("POST", "/api/characters/voice-references/smart-pick"),
    }


def test_voice_design_rejects_oversized_body_before_reading() -> None:
    router = Router(list(CHARACTER_VOICE_ROUTES))
    for action in ("options", "polish", "check-slot", "generate", "bind", "trial", "save", "discard"):
        matched = router.match("POST", f"/api/characters/voice-design/{action}")
        assert matched is not None
        limit = matched.route.max_body_bytes
        assert limit == 32 * 1024
        # No rfile is supplied. Reading even one byte before rejection would fail.
        handler = SimpleNamespace(headers={"Content-Length": str(limit + 1)}, close_connection=False)
        with pytest.raises(AppError) as exc:
            FrontendBridgeHandler._read_json(handler, max_body_bytes=limit)
        assert exc.value.http_status == HTTPStatus.REQUEST_ENTITY_TOO_LARGE
        assert handler.close_connection


def test_voice_design_dispatch(monkeypatch: pytest.MonkeyPatch) -> None:
    router = Router(list(CHARACTER_VOICE_ROUTES))
    path = "/api/characters/voice-design/generate"
    matched = router.match("POST", path)
    assert matched is not None
    monkeypatch.setattr(character_voice_routes, "design_voice",
                        lambda state, action, body: {"action": action, "body": body})
    request = ApiRequest(state=SimpleNamespace(), method="POST", path=path,
                         query={}, params=matched.params, body={"name": "Mika"})
    assert matched.route.handler(request).data == {"action": "generate", "body": request.body}


def test_crud_routes_delegate_to_character_operations(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[tuple[str, dict]] = []
    monkeypatch.setattr(
        character_voice_routes,
        "_execute_character_request",
        lambda _state, op, body: calls.append((op.value, dict(body))) or {"name": "Mika"},
    )
    router = Router(list(CHARACTER_VOICE_ROUTES))
    state = SimpleNamespace()

    for path, payload, expected_op in (
        ("/api/characters/voice-references/upload", {"name": "Mika", "paths": ["a.wav"]}, "upload-voice-references"),
        ("/api/characters/voice-references/update", {"name": "Mika", "items": [{"id": "1"}]}, "update-voice-references"),
        ("/api/characters/voice-references/delete", {"name": "Mika", "ids": ["1"]}, "delete-voice-references"),
    ):
        matched = router.match("POST", path)
        assert matched is not None
        res = matched.route.handler(
            ApiRequest(state=state, method="POST", path=path, query={}, params={}, body=payload)
        )
        assert res.data == {"name": "Mika"}
        assert calls[-1] == (expected_op, payload)


def test_annotate_and_smart_pick_routes_enqueue_tasks_and_validate(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        character_voice_routes,
        "_local_file_access_roots",
        lambda _s: (tmp_path,),
    )
    enqueued: list[dict] = []
    monkeypatch.setattr(
        character_voice_routes,
        "run_character_voice_annotate",
        lambda _s, task_id, body: {"taskId": task_id, "body": body, "kind": "annotate"},
    )
    monkeypatch.setattr(
        character_voice_routes,
        "run_character_voice_smart_pick",
        lambda _s, task_id, body, *, file_access_roots=(): {
            "taskId": task_id,
            "body": body,
            "roots": file_access_roots,
            "kind": "pick",
        },
    )

    state = SimpleNamespace()
    router = Router(list(CHARACTER_VOICE_ROUTES))

    # Missing character name triggers AppError with character_name_required
    ann_match = router.match("POST", "/api/characters/voice-references/annotate")
    assert ann_match is not None
    with pytest.raises(AppError) as ann_exc:
        ann_match.route.handler(
            ApiRequest(state=state, method="POST", path="/api/characters/voice-references/annotate", query={}, params={}, body={})
        )
    assert ann_exc.value.error_code == "character_name_required"
    assert ann_exc.value.http_status == 400

    pick_match = router.match("POST", "/api/characters/voice-references/smart-pick")
    assert pick_match is not None
    with pytest.raises(AppError) as pick_name_exc:
        pick_match.route.handler(
            ApiRequest(state=state, method="POST", path="/api/characters/voice-references/smart-pick", query={}, params={}, body={})
        )
    assert pick_name_exc.value.error_code == "character_name_required"
    assert pick_name_exc.value.http_status == 400

    # Missing folderPath triggers AppError with voice_folder_required
    with pytest.raises(AppError) as exc_info:
        pick_match.route.handler(
            ApiRequest(state=state, method="POST", path="/api/characters/voice-references/smart-pick", query={}, params={}, body={"name": "Mika"})
        )
    assert exc_info.value.error_code == "voice_folder_required"
    assert exc_info.value.http_status == 400

    def _run_route_via_handler(path: str, body: dict) -> dict:
        sent: list[tuple[object, HTTPStatus]] = []
        handler = FrontendBridgeHandler.__new__(FrontendBridgeHandler)
        handler.server = SimpleNamespace(state=state)
        handler.path = path
        handler._require_authorized_write = lambda _p: None
        handler._read_json = lambda: body
        handler._send_json = lambda data, status=HTTPStatus.OK: sent.append((data, status))

        def _fake_enqueue(**kwargs):
            enqueued.append(kwargs)
            worker_result = kwargs["worker"]("t-1")
            task = {"id": "t-1", "status": "succeeded", "result": worker_result}
            handler._send_json(task, HTTPStatus.ACCEPTED)
            return task

        handler._enqueue_background_task = _fake_enqueue
        handler.do_POST()
        assert sent[0][1] == HTTPStatus.ACCEPTED
        return sent[0][0]

    ann_task = _run_route_via_handler("/api/characters/voice-references/annotate", {"name": "Mika", "overwrite": True})
    assert ann_task["result"]["kind"] == "annotate"

    pick_task = _run_route_via_handler(
        "/api/characters/voice-references/smart-pick",
        {"name": "Mika", "folderPath": str(tmp_path), "maxCount": 6},
    )
    assert pick_task["result"]["kind"] == "pick"
    assert pick_task["result"]["roots"] == (tmp_path,)
    assert [entry["kind"] for entry in enqueued] == [
        "character-voice-annotate",
        "character-voice-smart-pick",
    ]
    assert enqueued[0]["title_key"] == "character.voiceRefs.taskAnnotateTitle"
    assert enqueued[0]["message_key"] == "character.voiceRefs.taskAnnotateQueued"
    assert enqueued[1]["title_key"] == "character.voiceRefs.taskPickTitle"
    assert enqueued[1]["message_key"] == "character.voiceRefs.taskPickQueued"
