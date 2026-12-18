"""Should she speak up now? The busy gate, the block of a plugin-prompt turn, the plugin's answer."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from application.chat.capabilities.speak_check import SpeakCheckTurnContextProvider
from application.chat.runtime.busy_gate import BusyUserGate
from core.chat_history.models import PERCEPTION_SOURCE, is_synthetic_internal_source
from core.messaging.chat_turn_service import ChatTurnOptions, ChatTurnService
from core.messaging.dialog_output import is_silent_dialog_output, silent_dialog_reply
from plugin_system.host.user_input import build_user_input_pipeline
from sdk.hooks import BeforeChatContext
from sdk.messages import AGENT_REPORT_SOURCE, PLUGIN_PROMPT_SOURCE, PLUGIN_REQUEST_SOURCE, USER_INPUT_SOURCE

pytestmark = pytest.mark.unit


class _Probe:
    def __init__(self, reason: str = "") -> None:
        self.reason, self.looks = reason, 0

    def busy_reason(self) -> str:
        self.looks += 1
        return self.reason


def _at_once(look) -> None:
    look()  # the gate's look, run on this thread so the test sees it at once


def test_the_gate_holds_back_plugin_prompts_only_and_looks_once_per_turn() -> None:
    now, probe = [0.0], _Probe("microphone")
    gate = BusyUserGate(probe, clock=lambda: now[0], refresh=_at_once)
    assert probe.looks == 1  # the first look starts with the gate

    assert [gate(source) for source in (USER_INPUT_SOURCE, PERCEPTION_SOURCE, PLUGIN_REQUEST_SOURCE)] == [True] * 3
    assert (gate(PLUGIN_PROMPT_SOURCE), gate(PLUGIN_PROMPT_SOURCE)) == (False, False)
    assert probe.looks == 1
    probe.reason, now[0] = "", 5.0
    assert gate(PLUGIN_PROMPT_SOURCE) is True
    assert probe.looks == 2


def _service(probe: _Probe, delivered: list) -> ChatTurnService:
    return ChatTurnService(
        sink=lambda text, **options: delivered.append((text, options)),
        options=ChatTurnOptions(),
        chatter_gate=BusyUserGate(probe, clock=iter(range(0, 1000, 10)).__next__, refresh=_at_once),
    )


def test_a_busy_user_is_not_spoken_to_and_the_plugin_is_told() -> None:
    probe, delivered, manager = _Probe("full_screen"), [], SimpleNamespace()
    service = _service(probe, delivered)
    manager.wire_user_input = lambda emit, processors: setattr(manager, "emit", emit)
    build_user_input_pipeline(manager, None, sink=service.schedule_turn)

    assert manager.emit("heartbeat", source=PLUGIN_PROMPT_SOURCE) is False
    assert delivered == []
    assert manager.emit("study time is over", source=PLUGIN_REQUEST_SOURCE) is True
    assert [text for text, _ in delivered] == ["study time is over"]


def test_a_user_who_got_busy_while_the_prompt_waited_is_not_spoken_to() -> None:
    probe, delivered = _Probe(), []
    service = _service(probe, delivered)
    assert service.schedule_turn("heartbeat", source=PLUGIN_PROMPT_SOURCE) is True
    options = delivered[0][1]

    probe.reason = "camera"
    assert service.admit_dequeued(
        source=options["source"], expires_at=options.get("expires_at"), ticket_id=options.get("ticket_id")
    ) is False


def _block(source: str | None, output_format: str = "xml_v1") -> list[str]:
    config = SimpleNamespace(config=SimpleNamespace(system_config=SimpleNamespace(ui_language="zh_CN")))
    asked = {"role": "user", "content": "x", **({"source": source} if source else {})}
    context = BeforeChatContext(messages=[asked], tools=None, generation_kwargs={}, stream=True)
    provider = SpeakCheckTurnContextProvider(config=config, output_format_id=output_format)
    provider.before_chat(context)
    provider.before_chat(context)
    return [m["content"] for m in context.messages if m["role"] == "system"]


def test_only_a_turn_nobody_asked_for_carries_the_check() -> None:
    (block,) = _block(PLUGIN_PROMPT_SOURCE)
    assert block.startswith("[Shinsekai:speak_check]") and "\n<silent/>\n" in block
    assert '{"dialog": []}' in _block(PLUGIN_PROMPT_SOURCE, "json_v1")[0]
    for source in (None, PERCEPTION_SOURCE, AGENT_REPORT_SOURCE, PLUGIN_REQUEST_SOURCE):
        assert _block(source) == []
    assert _block(PLUGIN_PROMPT_SOURCE, "renpy_dsl_v1") == []  # no form for "nothing" there


@pytest.mark.parametrize("reply", ["<silent/>", "<dialog></dialog>", "<dialog>\n<silent />\n</dialog>", "```xml\n<silent/>\n```"])
def test_the_silent_reply_is_not_an_error(reply) -> None:
    assert is_silent_dialog_output(reply, format_id="xml_v1") is True
    assert silent_dialog_reply("xml_v1") == "<silent/>"


def test_a_silent_tag_next_to_words_is_not_silence() -> None:
    assert is_silent_dialog_output('<silent/><say char="R" sprite="-1">嗯</say>', format_id="xml_v1") is False


def test_requested_prompts_stay_hidden_like_proactive_ones() -> None:
    assert is_synthetic_internal_source(PLUGIN_REQUEST_SOURCE)
