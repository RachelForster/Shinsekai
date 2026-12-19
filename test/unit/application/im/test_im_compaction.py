from __future__ import annotations

import importlib
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from application.im import (
    clear_im_messages,
    create_im_thread,
    get_im_thread,
    reroll_im_message,
    send_im_message,
    trigger_im_proactive,
)
from application.runtime.stores import build_app_stores
from sdk.adapters.usage import current_usage_feature

im_extract_module = importlib.import_module("application.im.history.extract_im_memories")
im_memory_module = importlib.import_module("application.im.history.memory_bridge")
im_send_module = importlib.import_module("application.im.send_im_message")


def _make_state(
    tmp_path: Path,
    *,
    max_context_tokens: int = 160,
    compact_threshold: float = 0.4,
    compact_target_ratio: float = 0.3,
    history_recent_messages: int = 2,
):
    stores = build_app_stores(tmp_path, bind_globals=False)
    template_dir = tmp_path / "data" / "character_templates"
    template_dir.mkdir(parents=True, exist_ok=True)
    (template_dir / "compact.txt").write_text(
        "<<<EASYAI_USER_SCENARIO>>>\n短场景\n<<<EASYAI_SYSTEM_TEMPLATE>>>\n你是七海。\n",
        encoding="utf-8",
    )
    cfg = SimpleNamespace(
        system_config=SimpleNamespace(ui_language="zh_CN", voice_language="ja"),
        api_config=SimpleNamespace(
            max_context_tokens=max_context_tokens,
            compact_threshold=compact_threshold,
            compact_target_ratio=compact_target_ratio,
            history_recent_messages=history_recent_messages,
        ),
        characters=[
            SimpleNamespace(id="__self__", name="自设", is_player=True),
            SimpleNamespace(id="c1", name="七海", setting="温柔学姐"),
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


def test_im_send_triggers_compact_manager_saves_checkpoint_and_preserves_ui_history(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    state, stores = _make_state(
        tmp_path,
        max_context_tokens=2600,
        compact_threshold=0.5,
        compact_target_ratio=0.35,
        history_recent_messages=2,
    )
    try:
        from core.storage.stores import ImMessage

        monkeypatch.setattr(im_memory_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))
        monkeypatch.setattr(im_extract_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))

        created = create_im_thread(
            state,
            {
                "title": "七海",
                "characters": ["七海"],
                "templateId": "compact.txt",
                "voiceFrequency": "off",
            },
        )
        tid = created["thread"]["id"]

        llm_calls: list[dict] = []

        def _fake_llm(**kwargs):
            llm_calls.append({"messages": kwargs["messages"], "extra": kwargs.get("extra_params")})
            if current_usage_feature() == "compact":
                return SimpleNamespace(content="之前聊了早安和午饭计划。")
            return SimpleNamespace(content='<say from="七海">好呀，下午继续聊。</say>')

        monkeypatch.setattr(im_send_module, "complete_gateway_llm", _fake_llm)

        # Turn 1 + Turn 2 push [system + history] above 0.5 * 2600 = 1300 tokens on Turn 3,
        # while post-compaction [system + summary + Turn 3 + Turn 4] stays below 1300.
        stores.im_threads.append_message(
            tid,
            ImMessage(
                id="m1",
                thread_id=tid,
                role="user",
                speaker="自设",
                content="第一句话：" + "今天早上阳光很好去咖啡馆喝美式看旧书店挑的小说。" * 12,
            ),
        )
        stores.im_threads.append_message(
            tid,
            ImMessage(id="m2", thread_id=tid, role="assistant", speaker="七海", content="好呀，下午继续聊。"),
        )
        stores.im_threads.append_message(
            tid,
            ImMessage(
                id="m3",
                thread_id=tid,
                role="user",
                speaker="自设",
                content="第二句话：" + "中午去天台整理笔记并规划周末郊游和便当清单。" * 12,
            ),
        )
        stores.im_threads.append_message(
            tid,
            ImMessage(id="m4", thread_id=tid, role="assistant", speaker="七海", content="听起来很不错！"),
        )
        llm_calls.clear()

        send_im_message(state, tid, {"text": "第三句话：放学以后我们一起去车站旁边的甜品店坐坐吧！"})

        # Compaction ran first, then IM reply ran with compacted clean payload.
        assert len(llm_calls) == 2
        assert llm_calls[0]["extra"] == {"response_format": {"type": "text"}}
        assert llm_calls[1]["extra"] == {"response_format": {"type": "text"}}

        reply_messages = llm_calls[1]["messages"]
        assert all("_turn_seq" not in msg and "_compact_up_to_seq" not in msg and "source" not in msg for msg in reply_messages)
        assert any("之前聊了早安和午饭计划。" in str(msg["content"]) for msg in reply_messages)
        assert not any("第一句话" in str(msg["content"]) for msg in reply_messages)
        assert any("第三句话" in str(msg["content"]) for msg in reply_messages)

        # UI history keeps every raw message intact, while checkpoint anchors compacted prefix.
        full_history = get_im_thread(state, tid)["messages"]
        assert len(full_history) == 6
        assert any("第一句话" in m["altMessage"] for m in full_history)

        cp = stores.im_threads.get_latest_compact_checkpoint(tid)
        assert cp is not None
        assert cp.rolling_summary == "之前聊了早安和午饭计划。"
        assert 1 <= cp.up_to_seq <= 4

        # Subsequent turn reloads checkpoint directly without re-summarizing or re-sending compacted turns.
        llm_calls.clear()
        send_im_message(state, tid, {"text": "第四句"})
        assert len(llm_calls) == 1
        next_prompt = llm_calls[0]["messages"]
        assert any("之前聊了早安和午饭计划。" in str(msg["content"]) for msg in next_prompt)
        assert not any("第一句话" in str(msg["content"]) for msg in next_prompt)
    finally:
        stores.close()


def test_im_proactive_compacts_persisted_turns_without_folding_ephemeral_prompt(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    state, stores = _make_state(tmp_path, max_context_tokens=150, compact_threshold=0.4)
    try:
        monkeypatch.setattr(im_memory_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))
        monkeypatch.setattr(im_extract_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))

        tid = create_im_thread(
            state,
            {"title": "七海", "characters": ["七海"], "templateId": "compact.txt", "voiceFrequency": "off"},
        )["thread"]["id"]

        from core.storage.stores import ImMessage

        # Seed persisted messages directly to trigger compaction on proactive ping.

        stores.im_threads.append_message(
            tid,
            ImMessage(id="u1", thread_id=tid, role="user", speaker="自设", content="刚才在看新出的动画电影预告片感觉挺不错。"),
        )
        stores.im_threads.append_message(
            tid,
            ImMessage(id="a1", thread_id=tid, role="assistant", speaker="七海", content="我也很想看，周末一起订票吧！"),
        )
        stores.im_threads.append_message(
            tid,
            ImMessage(id="u2", thread_id=tid, role="user", speaker="自设", content="好啊那选周六下午场的中间位置吧。"),
        )

        compact_prompts: list[str] = []

        def _fake_llm(**kwargs):
            if current_usage_feature() == "compact":
                compact_prompts.append(str(kwargs["messages"][-1]["content"]))
                return SimpleNamespace(content="约定周末看动画电影。")
            return SimpleNamespace(content='<say from="七海">票买好啦！</say>')

        monkeypatch.setattr(im_send_module, "complete_gateway_llm", _fake_llm)
        trigger_im_proactive(state, tid, {"idleMinutes": 15, "allowCalls": False})

        cp = stores.im_threads.get_latest_compact_checkpoint(tid)
        assert cp is not None
        assert cp.up_to_seq <= 3
        assert compact_prompts and "15" not in compact_prompts[0]
    finally:
        stores.close()


