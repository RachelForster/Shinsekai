from __future__ import annotations

import importlib
import io
from pathlib import Path
import time
from types import SimpleNamespace
import wave

import pytest

from application.im import (
    clear_im_messages,
    create_im_thread,
    delete_im_thread,
    get_im_thread,
    mark_im_voice_read,
    reroll_im_message,
    resolve_im_voice_file,
    send_im_message,
    update_im_thread,
)
from application.runtime.stores import build_app_stores
from sdk.exception import AppError

im_memory_module = importlib.import_module("application.im.history.memory_bridge")
im_send_module = importlib.import_module("application.im.send_im_message")
im_voice_module = importlib.import_module("application.im.voice")


def _make_wav_bytes(duration_sec: float = 0.5) -> bytes:
    rate = 8000
    frames = int(rate * duration_sec)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(b"\x00\x00" * frames)
    return buf.getvalue()


def _make_state(tmp_path: Path):
    stores = build_app_stores(tmp_path, bind_globals=False)
    template_dir = tmp_path / "data" / "character_templates"
    template_dir.mkdir(parents=True, exist_ok=True)
    (template_dir / "campus.txt").write_text(
        "<<<EASYAI_USER_SCENARIO>>>\n午休的天台\n<<<EASYAI_SYSTEM_TEMPLATE>>>\n你是温柔学姐七海。\n",
        encoding="utf-8",
    )
    (template_dir / "cyber.txt").write_text(
        "<<<EASYAI_USER_SCENARIO>>>\n赛博夜店\n<<<EASYAI_SYSTEM_TEMPLATE>>>\n你是冷静黑客澪。\n",
        encoding="utf-8",
    )
    cfg = SimpleNamespace(
        system_config=SimpleNamespace(ui_language="zh_CN", voice_language="ja"),
        api_config=SimpleNamespace(),
        characters=[
            SimpleNamespace(id="__self__", name="自设", is_player=True),
            SimpleNamespace(id="c1", name="七海", setting="温柔学姐"),
            SimpleNamespace(id="c2", name="澪", setting="冷静黑客"),
        ],
    )
    cfg_mgr = SimpleNamespace(
        config=cfg,
        get_character_by_name=lambda n: next((c for c in cfg.characters if c.name == n), None),
        get_llm_api_config=lambda: ("OpenAI", "gpt-4o", "https://example.com/v1", "sk-test"),
        get_gpt_sovits_config=lambda: ("", "", "none"),
    )
    state = SimpleNamespace(
        project_root_dir=str(tmp_path),
        template_dir_path=str(template_dir),
        stores=stores,
        config_manager=cfg_mgr,
        template_generator=None,
    )
    return state, stores


def test_im_config_and_patch_validation(tmp_path: Path) -> None:
    from application.im.config import apply_im_thread_patch, get_im_store

    # Fallback store creation without pre-bound AppStores
    no_store_state = SimpleNamespace(project_root_dir=str(tmp_path), stores=None, config_manager=None)
    store1 = get_im_store(no_store_state)
    store2 = get_im_store(no_store_state)
    assert store1 is store2

    state, stores = _make_state(tmp_path)
    try:
        created = create_im_thread(state, {"characters": ["七海"], "title": "Init"})
        assert created["thread"]["memoryEnabled"] is True
        tid = created["thread"]["id"]
        thread_obj = stores.im_threads.get_thread(tid)
        assert thread_obj is not None

        with pytest.raises(AppError, match="character"):
            apply_im_thread_patch(thread_obj, {"characters": ["自设"]}, config_manager=state.config_manager)

        with pytest.raises(AppError, match="frequency"):
            apply_im_thread_patch(thread_obj, {"voiceFrequency": "invalid"})

        patched = apply_im_thread_patch(
            thread_obj,
            {
                "title": "New Title",
                "playerCharacter": "玩家",
                "characters": ["七海", "澪"],
                "templateId": "cyber.txt",
                "systemPrompt": "短句回复",
                "topic": "夜宵",
                "voiceFrequency": "frequent",
                "proactiveEnabled": False,
                "proactiveIntervalSec": 120,
                "proactiveAllowCalls": False,
                "memoryEnabled": False,
            },
            config_manager=state.config_manager,
        )
        assert patched.chat_type == "group"
        assert patched.proactive_interval_sec == 120
        assert patched.system_prompt == "短句回复"
        assert patched.topic == "夜宵"
        assert patched.memory_enabled is False
    finally:
        stores.close()


