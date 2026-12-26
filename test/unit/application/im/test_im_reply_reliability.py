from __future__ import annotations

import importlib
import json
from pathlib import Path
from types import SimpleNamespace
from typing import Literal, Union

import pytest

from application.im import create_im_thread, reroll_im_message, send_im_message, trigger_im_proactive
from application.im.history.context import build_im_llm_messages, parse_im_llm_reply
from application.im.history.extract_im_memories import extract_im_memories_before_compact
from application.im.protocol.sync_types import _annotation_to_ts, _strip_none_union, sync_im_types
from application.im.protocol.wire_models import ImMessageDto, ImThreadSummaryDto, timestamp_to_ms
from application.im.protocol.xml_protocol import parse_im_llm_reply_result
from application.runtime.state import BridgeState
from application.runtime.stores import build_app_stores
from core.storage.stores import ImMessage, ImThread
from sdk.adapters.usage import current_usage_feature
from sdk.exception import AppError
from sdk.hooks import BeforeCompactContext

im_memory_module = importlib.import_module("application.im.history.memory_bridge")
im_send_module = importlib.import_module("application.im.send_im_message")
im_extract_module = importlib.import_module("application.im.history.extract_im_memories")


def _make_state(tmp_path: Path):
    stores = build_app_stores(tmp_path, bind_globals=False)
    template_dir = tmp_path / "data" / "character_templates"
    template_dir.mkdir(parents=True, exist_ok=True)
    (template_dir / "daily.txt").write_text("日常聊天\n[SYSTEM]\n自然聊天。", encoding="utf-8")

    chars = [
        SimpleNamespace(id="c1", name="冲田总悟", setting="真选组一番队队长"),
        SimpleNamespace(id="c2", name="神乐", setting="夜兔少女"),
        SimpleNamespace(id="__self__", name="安杏栗子", setting=""),
    ]
    cfg = SimpleNamespace(
        system_config=SimpleNamespace(ui_language="zh_CN", voice_language="ja"),
        api_config=SimpleNamespace(
            memory_auto_enabled=False,
            memory_extract_interval_turns=2,
            memory_recent_buffer_messages=10,
        ),
        characters=chars,
    )
    cfg_mgr = SimpleNamespace(
        config=cfg,
        get_character_by_name=lambda name: next((c for c in chars if c.name == name), None),
        get_llm_api_config=lambda: ("Deepseek", "deepseek-flash", "https://api.deepseek.com/v1", "sk-test"),
        get_gpt_sovits_config=lambda: ("", "", "none"),
    )
    state = BridgeState(
        background_manager=None,
        character_manager=None,
        config_manager=cfg_mgr,
        template_generator=None,
        stores=stores,
        template_dir_path=str(template_dir),
        project_root_dir=str(tmp_path),
    )
    return state, stores


