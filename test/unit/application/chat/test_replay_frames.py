from __future__ import annotations

import threading
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

from application.chat.history.replay import ChatReplayService
from application.chat.history.replay_store import ReplayRecorder, ReplayStore
from application.chat.presentation.handlers.dialog_media import SystemDialogMediaHandler
from application.chat.presentation.handlers.presentation import SystemMiscUiHandler
from sdk.messages import LLMDialogMessage, PresentationMessage


def test_replay_seeds_initial_background_and_preserves_across_scene_and_narr_rows(
    tmp_path: Path, monkeypatch
) -> None:
    history_path = tmp_path / "chat" / "active.json"
    history_path.parent.mkdir()
    history_path.write_text("[]", encoding="utf-8")

    bg_config = SimpleNamespace(sprites=[{"path": "./data/backgrounds/Hall/evening.png"}])
    config = SimpleNamespace(
        config=SimpleNamespace(system_config=SimpleNamespace(voice_language="en")),
        get_gpt_sovits_config=lambda: ("http://localhost:9880", "", "gpt-sovits"),
        merged_tts_factory_kwargs=lambda provider, kwargs: kwargs,
        get_character_by_name=lambda _name: None,
        get_background_by_name=lambda name: bg_config if name == "Hall" else None,
    )
    source = [
        {"id": "history-0", "role": "user", "text": "You: Walk in"},
        {"id": "history-1", "role": "system", "text": "场景: Hall"},
        {"id": "history-2", "role": "system", "text": "NARR: Footsteps echo.", "dialogId": "d" * 64},
        {"id": "history-3", "role": "assistant", "text": "Mio: Welcome!", "dialogId": "e" * 64},
    ]
    snapshot = {"status": "idle", "conversationTree": {"activeBranchId": "main", "branches": []}}
    state = SimpleNamespace(
        chat_session={"sessionId": "session", "historyPath": str(history_path), "backgroundName": "Hall"},
        project_root_dir=str(tmp_path),
        config_manager=config,
        chat_stream=SimpleNamespace(get_snapshot=lambda _sid: snapshot, send_command=Mock(return_value=True)),
    )
    monkeypatch.setattr("application.chat.history.replay.resolve_history_path_for_project", lambda _st, raw: Path(raw))
    monkeypatch.setattr("application.chat.composition._chat_history", lambda _st: list(source))

    ReplayStore(history_path).write(
        "e" * 64,
        "frame.json",
        {
            "backgroundPath": "",
            "bgmPath": "",
            "cgPath": "",
            "ambientEffects": [],
            "sprites": [{"characterName": "Mio", "url": "/api/media?path=mio.png", "slot": 0}],
            "message": {"character_name": "Mio", "speech": "Welcome!"},
        },
    )

    service = ChatReplayService(state)
    monkeypatch.setattr(service, "_prefetch", lambda _plan: None)
    prepared = service.prepare()
    service.start(
        prepared["id"],
        {
            "startKey": prepared["entries"][0]["key"],
            "endKey": prepared["entries"][-1]["key"],
            "generate": False,
        },
    )
    selected = service.plans[prepared["id"]]["selected"]

    expected_bg = "/api/media?path=./data/backgrounds/Hall/evening.png"
    assert [entry["frame"]["backgroundPath"] for entry in selected] == [expected_bg, expected_bg, expected_bg]
    assert selected[2]["frame"]["sprites"][0]["characterName"] == "Mio"


def test_dialog_and_misc_presentation_handlers_propagate_dialog_id(monkeypatch) -> None:
    emitted: list[tuple[tuple, dict]] = []
    updated_dialogs: list[tuple[tuple, dict]] = []

    monkeypatch.setattr(
        "application.chat.presentation.handlers.dialog_media._cc",
        lambda: SimpleNamespace(convert=lambda text: text),
    )
    monkeypatch.setattr(
        "application.chat.presentation.handlers.dialog_media.emit_presentation_message",
        lambda *args, **kwargs: emitted.append((args, kwargs)),
    )

    dialog_handler = SystemDialogMediaHandler()
    dialog_id = "f" * 64
    dialog_handler.handle(
        LLMDialogMessage(
            character_name="NARR",
            speech="A quiet breeze passes.",
            dialog_id=dialog_id,
        )
    )
    assert len(emitted) == 1
    assert emitted[0][1]["dialog_id"] == dialog_id

    fake_ui = SimpleNamespace(
        hide_busy_bar=lambda: None,
        update_dialog=lambda *args, **kwargs: updated_dialogs.append((args, kwargs)),
        resolve_effect=lambda **_kwargs: None,
    )
    done = threading.Event()
    done.set()
    monkeypatch.setattr("application.chat.presentation.handlers.presentation._ui", lambda: fake_ui)
    monkeypatch.setattr(
        "application.chat.presentation.handlers.presentation._play",
        lambda: SimpleNamespace(task_done_requested=done),
    )

    misc_handler = SystemMiscUiHandler()
    misc_handler.handle(
        PresentationMessage(
            audio_path="",
            character_name="NARR",
            speech="A quiet breeze passes.",
            is_system_message=True,
            dialog_id=dialog_id,
        )
    )
    assert len(updated_dialogs) == 1
    assert updated_dialogs[0][1]["dialog_id"] == dialog_id