def test_im_context_rendering_fallbacks_and_parsing(tmp_path: Path) -> None:
    from application.im.history.context import build_im_llm_messages, parse_im_llm_reply
    from core.storage.stores.im_models import ImMessage, ImThread

    state, stores = _make_state(tmp_path)
    try:
        fake_gen = SimpleNamespace(
            generate_chat_template=lambda *_args, **_kw: ("GENERATED_GROUP_SYSTEM", None)
        )
        state.template_generator = fake_gen

        thread = ImThread(
            id="im_ctx",
            title="群聊",
            chat_type="group",
            characters=["七海", "澪"],
            template_id="../escape.txt",
            voice_frequency="occasional",
        )
        history = [
            ImMessage(
                id="m1",
                thread_id="im_ctx",
                seq=1,
                role="user",
                speaker="自设",
                content="看这张图",
                attachments=[{"kind": "image", "name": "a.png", "path": "/tmp/a.png"}],
            ),
            ImMessage(
                id="m2",
                thread_id="im_ctx",
                seq=2,
                role="assistant",
                speaker="七海",
                content="好可爱！",
            ),
            ImMessage(
                id="m3",
                thread_id="im_ctx",
                seq=3,
                role="system",
                speaker="七海",
                content="[Shinsekai:call|voice|ended|12|七海]",
                message_type="call_record",
            ),
        ]
        msgs, binding = build_im_llm_messages(
            state,
            thread,
            history,
            proactive_idle_minutes=5,
            proactive_allow_calls=False,
        )
        assert "GENERATED_GROUP_SYSTEM" in msgs[0]["content"]
        assert binding.scenario == ""
        assert any("[image: a.png]" in m["content"] for m in msgs)
        assistant_msgs = [m for m in msgs if m["role"] == "assistant"]
        assert len(assistant_msgs) == 1
        assert assistant_msgs[0]["content"] == '<say from="七海">好可爱！</say>'

        accepted_msgs, _ = build_im_llm_messages(
            state,
            thread,
            history,
            call_status="active",
            call_mode="video",
            caller="澪",
            call_accepted_mode="video",
        )
        assert len(accepted_msgs) >= 3

        fenced_items, invite = parse_im_llm_reply(
            '```json\n{"dialog": [{"name": "mIo", "text": "收到", "call_invite": "video", "call_reason": "想看你"}]}\n```',
            allowed_speakers=["七海", "Mio"],
            allow_calls=False,
        )
        assert fenced_items[0].speaker == "Mio"
        assert invite is None

        # Single dict JSON & plain array JSON fallback + blank input
        dict_items, dict_inv = parse_im_llm_reply(
            'Here is JSON:\n{"speaker": "七海", "speech": "来通话吧", "call_invite": "voice", "call_reason": "聊两句"}',
            allowed_speakers=["七海"],
            allow_calls=True,
        )
        assert dict_items[0].text == "来通话吧"
        assert dict_inv is not None and dict_inv.mode == "voice"
        list_items, _ = parse_im_llm_reply('[{"name": "七海", "text": "列表项"}]', allowed_speakers=["七海"])
        assert list_items[0].text == "列表项"
        assert parse_im_llm_reply("", allowed_speakers=["七海"]) == ([], None)

        plain_items, _ = parse_im_llm_reply("直接回复一句话", allowed_speakers=["七海"])
        assert plain_items[0].text == "直接回复一句话"
    finally:
        stores.close()


def test_im_manage_threads_edge_cases_and_delete(tmp_path: Path) -> None:
    state, stores = _make_state(tmp_path)
    try:
        with pytest.raises(AppError) as empty_exc:
            create_im_thread(state, {"characters": []})
        assert empty_exc.value.error_code == "im.characters_required"

        res = create_im_thread(state, {"characters": ["七海"]})
        tid = res["thread"]["id"]

        stores.im_threads.append_message(
            tid,
            importlib.import_module("core.storage.stores.im_models").ImMessage(
                id="m1", thread_id=tid, seq=1, role="user", speaker="自设", content="第一条"
            ),
        )
        stores.im_threads.append_message(
            tid,
            importlib.import_module("core.storage.stores.im_models").ImMessage(
                id="m2", thread_id=tid, seq=2, role="assistant", speaker="七海", content="第二条"
            ),
        )
        partial = clear_im_messages(state, tid, after_seq=1)
        assert len(partial["messages"]) == 1
        assert partial["messages"][0]["altMessage"] == "第一条"

        with pytest.raises(AppError) as missing_msg:
            mark_im_voice_read(state, tid, "no_such_msg")
        assert missing_msg.value.http_status == 404

        with pytest.raises(AppError):
            update_im_thread(state, "im_missing", {"title": "x"})

        deleted = delete_im_thread(state, tid)
        assert deleted["ok"] is True

        with pytest.raises(AppError):
            delete_im_thread(state, tid)

        # Cover unread thread read-clearing + proactive reroll error when no user message exists
        t_unread = create_im_thread(state, {"characters": ["七海"]})["thread"]["id"]
        stores.im_threads.update_thread(t_unread, lambda th: th.model_copy(update={"unread_count": 3}))
        read_res = get_im_thread(state, t_unread)
        assert read_res["thread"]["unreadCount"] == 0

        with pytest.raises(AppError) as no_user:
            reroll_im_message(state, t_unread)
        assert no_user.value.http_status == 400
    finally:
        stores.close()