def test_build_im_llm_messages_groups_consecutive_turns_and_formats_xml_assistant(tmp_path: Path) -> None:
    state, stores = _make_state(tmp_path)
    try:
        thread = ImThread(
            id="im_group_seq",
            title="真选组小群",
            chat_type="group",
            characters=["冲田总悟", "神乐"],
            player_character="安杏栗子",
            template_id="daily.txt",
        )
        history = [
            ImMessage(id="m1", thread_id=thread.id, seq=1, role="user", speaker="安杏栗子", content="你好"),
            ImMessage(
                id="m2",
                thread_id=thread.id,
                seq=2,
                role="assistant",
                speaker="冲田总悟",
                segments=[
                    {"type": "mention", "data": {"user_id": "神乐"}},
                    {"type": "text", "data": {"text": " 醋昆布还在吗？"}},
                ],
                content="@神乐 醋昆布还在吗？",
            ),
            ImMessage(
                id="m3",
                thread_id=thread.id,
                seq=3,
                role="assistant",
                speaker="冲田总悟",
                segments=[
                    {
                        "type": "voice",
                        "data": {
                            "file_id": "imv_1",
                            "text": "我刚睡醒，脑子还没转起来。",
                            "translate": "今起きたばかりで頭が回らないんだ。",
                            "read": False,
                        },
                    }
                ],
                content="我刚睡醒，脑子还没转起来。",
                message_type="voice",
                voice_id="imv_1",
            ),
            ImMessage(id="m4", thread_id=thread.id, seq=4, role="user", speaker="安杏栗子", content="这个点刚睡醒？"),
            ImMessage(id="m5", thread_id=thread.id, seq=5, role="user", speaker="安杏栗子", content="？"),
        ]

        msgs, _ = build_im_llm_messages(
            state,
            thread,
            history,
            include_seq_metadata=True,
            include_ephemeral_prompt=True,
            proactive_idle_minutes=4,
        )
        assert [m["role"] for m in msgs] == ["system", "user", "assistant", "user"]
        assert "<tr>" in msgs[0]["content"] and "日语" in msgs[0]["content"]
        assert msgs[1]["content"] == "你好"
        assert msgs[1]["_turn_seq"] == 1

        assert msgs[2]["content"] == (
            '<say from="冲田总悟"><at target="神乐"/> 醋昆布还在吗？</say>\n'
            '<say from="冲田总悟" voice="true">我刚睡醒，脑子还没转起来。<tr>今起きたばかりで頭が回らないんだ。</tr></say>'
        )
        assert msgs[2]["_turn_seq"] == 3

        assert msgs[3]["content"].startswith("这个点刚睡醒？\n？")
        assert msgs[3]["_turn_seq"] == 5

        # Active call injects call_tr_rule when ui != voice language; same-lang omits <tr> rules.
        call_msgs, _ = build_im_llm_messages(
            state,
            thread,
            history,
            call_status="active",
            call_mode="voice",
            caller="冲田总悟",
        )
        assert "实时语音播报" in call_msgs[0]["content"] and "日语" in call_msgs[0]["content"]

        state.config_manager.config.system_config.voice_language = "zh"
        same_lang_msgs, _ = build_im_llm_messages(state, thread, history)
        assert "跨语种语音翻译标签" not in same_lang_msgs[0]["content"]
    finally:
        stores.close()


def test_parse_im_llm_reply_parses_natural_xml_mentions_voice_and_call() -> None:
    raw_xml = """
    <think>内部思考不应该显示出来</think>
    <scene sprite="bg_1">忽略的舞台指令</scene>
    <say from="冲田总悟">早上好，<at target="神乐"/> <mention_all/> 今天巡逻 2 &lt; 3</say>
    <say from="神乐" voice="true">别吵本大爷睡觉啦阿鲁<tr>うるさいアル、寝かせてほしいヨ</tr></say>
    <say from="冲田总悟" voice>语音气泡2<at target="安杏栗子"/><tr>ボイスだよ</tr></say>
    <call from="冲田总悟" mode="video" reason="有急事找你" />
    """
    items, invite = parse_im_llm_reply(
        raw_xml,
        allowed_speakers=["冲田总悟", "神乐"],
        allow_calls=True,
    )
    assert len(items) == 3
    assert items[0].speaker == "冲田总悟"
    assert items[0].message_type == "text"
    assert items[0].translate == ""
    assert items[0].segments == (
        {"type": "text", "data": {"text": "早上好，"}},
        {"type": "mention", "data": {"user_id": "神乐"}},
        {"type": "text", "data": {"text": " "}},
        {"type": "mention_all", "data": {}},
        {"type": "text", "data": {"text": " 今天巡逻 2 < 3"}},
    )
    assert items[0].text == "早上好，@神乐 @all 今天巡逻 2 < 3"

    assert items[1].speaker == "神乐"
    assert items[1].message_type == "voice"
    assert items[1].text == "别吵本大爷睡觉啦阿鲁"
    assert items[1].translate == "うるさいアル、寝かせてほしいヨ"

    assert items[2].speaker == "冲田总悟"
    assert items[2].message_type == "voice"
    assert items[2].text == "语音气泡2 @安杏栗子"
    assert items[2].translate == "ボイスだよ"

    # Active call message (plain <say> + <tr>) and unclosed <tr> tag + backward <voice> compat
    call_items, _ = parse_im_llm_reply(
        '<say from="冲田总悟">这就过来<tr>すぐ行くよ</tr></say><say from="冲田总悟" voice="true">稍等<tr>ちょっと待って</say><voice from="神乐">旧标签兼容</voice>',
        allowed_speakers=["冲田总悟", "神乐"],
    )
    assert [(i.message_type, i.text, i.translate) for i in call_items] == [
        ("text", "这就过来", "すぐ行くよ"),
        ("voice", "稍等", "ちょっと待って"),
        ("voice", "旧标签兼容", ""),
    ]

    assert invite is not None
    assert (invite.mode, invite.caller, invite.reason) == ("video", "冲田总悟", "有急事找你")

    # Paired <call> tag, <br/>, <reply>, and fenced XML + unclosed <say> + allow_calls=False
    items2, invite2 = parse_im_llm_reply(
        '```xml\n<im><say from="mIo"><reply id="m0"/>第一行<br/>第二行<mention>@七海</mention>\n<call from="Mio" mode="voice">想聊天</call></im>\n```',
        allowed_speakers=["七海", "Mio"],
        allow_calls=True,
    )
    assert len(items2) == 1 and items2[0].speaker == "Mio"
    assert items2[0].segments[0] == {"type": "reply", "data": {"message_id": "m0"}}
    assert "@七海" in items2[0].text
    assert invite2 is not None and (invite2.mode, invite2.caller, invite2.reason) == ("voice", "Mio", "想聊天")

    items3, invite3 = parse_im_llm_reply(
        '<say from="七海">嗯</say><call from="七海" mode="video" reason="x"/>',
        allowed_speakers=["七海"],
        allow_calls=False,
    )
    assert len(items3) == 1 and invite3 is None

    # Leaked empty / stage-only XML does not leak raw tags as bubble
    assert parse_im_llm_reply("<think>only thoughts</think>", allowed_speakers=["冲田总悟"]) == ([], None)
    assert parse_im_llm_reply("<scene>only stage</scene>", allowed_speakers=["冲田总悟"]) == ([], None)


