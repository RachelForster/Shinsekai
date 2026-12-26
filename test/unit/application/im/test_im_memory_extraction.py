from __future__ import annotations

import importlib
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from application.im import (
    clear_im_messages,
    create_im_thread,
    reroll_im_message,
    send_im_message,
)
from application.runtime.stores import build_app_stores
from core.storage.stores import ImMessage
from sdk.adapters.usage import current_usage_feature

im_extract_module = importlib.import_module("application.im.history.extract_im_memories")
im_memory_module = importlib.import_module("application.im.history.memory_bridge")
im_send_module = importlib.import_module("application.im.send_im_message")


def _make_state(
    tmp_path: Path,
    *,
    memory_auto_enabled: bool = True,
    memory_extract_interval_turns: int = 2,
    memory_recent_buffer_messages: int = 16,
    max_context_tokens: int = 128000,
    compact_threshold: float = 0.4,
):
    stores = build_app_stores(tmp_path, bind_globals=False)
    template_dir = tmp_path / "data" / "character_templates"
    template_dir.mkdir(parents=True, exist_ok=True)
    (template_dir / "mem.txt").write_text(
        "<<<EASYAI_USER_SCENARIO>>>\n傍晚的商店街\n<<<EASYAI_SYSTEM_TEMPLATE>>>\n你是七海。\n",
        encoding="utf-8",
    )
    cfg = SimpleNamespace(
        system_config=SimpleNamespace(ui_language="zh_CN", voice_language="ja"),
        api_config=SimpleNamespace(
            memory_auto_enabled=memory_auto_enabled,
            memory_extract_interval_turns=memory_extract_interval_turns,
            memory_recent_buffer_messages=memory_recent_buffer_messages,
            max_context_tokens=max_context_tokens,
            compact_threshold=compact_threshold,
            compact_target_ratio=0.35,
            history_recent_messages=2,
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


def _is_extraction_prompt(messages: list[dict]) -> bool:
    combined = "\n".join(str(m.get("content") or "") for m in messages)
    return "长期记忆" in combined or "memories" in combined or "character_name" in combined


def test_im_extracts_by_default_even_when_global_memory_auto_disabled_and_skips_when_thread_disabled(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    state, stores = _make_state(tmp_path, memory_auto_enabled=False, memory_extract_interval_turns=1)
    try:
        writes: list[dict] = []
        extract_calls: list[list[dict]] = []
        recalled_calls: list[tuple[tuple[str, ...], str]] = []
        monkeypatch.setattr(im_memory_module, "is_shared_memory_available", lambda **_kw: (True, "ready"))
        monkeypatch.setattr(im_extract_module, "is_shared_memory_available", lambda **_kw: (True, "ready"))
        monkeypatch.setattr(
            "ai.memory.operations.memory_recall_turn",
            lambda turn_input, **_kw: (
                recalled_calls.append((turn_input.active_character_names, turn_input.memory_mode))
                or {"ok": True, "rendered": "[Shinsekai:memory]\n- 热拿铁", "recalled_ids": ["mem-1"]}
            ),
        )
        monkeypatch.setattr(
            "ai.memory.operations.memory_remember",
            lambda content, char, **kw: writes.append({"content": content, "char": char, **kw}) or {"ok": True},
        )
        monkeypatch.setattr(
            im_send_module,
            "schedule_im_memory_extraction",
            lambda *args, **kw: im_extract_module.schedule_im_memory_extraction(*args, **{**kw, "sync": True}),
        )

        def _fake_llm(*, messages, **_kw):
            if current_usage_feature() == "memory":
                extract_calls.append(messages)
                return SimpleNamespace(content="[]")
            return SimpleNamespace(content='<say from="七海">在呢</say>')

        monkeypatch.setattr(im_send_module, "complete_gateway_llm", _fake_llm)

        # Default thread enables shared memory recall + extraction even when global memory_auto_enabled=False.
        tid_default = create_im_thread(state, {"characters": ["七海"], "templateId": "mem.txt", "voiceFrequency": "off"})["thread"]["id"]
        assert stores.im_threads.get_thread(tid_default).memory_enabled is True
        send_im_message(state, tid_default, {"text": "我喜欢喝热拿铁。"})
        assert len(recalled_calls) == 1
        assert len(extract_calls) == 1
        assert stores.im_threads.get_thread(tid_default).last_memory_extracted_seq == 2

        # Per-thread memoryEnabled=False skips both recall and extraction.
        recalled_calls.clear()
        extract_calls.clear()
        tid_off = create_im_thread(
            state,
            {"characters": ["七海"], "templateId": "mem.txt", "voiceFrequency": "off", "memoryEnabled": False},
        )["thread"]["id"]
        send_im_message(state, tid_off, {"text": "周末去书店吧。"})

        assert recalled_calls == []
        assert extract_calls == []
        assert writes == []
        assert stores.im_threads.get_thread(tid_off).last_memory_extracted_seq == 0
    finally:
        stores.close()


def test_im_periodic_extraction_uses_memory_extractor_and_advances_watermark(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    state, stores = _make_state(tmp_path, memory_auto_enabled=True, memory_extract_interval_turns=2)
    try:
        writes: list[dict] = []
        extract_prompts: list[list[dict]] = []
        monkeypatch.setattr(im_memory_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))
        monkeypatch.setattr(im_extract_module, "is_shared_memory_available", lambda **_kw: (True, "ready"))
        monkeypatch.setattr(
            "ai.memory.operations.memory_remember",
            lambda content, char, **kw: writes.append({"content": content, "char": char, **kw}) or {"ok": True},
        )
        monkeypatch.setattr(
            im_send_module,
            "schedule_im_memory_extraction",
            lambda *args, **kw: im_extract_module.schedule_im_memory_extraction(*args, **{**kw, "sync": True}),
        )

        def _fake_llm(*, messages, **_kw):
            if current_usage_feature() == "memory":
                extract_prompts.append(messages)
                return SimpleNamespace(
                    content=json.dumps(
                        [
                            {
                                "character_name": "七海",
                                "detail": "用户喜欢喝少糖热抹茶拿铁。",
                                "gist": "喜欢热抹茶拿铁",
                                "kind": "profile",
                                "slot_key": "profile:favorite_drink",
                                "topics": ["饮品"],
                                "entities": ["七海"],
                                "importance": 0.85,
                            }
                        ],
                        ensure_ascii=False,
                    )
                )
            return SimpleNamespace(content='<say from="七海">记下来了！</say>')

        monkeypatch.setattr(im_send_module, "complete_gateway_llm", _fake_llm)
        tid = create_im_thread(state, {"characters": ["七海"], "templateId": "mem.txt", "voiceFrequency": "off"})["thread"]["id"]

        # Turn 1 (< interval_turns=2): no extraction yet.
        send_im_message(state, tid, {"text": "平时我更喜欢少糖的热抹茶拿铁。"})
        assert extract_prompts == []
        assert stores.im_threads.get_thread(tid).last_memory_extracted_seq == 0

        # Turn 2 (== interval_turns=2): triggers extraction & advances watermark.
        send_im_message(state, tid, {"text": "下周一起去商店街那家茶屋吧。"})
        assert len(extract_prompts) == 1
        assert len(writes) == 1
        assert writes[0]["char"] == "七海"
        assert writes[0]["kind"] == "profile"
        assert writes[0]["slot_key"] == "profile:favorite_drink"
        assert writes[0]["memory_mode"] == "shared"
        assert stores.im_threads.get_thread(tid).last_memory_extracted_seq == 4

        # Turn 3 (1 unextracted user turn < 2): does not extract again prematurely.
        send_im_message(state, tid, {"text": "好呀不见不散。"})
        assert len(extract_prompts) == 1
        assert stores.im_threads.get_thread(tid).last_memory_extracted_seq == 4
    finally:
        stores.close()


def test_im_extracts_memories_before_compact_even_when_periodic_interval_is_high(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    state, stores = _make_state(
        tmp_path,
        memory_auto_enabled=True,
        memory_extract_interval_turns=10,
        max_context_tokens=2600,
        compact_threshold=0.5,
    )
    try:
        writes: list[dict] = []
        call_order: list[str] = []
        monkeypatch.setattr(im_memory_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))
        monkeypatch.setattr(im_extract_module, "is_shared_memory_available", lambda **_kw: (True, "ready"))
        monkeypatch.setattr(
            "ai.memory.operations.memory_remember",
            lambda content, char, **kw: writes.append({"content": content, "char": char, **kw}) or {"ok": True},
        )
        monkeypatch.setattr(
            im_send_module,
            "schedule_im_memory_extraction",
            lambda *args, **kw: im_extract_module.schedule_im_memory_extraction(*args, **{**kw, "sync": True}),
        )

        tid = create_im_thread(state, {"characters": ["七海"], "templateId": "mem.txt", "voiceFrequency": "off"})["thread"]["id"]
        stores.im_threads.append_message(
            tid,
            ImMessage(
                id="m1",
                thread_id=tid,
                role="user",
                speaker="自设",
                content="第一段：" + "其实我下个月准备考日语N1证书。" * 14,
            ),
        )
        stores.im_threads.append_message(
            tid,
            ImMessage(id="m2", thread_id=tid, role="assistant", speaker="七海", content="加油！我可以陪你练习口语。"),
        )
        stores.im_threads.append_message(
            tid,
            ImMessage(
                id="m3",
                thread_id=tid,
                role="user",
                speaker="自设",
                content="第二段：" + "每晚九点都会在线上背单词。" * 14,
            ),
        )
        stores.im_threads.append_message(
            tid,
            ImMessage(id="m4", thread_id=tid, role="assistant", speaker="七海", content="九点准时督促你~"),
        )

        def _fake_llm(*, messages, **_kw):
            if current_usage_feature() == "memory":
                call_order.append("extract")
                return SimpleNamespace(
                    content='[{"character_name": "user", "detail": "用户下个月准备参加日语N1考试。", "gist": "备考日语N1", "kind": "episodic", "importance": 0.9}]'
                )
            if current_usage_feature() == "compact":
                call_order.append("compact")
                return SimpleNamespace(content="之前在讨论备考日语N1与每日打卡计划。")
            call_order.append("reply")
            return SimpleNamespace(content='<say from="七海">继续加油哦！</say>')

        monkeypatch.setattr(im_send_module, "complete_gateway_llm", _fake_llm)
        send_im_message(state, tid, {"text": "今晚也一起复习吧！"})

        # BEFORE_COMPACT extraction must fire BEFORE compaction summary, writing structured memory.
        assert call_order == ["extract", "compact", "reply"]
        assert len(writes) == 1
        assert writes[0]["char"] == "user"
        assert "N1" in writes[0]["content"]
        cp = stores.im_threads.get_latest_compact_checkpoint(tid)
        assert cp is not None
        assert stores.im_threads.get_thread(tid).last_memory_extracted_seq >= cp.up_to_seq
    finally:
        stores.close()


def test_im_empty_smalltalk_error_retry_and_rollback_behavior(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    state, stores = _make_state(tmp_path, memory_auto_enabled=True, memory_extract_interval_turns=1)
    try:
        writes: list[dict] = []
        monkeypatch.setattr(im_memory_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))
        monkeypatch.setattr(im_extract_module, "is_shared_memory_available", lambda **_kw: (True, "ready"))
        monkeypatch.setattr(
            "ai.memory.operations.memory_remember",
            lambda content, char, **kw: writes.append({"content": content, "char": char, **kw}) or {"ok": True},
        )
        monkeypatch.setattr(
            im_send_module,
            "schedule_im_memory_extraction",
            lambda *args, **kw: im_extract_module.schedule_im_memory_extraction(*args, **{**kw, "sync": True}),
        )

        tid = create_im_thread(state, {"characters": ["七海"], "templateId": "mem.txt", "voiceFrequency": "off"})["thread"]["id"]

        # 1. Extraction failure keeps watermark unchanged.
        def _failing_extract(*, messages, **_kw):
            if current_usage_feature() == "memory":
                raise RuntimeError("llm unavailable")
            return SimpleNamespace(content='<say from="七海">嗯嗯</say>')

        monkeypatch.setattr(im_send_module, "complete_gateway_llm", _failing_extract)
        send_im_message(state, tid, {"text": "你好"})
        assert stores.im_threads.get_thread(tid).last_memory_extracted_seq == 0

        # 2. Small-talk returning [] still advances watermark so trivial lines aren't re-evaluated.
        monkeypatch.setattr(
            im_send_module,
            "complete_gateway_llm",
            lambda **_kw: (
                SimpleNamespace(content="[]")
                if current_usage_feature() == "memory"
                else SimpleNamespace(content='<say from="七海">在哦</say>')
            ),
        )
        send_im_message(state, tid, {"text": "早"})
        assert writes == []
        assert stores.im_threads.get_thread(tid).last_memory_extracted_seq == 4

        # 3. reroll and partial clear rollback watermark cleanly.
        reroll_im_message(state, tid)
        assert stores.im_threads.get_thread(tid).last_memory_extracted_seq == 3

        clear_im_messages(state, tid, after_seq=2)
        assert stores.im_threads.get_thread(tid).last_memory_extracted_seq == 2
    finally:
        stores.close()


def test_im_usage_feature_attribution_preserves_chat_proactive_compact_and_memory(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    from application.ai_gateway.run_llm import complete_gateway_llm
    from application.im import trigger_im_proactive
    from sdk.adapters.usage import current_usage_feature, usage_feature

    state, stores = _make_state(
        tmp_path,
        memory_auto_enabled=True,
        memory_extract_interval_turns=10,
        max_context_tokens=2600,
        compact_threshold=0.5,
    )
    try:
        observed_gateway_features: list[str] = []

        class _StubAdapter:
            def get_supported_chat_params(self):
                return frozenset()

            def chat(self, messages, **_kw):
                observed_gateway_features.append(current_usage_feature())
                return SimpleNamespace(content="ok")

        class _StubFactory:
            @staticmethod
            def create_adapter(**_kw):
                return _StubAdapter()

        state.config_manager.merged_llm_factory_kwargs = lambda _prov, base: dict(base)

        # Direct gateway call with no enclosing scope defaults to "plugin".
        complete_gateway_llm(
            config=state.config_manager,
            messages=[{"role": "user", "content": "ping"}],
            adapter_factory=_StubFactory,
        )
        # Enclosing feature scope wins over "plugin" because run_llm passes override=False.
        with usage_feature("chat"):
            complete_gateway_llm(
                config=state.config_manager,
                messages=[{"role": "user", "content": "chat ping"}],
                adapter_factory=_StubFactory,
            )
        assert observed_gateway_features == ["plugin", "chat"]

        monkeypatch.setattr(im_memory_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))
        monkeypatch.setattr(im_extract_module, "is_shared_memory_available", lambda **_kw: (True, "ready"))
        monkeypatch.setattr("ai.memory.operations.memory_remember", lambda *_a, **_kw: {"ok": True})
        monkeypatch.setattr(
            im_send_module,
            "schedule_im_memory_extraction",
            lambda *args, **kw: im_extract_module.schedule_im_memory_extraction(*args, **{**kw, "sync": True}),
        )

        tid = create_im_thread(state, {"characters": ["七海"], "templateId": "mem.txt", "voiceFrequency": "off"})["thread"]["id"]
        stores.im_threads.append_message(
            tid,
            ImMessage(id="u1", thread_id=tid, role="user", speaker="自设", content="前置：" + "很长的讨论记录。" * 25),
        )
        stores.im_threads.append_message(
            tid,
            ImMessage(id="a1", thread_id=tid, role="assistant", speaker="七海", content="收到啦！"),
        )
        stores.im_threads.append_message(
            tid,
            ImMessage(id="u2", thread_id=tid, role="user", speaker="自设", content="补充：" + "还有周六见面的时间。" * 25),
        )
        stores.im_threads.append_message(
            tid,
            ImMessage(id="a2", thread_id=tid, role="assistant", speaker="七海", content="没问题！"),
        )

        recorded_features: list[str] = []

        def _fake_gateway(**kw):
            # Mimic run_llm.py's ``with usage_feature("plugin", override=False):`` contract.
            with usage_feature("plugin", override=False):
                feature = current_usage_feature()
                recorded_features.append(feature)
                if feature == "memory":
                    return SimpleNamespace(content="[]")
                if feature == "compact":
                    return SimpleNamespace(content="压缩摘要。")
                return SimpleNamespace(content='<say from="七海">在呢</say>')

        monkeypatch.setattr(im_send_module, "complete_gateway_llm", _fake_gateway)
        send_im_message(state, tid, {"text": "晚上好"})
        trigger_im_proactive(state, tid, {"idleMinutes": 10, "allowCalls": False})

        assert recorded_features == ["memory", "compact", "chat", "proactive"]
    finally:
        stores.close()
