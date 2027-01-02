"""End-to-end contract tests for Novel Theater `outputFormat` propagation."""

from __future__ import annotations

from pathlib import Path
from queue import Queue
from types import SimpleNamespace

import pytest

from ai.llm.template_generator import TemplateGenerator
from application.chat.conversation_library import _id, _record, remember_conversation
from application.novel_theater import (
    import_novel_document,
    materialize_novel_session_binding,
    prepare_novel_launch,
    save_novel_casting,
)
from application.novel_theater.bootstrap import attach_novel_theater_if_bound
from application.session_behavior import SessionBehaviorCapability
from config.config_manager import ConfigManager
from config.models import ApiConfig, AppConfig, Character, SystemConfig
from core.chat_history.sqlite_session_store import close_all_session_stores
from core.messaging.chat_turn_service import ChatTurnService
from frontend_bridge_core.routes.novel_routes import _prepare_launch_payload
from frontend_bridge_core.routes.router import ApiRequest


def _make_state(tmp_path: Path) -> SimpleNamespace:
    cfg = object.__new__(ConfigManager)
    lin_char = Character(
        name="Lin",
        color="#ffffff",
        sprite_prefix="lin",
        character_brief="Traveler",
        character_setting="Secret Local Lore",
        personality="Calm",
        speaking_style="Direct",
        relationship="",
        sprites=[{"path": "lin.png"}],
    )
    cfg._config = AppConfig(
        characters=[lin_char],
        background_list=[],
        api_config=ApiConfig(),
        system_config=SystemConfig(ui_language="en"),
    )
    cfg._characters_revision = ""
    cfg._API_CONFIG_PATH = Path("nonexistent-test-api.yaml")
    cfg.get_character_by_name = lambda name: lin_char if name == "Lin" else None
    cfg.get_llm_api_config = lambda: ("Mock", "mock-model", "", "key")
    cfg.merged_llm_factory_kwargs = lambda _p, base: base
    tpl_dir = tmp_path / "templates"
    tpl_dir.mkdir(parents=True, exist_ok=True)
    hist_dir = tmp_path / "chat_history"
    hist_dir.mkdir(parents=True, exist_ok=True)
    return SimpleNamespace(
        project_root_dir=str(tmp_path),
        template_dir_path=str(tpl_dir),
        history_dir=str(hist_dir),
        config_manager=cfg,
        template_generator=TemplateGenerator(),
        chat_session={},
    )


def _import_sample(state: SimpleNamespace, tmp_path: Path) -> str:
    novel_path = tmp_path / "harbor.txt"
    novel_path.write_text(
        "Chapter 1 Dawn\n\nLin stood on the pier watching the fog lift.\n",
        encoding="utf-8",
    )
    detail = import_novel_document(state, novel_path, title="Harbor")
    return detail["manifest"]["docId"]


@pytest.mark.parametrize(
    ("output_format", "expected_marker", "forbidden_marker"),
    [
        ("xml_v1", "<say", '"dialog": ['),
        ("renpy_v1", 'narr "', '"dialog": ['),
    ],
)
def test_prepare_launch_payload_preserves_output_format_for_bound_and_pure_modes(
    tmp_path: Path,
    monkeypatch,
    output_format: str,
    expected_marker: str,
    forbidden_marker: str,
) -> None:
    state = _make_state(tmp_path)
    monkeypatch.setattr("ai.llm.template_generator.config_manager", state.config_manager)
    doc_id = _import_sample(state, tmp_path)

    pure_res = _prepare_launch_payload(
        ApiRequest(
            state=state,
            method="POST",
            path="/api/novel/launch-payload",
            query={},
            params={},
            body={"docId": doc_id, "casting": [], "outputFormat": output_format},
        )
    )
    assert pure_res.data["payload"]["outputFormat"] == output_format
    assert expected_marker in pure_res.data["payload"]["system"]
    assert forbidden_marker not in pure_res.data["payload"]["system"]

    bound_res = _prepare_launch_payload(
        ApiRequest(
            state=state,
            method="POST",
            path="/api/novel/launch-payload",
            query={},
            params={},
            body={
                "docId": doc_id,
                "casting": [{"sourceName": "Lin", "aliases": [], "targetCharacter": "Lin"}],
                "outputFormat": output_format,
            },
        )
    )
    assert bound_res.data["payload"]["outputFormat"] == output_format
    assert expected_marker in bound_res.data["payload"]["system"]
    assert forbidden_marker not in bound_res.data["payload"]["system"]


def test_bootstrap_rebuild_and_save_casting_preserve_novel_output_format(
    tmp_path: Path, monkeypatch
) -> None:
    state = _make_state(tmp_path)
    monkeypatch.setattr("ai.llm.template_generator.config_manager", state.config_manager)
    doc_id = _import_sample(state, tmp_path)

    payload = prepare_novel_launch(
        state,
        {
            "docId": doc_id,
            "casting": [{"sourceName": "Lin", "aliases": [], "targetCharacter": "Lin"}],
            "outputFormat": "xml_v1",
        },
    )
    assert payload["outputFormat"] == "xml_v1"
    history_path = Path(payload["historyPath"])
    materialize_novel_session_binding(state, payload, history_path)
    conv_id = remember_conversation(state, history_path, payload) or _id(history_path)

    try:
        # 1. save_novel_casting preserves existing_launch["outputFormat"] == "xml_v1"
        save_novel_casting(
            state,
            conv_id,
            [{"sourceName": "Miss Lin", "aliases": [], "targetCharacter": "Lin"}],
            name_mode="story",
        )
        updated_record = _record(state, conv_id)
        assert updated_record["launch"]["outputFormat"] == "xml_v1"
        assert "<say" in updated_record["launch"]["system"]
        assert '"dialog": [' not in updated_record["launch"]["system"]

        # 2. bootstrap._rebuild_system_prompt propagates output_format_id="xml_v1"
        llm_manager = SimpleNamespace(
            output_format="xml_v1",
            hook_dispatcher=None,
            generation_config={},
            get_messages=lambda: [{"role": "system", "content": "init"}],
            _history=SimpleNamespace(
                messages=[{"role": "system", "content": "init"}],
                _seq_by_msg_id={},
                compact_manager=None,
            ),
            set_speaker_media_policy=lambda *_args: None,
        )
        capability = SessionBehaviorCapability(
            emit_event=lambda _ev: None,
            branch_id_provider=lambda: "main",
        )
        context = SimpleNamespace(
            args=SimpleNamespace(
                history=history_path.as_posix(),
                media_selection_mode="indexed",
                output_format="xml_v1",
                background="",
            ),
            config=state.config_manager,
            startup=SimpleNamespace(llm_manager=llm_manager),
            runtime=SimpleNamespace(
                dialog_queue=Queue(),
                presentation_queue=Queue(),
                ui_worker=SimpleNamespace(set_on_playback_idle=lambda _cb: None),
                opencc=None,
            ),
            transport=None,
            ui_updates=None,
            chat_turn_service=ChatTurnService(),
            app_runtime=None,
        )
        assert attach_novel_theater_if_bound(capability, context) is True
        rebuilt = capability.behavior._rebuild_system_prompt(
            [{"sourceName": "Lin", "aliases": [], "targetCharacter": "Lin"}],
            ["Lin"],
            "story",
        )
        assert "<say" in rebuilt
        assert '"dialog": [' not in rebuilt
    finally:
        close_all_session_stores()
