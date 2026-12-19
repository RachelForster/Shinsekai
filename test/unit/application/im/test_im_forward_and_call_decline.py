from __future__ import annotations

import importlib
from pathlib import Path
from types import SimpleNamespace

import pytest

from application.im import (
    create_im_thread,
    forward_im_messages,
    send_im_message,
    trigger_im_proactive,
    update_im_thread,
)
from application.runtime.stores import build_app_stores
from core.storage.stores.im_forward_segments import (
    format_forward_alt,
    format_forward_for_llm,
    make_forward_segment,
)
from sdk.exception import AppError

im_extract_module = importlib.import_module("application.im.history.extract_im_memories")
im_memory_module = importlib.import_module("application.im.history.memory_bridge")
im_send_module = importlib.import_module("application.im.send_im_message")


def _make_state(tmp_path: Path):
    stores = build_app_stores(tmp_path, bind_globals=False)
    cfg = SimpleNamespace(
        system_config=SimpleNamespace(ui_language="zh_CN", voice_language="zh"),
        api_config=SimpleNamespace(memory_extract_interval_turns=10),
        characters=[
            SimpleNamespace(id="__self__", name="自设", is_player=True),
            SimpleNamespace(id="c1", name="七海", setting="温柔学姐"),
            SimpleNamespace(id="c2", name="澪", setting="毒舌后辈"),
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
        template_dir_path=str(tmp_path / "templates"),
        stores=stores,
        config_manager=cfg_mgr,
        template_generator=None,
    )
    return state, stores


def test_forward_im_messages_merged_single_and_validation(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    state, stores = _make_state(tmp_path)
    try:
        monkeypatch.setattr(im_memory_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))
        monkeypatch.setattr(im_extract_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))

        seen_prompts: list[list[dict]] = []

        def _fake_llm(*, messages, **_kw):
            seen_prompts.append(messages)
            return SimpleNamespace(content='<say from="澪">看完了，真有趣！</say>')

        monkeypatch.setattr(im_send_module, "complete_gateway_llm", _fake_llm)

        src_id = create_im_thread(state, {"title": "七海私聊", "characters": ["七海"], "voiceFrequency": "off"})["thread"]["id"]
        dst_id = create_im_thread(state, {"title": "澪私聊", "characters": ["澪"], "voiceFrequency": "off"})["thread"]["id"]

        sent = send_im_message(state, src_id, {"text": "周末去看猫展吧"})
        src_user_id = sent["userMessage"]["id"]
        src_ai_id = sent["appendedMessages"][0]["id"]

        # Merged forward + optional comment
        merged = forward_im_messages(
            state,
            dst_id,
            {
                "sourceThreadId": src_id,
                "messageIds": [src_ai_id, src_user_id],  # intentionally out of order
                "mode": "merged",
                "comment": "你怎么看？",
            },
        )
        assert len(merged["forwardedMessages"]) == 2
        fwd_seg = merged["forwardedMessages"][0]["message"][0]
        assert fwd_seg["type"] == "shinsekai.forward"
        assert fwd_seg["data"]["title"] == "七海私聊"
        assert [it["text"] for it in fwd_seg["data"]["items"]] == ["周末去看猫展吧", "看完了，真有趣！"]
        assert merged["forwardedMessages"][1]["altMessage"] == "你怎么看？"
        assert merged["appendedMessages"][0]["altMessage"] == "看完了，真有趣！"

        last_prompt = "\n".join(str(m.get("content") or "") for m in seen_prompts[-1])
        assert "[Forwarded chat: 七海私聊]" in last_prompt
        assert "周末去看猫展吧" in last_prompt
        assert "你怎么看？" in last_prompt

        # Secondary (nested) merge-forward back to src_id preserves recursive forward data
        nested = forward_im_messages(
            state,
            src_id,
            {
                "sourceThreadId": dst_id,
                "messageIds": [merged["forwardedMessages"][0]["id"], merged["appendedMessages"][0]["id"]],
                "mode": "merged",
            },
        )
        outer_seg = nested["forwardedMessages"][0]["message"][0]
        assert outer_seg["type"] == "shinsekai.forward"
        assert outer_seg["data"]["items"][0]["forward"]["title"] == "七海私聊"
        assert len(outer_seg["data"]["items"][0]["forward"]["items"]) == 2
        nested_prompt = "\n".join(str(m.get("content") or "") for m in seen_prompts[-1])
        assert "  [Forwarded chat: 七海私聊]" in nested_prompt
        assert "  自设: 周末去看猫展吧" in nested_prompt

        # Single forward
        single = forward_im_messages(
            state,
            dst_id,
            {
                "sourceThreadId": src_id,
                "messageIds": [src_user_id, src_ai_id],
                "mode": "single",
            },
        )
        assert len(single["forwardedMessages"]) == 2
        assert single["forwardedMessages"][0]["altMessage"] == "周末去看猫展吧"
        assert single["forwardedMessages"][1]["altMessage"] == "看完了，真有趣！"

        # Validation errors
        with pytest.raises(AppError) as no_src:
            forward_im_messages(state, dst_id, {"messageIds": [src_user_id]})
        assert no_src.value.error_code == "im.forward_source_required"

        with pytest.raises(AppError) as empty_ids:
            forward_im_messages(state, dst_id, {"sourceThreadId": src_id, "messageIds": ["missing"]})
        assert empty_ids.value.error_code == "im.empty_message"

        # Pure helper sanity
        seg = make_forward_segment("Demo", [{"sender": "A", "text": "Hi"}], source_thread_id=src_id)
        assert format_forward_alt(seg["data"]) == "[Forward: Demo]"
        assert "A: Hi" in format_forward_for_llm(seg["data"])
    finally:
        stores.close()


def test_declined_call_reaction_and_extended_custom_interval(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    state, stores = _make_state(tmp_path)
    try:
        monkeypatch.setattr(im_memory_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))
        monkeypatch.setattr(im_extract_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))

        captured: list[list[dict]] = []

        def _fake_llm(*, messages, **_kw):
            captured.append(messages)
            return SimpleNamespace(content='<say from="七海">在忙吗？那先打字聊吧！</say>')

        monkeypatch.setattr(im_send_module, "complete_gateway_llm", _fake_llm)

        tid = create_im_thread(
            state,
            {"characters": ["七海"], "voiceFrequency": "off", "proactiveIntervalSec": 45},
        )["thread"]["id"]
        assert stores.im_threads.get_thread(tid).proactive_interval_sec == 45

        updated = update_im_thread(state, tid, {"proactiveIntervalSec": 86400})
        assert updated["thread"]["proactiveIntervalSec"] == 86400
        clamped = update_im_thread(state, tid, {"proactiveIntervalSec": 999999})
        assert clamped["thread"]["proactiveIntervalSec"] == 86400
        clamped_low = update_im_thread(state, tid, {"proactiveIntervalSec": 5})
        assert clamped_low["thread"]["proactiveIntervalSec"] == 30

        res = trigger_im_proactive(
            state,
            tid,
            {"declinedCallMode": "voice", "declinedCaller": "七海"},
        )
        assert res["appendedMessages"][0]["altMessage"] == "在忙吗？那先打字聊吧！"
        joined = "\n".join(str(m.get("content") or "") for m in captured[-1])
        assert "通话被拒绝" in joined
        assert "七海" in joined
    finally:
        stores.close()