def test_im_voice_memory_and_send_edge_cases(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    from application.im import warmup_im_voice

    state, stores = _make_state(tmp_path)
    try:
        assert im_voice_module.should_synthesize_im_voice(
            voice_frequency="off", requested_type="voice", text="hello"
        ) is False
        assert im_voice_module.should_synthesize_im_voice(
            voice_frequency="off", requested_type="text", call_mode="video", text="hi"
        ) is True
        assert im_voice_module.should_synthesize_im_voice(
            voice_frequency="frequent", requested_type="text", text="短句", turn_index=0
        ) is True

        monkeypatch.setattr(im_voice_module, "resolve_tts_runtime_config", lambda *_a, **_kw: ("gpt_sovits", "", {}, None, None, False))
        monkeypatch.setattr(im_voice_module, "warmup_gateway_tts", lambda **_kw: True)
        ok, prov = im_voice_module.is_tts_configured(state)
        assert (ok, prov) == (True, "gpt_sovits")
        w = warmup_im_voice(state, background=True)
        assert w["started"] is True
        for _ in range(20):
            if not im_voice_module._WARMUP_IN_PROGRESS:
                break
            time.sleep(0.01)

        with pytest.raises(AppError):
            resolve_im_voice_file(state, "bad/id", "imv_123456")
        with pytest.raises(AppError):
            resolve_im_voice_file(state, "im_1234", "imv_notfound")

        # Memory bridge error paths
        monkeypatch.setattr("importlib.util.find_spec", lambda _name: None)
        assert im_memory_module.is_shared_memory_available() == (False, "missing_dependency")
        assert im_memory_module.recall_shared_im_memory(state, characters=[], user_text="hi") == ("", [])

        monkeypatch.setattr("importlib.util.find_spec", lambda _name: object())
        monkeypatch.setattr(im_memory_module, "is_shared_memory_available", lambda **_kw: (True, "ready"))
        monkeypatch.setattr("ai.memory.operations.memory_recall_turn", lambda *_a, **_kw: (_ for _ in ()).throw(RuntimeError("boom")))
        assert im_memory_module.recall_shared_im_memory(state, characters=["七海"], user_text="hi") == ("", [])

        created = create_im_thread(state, {"characters": ["七海"], "voiceFrequency": "occasional"})
        tid = created["thread"]["id"]

        with pytest.raises(AppError) as empty_send:
            send_im_message(state, tid, {"text": "  "})
        assert empty_send.value.error_code == "im.empty_message"

        # Active video call mode attaches BOTH text and read=True voice segment
        monkeypatch.setattr(
            im_voice_module,
            "synthesize_gateway_tts",
            lambda **_kw: SimpleNamespace(
                audio_bytes=_make_wav_bytes(0.4), extension=".wav", duration_seconds=0.0, provider="mock"
            ),
        )
        monkeypatch.setattr(
            im_send_module,
            "complete_gateway_llm",
            lambda **_kw: SimpleNamespace(content='<say from="七海">正在视频呢</say>'),
        )
        call_reply = send_im_message(
            state,
            tid,
            {"text": "看看周围", "attachments": [{"kind": "image", "name": "cam.png", "path": "/tmp/c.png"}], "callMode": "video", "caller": "七海"},
        )
        msg = call_reply["appendedMessages"][0]
        assert msg["detailType"] == "private"
        assert msg["message"][0] == {"type": "text", "data": {"text": "正在视频呢"}}
        assert msg["message"][1]["type"] == "voice"
        assert msg["message"][1]["data"]["read"] is True
        assert msg["message"][1]["data"]["file_id"]
    finally:
        stores.close()
