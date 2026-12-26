from __future__ import annotations

import importlib
from pathlib import Path
from types import SimpleNamespace

import pytest

from application.im import create_im_thread, get_im_thread, send_im_message
from application.im.protocol.xml_protocol import parse_im_llm_reply_result
from application.runtime.stores import build_app_stores

im_extract_module = importlib.import_module("application.im.history.extract_im_memories")
im_memory_module = importlib.import_module("application.im.history.memory_bridge")
im_send_module = importlib.import_module("application.im.send_im_message")


def _make_stage_state(tmp_path: Path):
    stores = build_app_stores(tmp_path, bind_globals=False)
    nanami = SimpleNamespace(
        id="c1",
        name="七海",
        setting="温柔学姐",
        avatar_type="static",
        sprites=[
            SimpleNamespace(path="sprites/n_normal.png"),
            SimpleNamespace(path="sprites/n_smile.png"),
            SimpleNamespace(path="sprites/n_shy.png"),
        ],
        emotion_tags="1:normal, 2:smile, 3:shy",
    )
    bg = SimpleNamespace(
        name="教室",
        sprites=[
            SimpleNamespace(path="bg/day.png"),
            SimpleNamespace(path="bg/sunset.png"),
        ],
        bg_tags="1:day, 2:sunset",
    )
    effect = SimpleNamespace(
        name="演出包",
        audio_tags="鼓掌",
        audio_list=["sfx/clap.wav"],
        image_tags="闪光",
        image_list=["fx/flash.png"],
        image_audio_list=[""],
        ambient_tags="落樱",
        ambient_list=["amb/sakura.webm"],
        ambient_audio_list=["amb/wind.ogg"],
        ambient_layers=["front"],
    )
    cfg = SimpleNamespace(
        system_config=SimpleNamespace(ui_language="zh_CN", voice_language="zh"),
        api_config=SimpleNamespace(memory_extract_interval_turns=10),
        characters=[SimpleNamespace(id="__self__", name="自设", is_player=True), nanami],
        background_list=[bg],
        effect_list=[effect],
    )
    cfg_mgr = SimpleNamespace(
        config=cfg,
        get_character_by_name=lambda n: next((c for c in cfg.characters if c.name == n), None),
        list_effects=lambda: tuple(cfg.effect_list),
        get_llm_api_config=lambda: ("OpenAI", "gpt-4o", "https://example.com/v1", "sk-test"),
        get_gpt_sovits_config=lambda: ("", "", "none"),
    )
    state = SimpleNamespace(
        project_root_dir=str(tmp_path),
        template_dir_path=str(tmp_path / "templates"),
        stores=stores,
        config_manager=cfg_mgr,
        template_generator=None,
    )
    return state, stores


def test_xml_protocol_stage_directives_opt_in() -> None:
    raw = (
        '<scene sprite="2" transition="fade" />'
        '<say from="七海" sprite="2" motion="nod" effect="鼓掌">嗨！</say>'
        '<leave from="七海" />'
    )
    plain = parse_im_llm_reply_result(raw, allowed_speakers=["七海"], allow_stage_directives=False)
    assert plain.items[0].sprite == ""
    assert plain.items[0].motion == ""
    assert plain.items[0].scene_sprite == ""
    assert plain.items[0].leave_speakers == ()

    directed = parse_im_llm_reply_result(raw, allowed_speakers=["七海"], allow_stage_directives=True)
    assert len(directed.items) == 1
    item = directed.items[0]
    assert item.text == "嗨！"
    assert item.sprite == "2"
    assert item.motion == "nod"
    assert item.effect == "鼓掌"
    assert item.scene_sprite == "2"
    assert item.scene_transition == "fade"
    assert item.leave_speakers == ("七海",)


def test_video_call_injects_stage_catalog_and_resolves_stage_action(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    state, stores = _make_stage_state(tmp_path)
    try:
        monkeypatch.setattr(im_memory_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))
        monkeypatch.setattr(im_extract_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))
        seen_prompts: list[list[dict]] = []

        def _fake_llm(*, messages, **_kw):
            seen_prompts.append(messages)
            return SimpleNamespace(
                content=(
                    '<scene sprite="2" transition="fade" />'
                    '<say from="七海" sprite="2" motion="nod" effect="鼓掌">晚霞真好看！</say>'
                    '<say from="七海" effect="ambient:落樱">你看外面</say>'
                )
            )

        monkeypatch.setattr(im_send_module, "complete_gateway_llm", _fake_llm)

        created = create_im_thread(state, {"title": "七海", "characters": ["七海"], "voiceFrequency": "off"})
        tid = created["thread"]["id"]
        detail = get_im_thread(state, tid)
        assert detail["context"]["defaultBackgroundPath"] == "bg/day.png"

        res = send_im_message(state, tid, {"text": "看看窗外", "callMode": "video", "caller": "七海"})
        system_prompt = seen_prompts[-1][0]["content"]
        assert "1:normal" in system_prompt
        assert "2:sunset" in system_prompt
        assert "落樱" in system_prompt

        first = res["appendedMessages"][0]
        assert first["altMessage"] == "晚霞真好看！"
        stage_seg = next(seg for seg in first["message"] if seg["type"] == "shinsekai.stage_action")
        assert stage_seg["data"]["speaker"] == "七海"
        assert stage_seg["data"]["sprite_index"] == 1
        assert stage_seg["data"]["motion"] == "nod"
        assert stage_seg["data"]["background_path"] == "bg/sunset.png"
        assert stage_seg["data"]["background_transition"] == "fade"
        assert stage_seg["data"]["effect"]["mode"] == "once"
        assert stage_seg["data"]["effect"]["audio_url"] == "sfx/clap.wav"

        second = res["appendedMessages"][1]
        amb_seg = next(seg for seg in second["message"] if seg["type"] == "shinsekai.stage_action")
        assert amb_seg["data"]["effect"]["mode"] == "ambient"
        assert amb_seg["data"]["effect"]["ambient_url"] == "amb/sakura.webm"
        assert amb_seg["data"]["effect"]["ambient_layer"] == "front"
    finally:
        stores.close()
