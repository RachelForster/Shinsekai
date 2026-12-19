from __future__ import annotations

import importlib
import io
from pathlib import Path
from types import SimpleNamespace
import wave

import pytest

from application.im import (
    clear_im_messages,
    create_im_thread,
    get_im_thread,
    list_im_threads,
    mark_im_voice_read,
    record_im_call,
    reroll_im_message,
    resolve_im_voice_file,
    send_im_message,
    trigger_im_proactive,
    update_im_thread,
    warmup_im_voice,
)
from application.runtime.stores import build_app_stores
from sdk.adapters.usage import current_usage_feature

im_manage_module = importlib.import_module("application.im.manage_threads")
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


def test_thread_switching_automatically_switches_template_context_and_memory(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    state, stores = _make_state(tmp_path)
    try:
        mem_calls: list[bool] = []
        monkeypatch.setattr(
            im_memory_module,
            "is_shared_memory_available",
            lambda **kw: (mem_calls.append(bool(kw.get("start_loading"))) or (True, "ready")),
        )
        monkeypatch.setattr(im_manage_module, "is_tts_configured", lambda _st: (False, ""))

        res_a = create_im_thread(
            state,
            {
                "title": "和七海聊天",
                "characters": ["七海", "自设"],
                "templateId": "campus.txt",
                "voiceFrequency": "rare",
            },
        )
        res_b = create_im_thread(
            state,
            {
                "title": "夜行小队",
                "chatType": "group",
                "characters": ["七海", "澪"],
                "templateId": "cyber.txt",
                "topic": "今晚的暗号",
            },
        )
        tid_a = res_a["thread"]["id"]
        tid_b = res_b["thread"]["id"]
        assert res_a["thread"]["characters"] == ["七海"]  # player filtered out
        assert len(list_im_threads(state)["threads"]) == 2

        loaded_a = get_im_thread(state, tid_a)
        assert loaded_a["context"]["templateId"] == "campus.txt"
        assert loaded_a["context"]["templateScenario"] == "午休的天台"
        assert loaded_a["context"]["sharedMemoryAvailable"] is True
        assert loaded_a["thread"]["memoryEnabled"] is True
        assert True in mem_calls

        mem_calls.clear()
        updated_off = update_im_thread(state, tid_a, {"memoryEnabled": False})
        assert updated_off["thread"]["memoryEnabled"] is False
        assert updated_off["context"]["sharedMemoryAvailable"] is False
        assert updated_off["context"]["sharedMemoryStatus"] == "disabled"
        assert mem_calls == []
        update_im_thread(state, tid_a, {"memoryEnabled": True})

        loaded_b = get_im_thread(state, tid_b)
        assert loaded_b["context"]["templateId"] == "cyber.txt"
        assert loaded_b["context"]["templateScenario"] == "赛博夜店"
        assert loaded_b["thread"]["chatType"] == "group"

        updated_a = update_im_thread(state, tid_a, {"templateId": "cyber.txt", "voiceFrequency": "frequent"})
        assert updated_a["context"]["templateId"] == "cyber.txt"
        assert updated_a["thread"]["voiceFrequency"] == "frequent"
    finally:
        stores.close()


def test_send_reroll_proactive_voice_synthesis_and_shared_memory(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    state, stores = _make_state(tmp_path)
    try:
        im_extract_module = importlib.import_module("application.im.history.extract_im_memories")
        state.config_manager.config.api_config = SimpleNamespace(
            memory_auto_enabled=True,
            memory_extract_interval_turns=1,
            memory_recent_buffer_messages=16,
        )
        recalled_inputs: list[tuple[tuple[str, ...], str]] = []
        remembered_writes: list[dict] = []

        monkeypatch.setattr(im_memory_module, "is_shared_memory_available", lambda **_kw: (True, "ready"))
        monkeypatch.setattr(im_extract_module, "is_shared_memory_available", lambda **_kw: (True, "ready"))
        monkeypatch.setattr(
            "ai.memory.operations.memory_recall_turn",
            lambda turn_input, **_kw: (
                recalled_inputs.append((turn_input.active_character_names, turn_input.memory_mode))
                or {"ok": True, "rendered": "[Shinsekai:memory]\n- 喜欢草莓蛋糕", "recalled_ids": ["mem-1"]}
            ),
        )
        monkeypatch.setattr(
            "ai.memory.operations.memory_remember",
            lambda content, char, **kw: remembered_writes.append({"content": content, "char": char, **kw}) or {"ok": True},
        )
        monkeypatch.setattr(
            im_send_module,
            "schedule_im_memory_extraction",
            lambda *args, **kw: im_extract_module.schedule_im_memory_extraction(*args, **{**kw, "sync": True}),
        )

        # Silent TTS synthesis succeeds for voice bubble & degrades cleanly when missing
        tts_calls: list[str] = []
        monkeypatch.setattr(
            im_voice_module,
            "synthesize_gateway_tts",
            lambda **kw: (
                tts_calls.append(str(kw.get("text") or ""))
                or SimpleNamespace(
                    audio_bytes=_make_wav_bytes(0.8),
                    extension=".wav",
                    duration_seconds=2.2,
                    provider="mock-tts",
                )
            ),
        )

        llm_calls: list[list[dict[str, str]]] = []
        responses = iter(
            [
                SimpleNamespace(
                    content='<say from="七海" voice="true">下课去买草莓蛋糕吧！<tr>放課後イチゴケーキ買いに行こう！</tr></say>'
                ),
                SimpleNamespace(content='<say from="七海">还是喝奶茶好了</say>'),
                SimpleNamespace(
                    content='<say from="七海">突然想听你声音</say><call from="七海" mode="voice" reason="想聊天" />'
                ),
            ]
        )

        def _fake_llm(*, messages, **_kw):
            if current_usage_feature() == "memory":
                return SimpleNamespace(
                    content='{"memories": [{"character_name": "七海", "kind": "promise", "gist": "放学一起吃草莓蛋糕", "detail": "和七海约好放学后一起去买草莓蛋糕。", "topics": ["甜点"], "entities": ["七海"], "importance": 0.8}]}'
                )
            llm_calls.append(messages)
            return next(responses)

        monkeypatch.setattr(im_send_module, "complete_gateway_llm", _fake_llm)

        created = create_im_thread(
            state,
            {"characters": ["七海"], "templateId": "campus.txt", "voiceFrequency": "occasional"},
        )
        tid = created["thread"]["id"]

        sent = send_im_message(state, tid, {"text": "放学一起吃甜点吗？"})
        assert sent["userMessage"]["role"] == "user"
        assert sent["userMessage"]["detailType"] == "private"
        assert sent["userMessage"]["message"] == [{"type": "text", "data": {"text": "放学一起吃甜点吗？"}}]
        assert sent["userMessage"]["altMessage"] == "放学一起吃甜点吗？"
        assert tts_calls == ["放課後イチゴケーキ買いに行こう！"]
        ai_voice_seg = sent["appendedMessages"][0]["message"][0]
        assert ai_voice_seg["type"] == "voice"
        assert ai_voice_seg["data"]["duration_ms"] == 2200
        assert ai_voice_seg["data"]["text"] == "下课去买草莓蛋糕吧！"
        assert ai_voice_seg["data"]["translate"] == "放課後イチゴケーキ買いに行こう！"
        assert sent["appendedMessages"][0]["altMessage"] == "下课去买草莓蛋糕吧！"
        voice_id = ai_voice_seg["data"]["file_id"]
        assert resolve_im_voice_file(state, tid, voice_id).is_file()
        assert sent["recalledMemoryCount"] == 1
        assert recalled_inputs[0] == (("七海",), "shared")
        assert "[Shinsekai:memory]" in llm_calls[0][0]["content"]
        assert "午休的天台" in llm_calls[0][0]["content"]
        assert remembered_writes
        assert remembered_writes[0]["kind"] == "promise"
        assert remembered_writes[0]["gist_text"] == "放学一起吃草莓蛋糕"
        assert remembered_writes[0]["memory_mode"] == "shared"
        assert "instant_message" in remembered_writes[0]["topic_tags"]
        assert stores.im_threads.get_thread(tid).last_memory_extracted_seq > 0

        marked = mark_im_voice_read(state, tid, sent["appendedMessages"][0]["id"])
        assert marked["message"]["message"][0]["data"]["read"] is True

        rerolled = reroll_im_message(state, tid)
        assert rerolled["appendedMessages"][0]["altMessage"] == "还是喝奶茶好了"
        assert rerolled["appendedMessages"][0]["message"] == [
            {"type": "text", "data": {"text": "还是喝奶茶好了"}}
        ]

        proactive = trigger_im_proactive(state, tid, {"idleMinutes": 5})
        assert proactive["incomingCall"]["mode"] == "voice"
        assert proactive["incomingCall"]["caller"] == "七海"

        call_rec = record_im_call(state, tid, {"mode": "voice", "outcome": "ended", "durationSec": 42, "caller": "七海"})
        assert call_rec["message"]["message"] == [
            {
                "type": "shinsekai.call_record",
                "data": {"mode": "voice", "outcome": "ended", "duration_sec": 42, "caller": "七海"},
            }
        ]
        assert call_rec["message"]["altMessage"] == "[Shinsekai:call|voice|ended|42|七海]"

        cleared = clear_im_messages(state, tid)
        assert cleared["messages"] == []
    finally:
        stores.close()


def test_warmup_and_tts_failure_degrade_silently_without_blocking(tmp_path: Path) -> None:
    state, stores = _make_state(tmp_path)
    try:
        warmup = warmup_im_voice(state, background=False)
        assert warmup == {"configured": False, "provider": "", "started": False}

        voice, warning = im_voice_module.synthesize_im_voice(
            state,
            thread_id="im_1234",
            character_name="七海",
            text="测试语音",
        )
        assert voice is None
        assert warning == "ai_gateway.tts_not_configured"
    finally:
        stores.close()



def test_im_config_and_patch_validation(tmp_path: Path) -> None:
    from application.im.config import apply_im_thread_patch, get_im_store
    from sdk.exception import AppError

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
    from application.im import delete_im_thread
    from sdk.exception import AppError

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
    from sdk.exception import AppError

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
            import time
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