def test_parse_im_llm_reply_retains_json_and_plain_text_fallbacks() -> None:
    items, invite = parse_im_llm_reply(
        json.dumps({"dialog": [{"name": "冲田总悟", "text": "", "speech": "找我有事？"}]}),
        allowed_speakers=["冲田总悟"],
    )
    assert invite is None
    assert len(items) == 1 and items[0].text == "找我有事？"

    items2, _ = parse_im_llm_reply(
        json.dumps({"messages": [{"speaker": "冲田总悟", "text": None, "content": "语音回你", "messageType": "voice"}]}),
        allowed_speakers=["冲田总悟"],
    )
    assert len(items2) == 1 and items2[0].text == "语音回你" and items2[0].message_type == "voice"

    assert parse_im_llm_reply('{"dialog": []}', allowed_speakers=["冲田总悟"]) == ([], None)
    assert parse_im_llm_reply("```json\n   \n```", allowed_speakers=["冲田总悟"]) == ([], None)

    plain, _ = parse_im_llm_reply("直接发过来的普通文本回复", allowed_speakers=["冲田总悟"])
    assert len(plain) == 1 and plain[0].text == "直接发过来的普通文本回复"


def test_send_im_message_uses_text_mode_retries_and_raises_502_on_empty(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    state, stores = _make_state(tmp_path)
    try:
        monkeypatch.setattr(im_memory_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))
        monkeypatch.setattr(im_extract_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))
        calls: list[dict] = []

        def _retry_succeeds(**kw):
            calls.append({"extra": kw.get("extra_params"), "feature": current_usage_feature()})
            if len(calls) == 1:
                return SimpleNamespace(content="<think>空思考</think>", reasoning="", provider="Deepseek", model="deepseek-flash")
            return SimpleNamespace(content='<say from="冲田总悟">喂，干嘛一直叫我。</say>', reasoning="", provider="Deepseek", model="deepseek-flash")

        monkeypatch.setattr(im_send_module, "complete_gateway_llm", _retry_succeeds)
        tid = create_im_thread(state, {"characters": ["冲田总悟"], "voiceFrequency": "off"})["thread"]["id"]

        res = send_im_message(state, tid, {"message": [{"type": "text", "data": {"text": "喂"}}]})
        assert [c["extra"] for c in calls] == [
            {"response_format": {"type": "text"}},
            {"response_format": {"type": "text"}},
        ]
        assert all(c["feature"] == "chat" for c in calls)
        assert res["appendedMessages"][0]["altMessage"] == "喂，干嘛一直叫我。"

        monkeypatch.setattr(
            im_send_module,
            "complete_gateway_llm",
            lambda **_kw: SimpleNamespace(content="   ", reasoning="", provider="Deepseek", model="deepseek-flash"),
        )
        with pytest.raises(AppError) as empty_err:
            send_im_message(state, tid, {"text": "还在吗"})
        assert empty_err.value.error_code == "ai_gateway.llm_empty_response"
        assert empty_err.value.http_status == 502
    finally:
        stores.close()