def test_im_clear_and_reroll_invalidate_compaction_checkpoints_beyond_cutoff(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    state, stores = _make_state(tmp_path, max_context_tokens=128000)
    try:
        monkeypatch.setattr(im_memory_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))
        monkeypatch.setattr(im_extract_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))
        monkeypatch.setattr(
            im_send_module,
            "complete_gateway_llm",
            lambda **_kw: SimpleNamespace(content='<say from="七海">重写回复</say>'),
        )

        tid = create_im_thread(
            state,
            {"title": "七海", "characters": ["七海"], "templateId": "compact.txt", "voiceFrequency": "off"},
        )["thread"]["id"]
        from core.storage.stores import ImMessage

        stores.im_threads.append_message(tid, ImMessage(id="m1", thread_id=tid, role="user", speaker="自设", content="1"))
        stores.im_threads.append_message(tid, ImMessage(id="m2", thread_id=tid, role="assistant", speaker="七海", content="2"))
        stores.im_threads.append_message(tid, ImMessage(id="m3", thread_id=tid, role="user", speaker="自设", content="3"))
        stores.im_threads.append_message(tid, ImMessage(id="m4", thread_id=tid, role="assistant", speaker="七海", content="4"))

        stores.im_threads.save_compact_checkpoint(tid, up_to_seq=2, rolling_summary="cp at 2")
        stores.im_threads.save_compact_checkpoint(tid, up_to_seq=4, rolling_summary="cp at 4")

        reroll_im_message(state, tid)
        assert [cp.up_to_seq for cp in stores.im_threads.list_compact_checkpoints(tid)] == [2]

        clear_im_messages(state, tid, after_seq=1)
        assert stores.im_threads.list_compact_checkpoints(tid) == ()
    finally:
        stores.close()
