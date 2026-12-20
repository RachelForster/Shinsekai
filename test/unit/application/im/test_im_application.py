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