def test_extract_im_memories_before_compact_unpacks_xml_and_json_history(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    state, stores = _make_state(tmp_path)
    try:
        state.config_manager.config.api_config.memory_auto_enabled = True
        monkeypatch.setattr(im_extract_module, "is_shared_memory_available", lambda **_kw: (True, "ready"))
        monkeypatch.setattr("ai.memory.operations.memory_remember", lambda *_a, **_kw: {"ok": True})

        tid = create_im_thread(state, {"characters": ["冲田总悟"], "voiceFrequency": "off"})["thread"]["id"]
        captured: list[list[str]] = []

        def _capture_llm(**kw):
            captured.append([str(m.get("content") or "") for m in kw.get("messages", [])])
            return SimpleNamespace(content="[]")

        older = [
            {"role": "user", "content": "周末去哪", "_turn_seq": 1},
            {
                "role": "assistant",
                "content": '<say from="冲田总悟">去银座巡逻顺便吃甜品</say>\n<say from="冲田总悟" voice="true">记得买红豆沙<tr>あんこ買ってきてね</tr></say>',
                "_turn_seq": 2,
            },
            {
                "role": "assistant",
                "content": json.dumps(
                    {"dialog": [{"name": "神乐", "text": "醋昆布也来一箱阿鲁"}]},
                    ensure_ascii=False,
                ),
                "_turn_seq": 3,
            },
        ]
        ctx = BeforeCompactContext(
            messages=list(older),
            older_messages=older,
            recent_messages=[],
            session_id=tid,
            up_to_seq=3,
        )
        extract_im_memories_before_compact(
            state,
            store=stores.im_threads,
            thread_id=tid,
            context=ctx,
            llm_complete=_capture_llm,
        )
        joined = "\n".join(captured[0])
        assert "冲田总悟: 去银座巡逻顺便吃甜品" in joined
        assert "冲田总悟: 记得买红豆沙" in joined
        assert "あんこ買ってきてね" not in joined
        assert "神乐: 醋昆布也来一箱阿鲁" in joined
        assert "<say" not in joined and "<tr>" not in joined and '"dialog"' not in joined
    finally:
        stores.close()


def test_wire_models_and_sync_type_helpers(tmp_path: Path) -> None:
    assert timestamp_to_ms(1_700_000_000.5) == 1_700_000_000_500
    assert timestamp_to_ms(1_700_000_000_000) == 1_700_000_000_000
    assert timestamp_to_ms("2026-12-18T00:00:00Z") > 1_700_000_000_000
    assert timestamp_to_ms("bad-ts", fallback=42) == 42

    thread_dto = ImThreadSummaryDto.from_thread(
        ImThread(id="t1", title="T", characters=["A"], created_at="", updated_at=1_700_000_000.0)
    )
    assert thread_dto.createdAt == 1_700_000_000_000
    assert thread_dto.lastMessageAt == 0

    msg_dto = ImMessageDto.from_message(
        ImMessage(
            id="m1",
            thread_id="t1",
            seq=1,
            role="invalid_role",
            speaker="七海",
            content="旧文本",
            message_type="voice",
            voice_id="imv_1",
            voice_duration_ms=1500,
        ),
        detail_type="group",
    )
    wire = msg_dto.to_wire()
    assert wire["role"] == "assistant"
    assert wire["detailType"] == "group"
    assert wire["userId"] == "七海"
    assert wire["altMessage"] == "旧文本"
    assert wire["message"] == [
        {
            "type": "voice",
            "data": {"file_id": "imv_1", "duration_ms": 1500, "text": "旧文本", "read": False},
        }
    ]

    assert _strip_none_union(Union[str, None]) is str
    assert _annotation_to_ts(list[Literal["a", "b"]]) == '("a" | "b")[]'
    assert sync_im_types(check=False, types_path=tmp_path / "out.ts") is True


def test_im_silent_reply_protocol_and_end_to_end_turns(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    for raw in (
        "<silent/>",
        '<think>睡了</think>\n<silent reason="goodnight"/>',
        "<noreply/>",
        "<no_reply></no_reply>",
        "<pass/>",
        '{"silent": true}',
    ):
        parsed = parse_im_llm_reply_result(raw, allowed_speakers=["冲田总悟"])
        assert parsed.silent is True and parsed.items == () and parsed.call_invite is None

    mixed = parse_im_llm_reply_result('<say from="冲田总悟">嗯</say><silent/>', allowed_speakers=["冲田总悟"])
    assert mixed.silent is False and len(mixed.items) == 1 and mixed.items[0].text == "嗯"

    for empty_raw in ("", "<think>空思考</think>", "<scene>舞台</scene>", '{"dialog": []}'):
        assert parse_im_llm_reply_result(empty_raw, allowed_speakers=["冲田总悟"]).silent is False

    state, stores = _make_state(tmp_path)
    try:
        monkeypatch.setattr(im_memory_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))
        monkeypatch.setattr(im_extract_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))
        tid = create_im_thread(state, {"characters": ["冲田总悟"], "voiceFrequency": "off"})["thread"]["id"]
        thread = stores.im_threads.get_thread(tid)
        assert thread is not None

        normal_msgs, _ = build_im_llm_messages(state, thread, [])
        call_msgs, _ = build_im_llm_messages(state, thread, [], call_status="active", call_mode="voice", caller="冲田总悟")
        assert "<silent/>" in normal_msgs[0]["content"] and "不回复（已读沉默）" in normal_msgs[0]["content"]
        assert "不回复（已读沉默）" not in call_msgs[0]["content"]

        prompts_seen: list[list[dict]] = []
        replies_iter = iter(
            [
                "<silent/>",
                '<say from="冲田总悟">早点睡。</say>',
                "<noreply/>",
                '<say from="冲田总悟">那就睡吧。</say>',
                "<silent/>",
                "<silent/>",
                "<silent/>",
            ]
        )

        def _fake_llm(**kw):
            prompts_seen.append(kw.get("messages", []))
            return SimpleNamespace(content=next(replies_iter), reasoning="", provider="Deepseek", model="deepseek-flash")

        monkeypatch.setattr(im_send_module, "complete_gateway_llm", _fake_llm)

        silent_res = send_im_message(state, tid, {"text": "晚安"})
        assert len(prompts_seen) == 1
        assert silent_res["appendedMessages"] == [] and silent_res.get("incomingCall") is None
        assert silent_res["userMessage"]["altMessage"] == "晚安"

        followup_res = send_im_message(state, tid, {"text": "明天早起"})
        assert followup_res["appendedMessages"][0]["altMessage"] == "早点睡。"
        assert any(m.get("role") == "user" and "晚安\n明天早起" in str(m.get("content")) for m in prompts_seen[1])

        send_im_message(state, tid, {"text": "嗯嗯"})
        reroll_res = reroll_im_message(state, tid)
        assert reroll_res["appendedMessages"][0]["altMessage"] == "那就睡吧。"

        proactive_silent = trigger_im_proactive(state, tid, {"idleMinutes": 10})
        assert proactive_silent["appendedMessages"] == [] and proactive_silent.get("incomingCall") is None

        count_before_call = len(prompts_seen)
        with pytest.raises(AppError) as call_err:
            send_im_message(state, tid, {"text": "喂", "callMode": "voice"})
        assert len(prompts_seen) == count_before_call + 2
        assert call_err.value.error_code == "ai_gateway.llm_empty_response" and call_err.value.http_status == 502
    finally:
        stores.close()