def test_replay_respects_explicit_empty_background_clear_after_scene(tmp_path: Path, monkeypatch) -> None:
    history_path = tmp_path / "chat" / "active.json"
    history_path.parent.mkdir()
    history_path.write_text("[]", encoding="utf-8")

    bg_config = SimpleNamespace(sprites=[{"path": "./data/backgrounds/Hall/evening.png"}])
    config = SimpleNamespace(
        config=SimpleNamespace(system_config=SimpleNamespace(voice_language="en")),
        get_gpt_sovits_config=lambda: ("http://localhost:9880", "", "gpt-sovits"),
        merged_tts_factory_kwargs=lambda provider, kwargs: kwargs,
        get_character_by_name=lambda _name: None,
        get_background_by_name=lambda name: bg_config if name == "Hall" else None,
    )
    d1, d2, d3 = "1" * 64, "2" * 64, "3" * 64
    source = [
        {"id": "history-0", "role": "assistant", "text": "Mio: Still in hall.", "dialogId": d1},
        {"id": "history-1", "role": "assistant", "text": "Mio: Now transparent.", "dialogId": d2},
        {"id": "history-2", "role": "user", "text": "You: Follow-up"},
        {"id": "history-3", "role": "assistant", "text": "Mio: Still transparent.", "dialogId": d3},
    ]
    snapshot = {"status": "idle", "conversationTree": {"activeBranchId": "main", "branches": []}}
    state = SimpleNamespace(
        chat_session={"sessionId": "session", "historyPath": str(history_path), "backgroundName": "Hall"},
        project_root_dir=str(tmp_path),
        config_manager=config,
        chat_stream=SimpleNamespace(get_snapshot=lambda _sid: snapshot, send_command=Mock(return_value=True)),
    )
    monkeypatch.setattr("application.chat.history.replay.resolve_history_path_for_project", lambda _st, raw: Path(raw))
    monkeypatch.setattr("application.chat.composition._chat_history", lambda _st: list(source))

    store = ReplayStore(history_path)
    recorder = ReplayRecorder(store)
    # Turn 1: recorder never observed background.change -> seeded Hall background remains active.
    recorder.observe({"type": "dialog.end", "fullHtml": f"<p data-dialog-id='{d1}'>1</p>"})
    # Turn 2: explicit scene clear via background.change(url="") clears background and suppresses old Hall fallback.
    recorder.observe({"type": "background.change", "url": ""})
    recorder.observe({"type": "dialog.end", "fullHtml": f"<p data-dialog-id='{d2}'>2</p>"})
    # Turn 3 (no background.change since clear): remains cleared.
    recorder.observe({"type": "dialog.end", "fullHtml": f"<p data-dialog-id='{d3}'>3</p>"})

    service = ChatReplayService(state)
    monkeypatch.setattr(service, "_prefetch", lambda _plan: None)
    prepared = service.prepare()
    service.start(
        prepared["id"],
        {
            "startKey": prepared["entries"][0]["key"],
            "endKey": prepared["entries"][-1]["key"],
            "generate": False,
        },
    )
    selected = service.plans[prepared["id"]]["selected"]
    assert selected[0]["frame"]["backgroundPath"] == "/api/media?path=./data/backgrounds/Hall/evening.png"
    assert selected[1]["frame"]["backgroundPath"] == ""
    assert selected[2]["frame"]["backgroundPath"] == ""
    assert selected[3]["frame"]["backgroundPath"] == ""
