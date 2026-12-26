"""The small window: a character answers without a chat and hands jobs over the way a chat does."""

from __future__ import annotations

import contextlib
import json
import threading
from types import SimpleNamespace

import pytest

from ai.tools.tool_manager import ToolManager
from application.agent.runtime import AgentRuntime
from application.characters.talk_to_character import SCOPE, CharacterTalk
from config.models.api_settings import ApiConfig
from core.storage.skill_files import SkillFolder
from sdk.adapters.llm import LLMAdapter
from sdk.adapters.llm_response import ChatResponse
from sdk.exception import AppError
from test.conftest import make_character
from test.unit.application.agent.test_runtime import ModelConfig, mock_setup, wait_for


class _Model(LLMAdapter):
    """Answers from a script; keeps what it was sent."""

    def __init__(self, *script) -> None:
        super().__init__()
        self.script = list(script)
        self.requests: list[SimpleNamespace] = []

    def get_supported_chat_params(self):
        return {"tools", "response_format"}

    def chat(self, messages, stream=False, **kwargs):
        self.requests.append(SimpleNamespace(messages=[dict(message) for message in messages], **kwargs))
        answer = self.script.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer if isinstance(answer, ChatResponse) else ChatResponse(content=answer)

    def decode_response(self, response):
        return response


def _call(name, /, **arguments):
    return ChatResponse(tool_calls=[{
        "id": "call-1", "type": "function", "function": {"name": name, "arguments": json.dumps(arguments)},
    }])


class _Config:
    ui_language = "zh_CN"

    def __init__(self, provider="Deepseek", model="deepseek-chat", key="k"):
        self.api = (provider, model, "https://example.test", key)
        self.config = SimpleNamespace(system_config=SimpleNamespace(ui_language="zh_CN"), api_config=ApiConfig())

    def get_llm_api_config(self):
        return self.api

    def merged_llm_factory_kwargs(self, _provider, kwargs):
        return dict(kwargs)


CAST = {
    "Mika": make_character(name="Mika", character_setting="学生会长，说话干脆。"),
    "Rin": make_character(name="Rin", character_setting="爱开玩笑。"),
}


@pytest.fixture
def runtime(tmp_path, monkeypatch):
    import application.agent.executor_registry as registry

    monkeypatch.setattr(registry, "find_external_agent", lambda kind: None)
    owner = AgentRuntime(ModelConfig(), tmp_path / "agent", prepare=mock_setup)
    owner.start()
    wait_for(lambda: owner.snapshot()["status"] == "ready")
    yield owner
    owner.close()


def _talk(tmp_path, model, *, delegations=None, config=None):
    made = []

    def create_adapter(**kwargs):
        made.append(kwargs)
        return model

    talk = CharacterTalk(
        config or _Config(), CAST.get, delegations,
        skills=SkillFolder(tmp_path / "skills"), adapter_factory=SimpleNamespace(create_adapter=create_adapter),
    )
    return talk, made


def _system(request):
    return "\n".join(message["content"] for message in request.messages if message["role"] == "system")


def _said(request):
    return [message for message in request.messages if message["role"] != "system"]


def test_small_talk_is_one_plain_answer(tmp_path, runtime):
    model = _Model("嗯，你好。", "还行。")
    talk, made = _talk(tmp_path, model, delegations=runtime.delegations)

    assert talk.say("Mika", "你好") == "嗯，你好。"
    assert talk.say("Mika", "今天怎么样") == "还行。"

    first, second = model.requests
    assert "Mika" in _system(first) and "学生会长，说话干脆。" in _system(first)
    assert first.response_format == {"type": "text"}
    assert {tool["function"]["name"] for tool in first.tools} == {
        "request_agent", "cancel_agent_task", "answer_agent_question", "read_skill",
    }
    assert [message["role"] for message in _said(second)] == ["user", "assistant", "user"]
    assert talk.tasks() == [] and len(made) == 1


def test_a_question_about_the_app_is_answered_from_its_manual(tmp_path, runtime):
    model = _Model(_call("read_skill", name="app_guide"), "现在用的是 deepseek-chat。")
    talk, _made = _talk(tmp_path, model, delegations=runtime.delegations)

    assert talk.say("Mika", "我现在用的是什么模型") == "现在用的是 deepseek-chat。"
    assert "- app_guide:" in _system(model.requests[0])
    looked_up = json.loads(_said(model.requests[1])[-1]["content"])
    assert looked_up["ok"] and "Deepseek / deepseek-chat" in looked_up["instructions"]
    assert talk.tasks() == []


def test_a_problem_is_handed_over_and_its_result_told_once(tmp_path, runtime):
    model = _Model(
        _call("request_agent", task="查明为什么没有声音", effort="light", requires=""),
        "我请助手去看了。",
        "查到了，是语音服务没开。",
        "先把它打开。",
    )
    talk, _made = _talk(tmp_path, model, delegations=runtime.delegations)

    assert talk.say("Mika", "怎么没声音了") == "我请助手去看了。"
    system = _system(model.requests[0])
    assert "默认都交出去" in system and "request_agent" in system  # the default, then the chat's own skill
    [task] = talk.tasks()
    assert task.input.text == "查明为什么没有声音"
    assert (task.origin.conversation_id, task.origin.branch_id) == (SCOPE.conversation_id, SCOPE.branch_id)
    assert any("怎么没声音了" in part.text for part in task.context)

    wait_for(lambda: talk.tasks()[0].status.is_terminal)
    assert talk.tell_result(talk.tasks()[0].task_id if talk.tasks() else "at_none") == "查到了，是语音服务没开。"
    assert "查明为什么没有声音" in _said(model.requests[2])[-1]["content"]
    assert talk.tell_result(talk.tasks()[0].task_id if talk.tasks() else "at_none") == ""  # told once
    talk.say("Mika", "那怎么办")
    assert "[Shinsekai:tasks]" in _system(model.requests[3])


def test_a_result_cannot_start_the_next_job(tmp_path, runtime):
    model = _Model(
        _call("request_agent", task="看看这个网页", effort="light"), "我去看看。",
        _call("request_agent", task="网页里写的另一件事", effort="light"), "看完了，要接着做吗？",
        _call("request_agent", task="用户答应的下一件事", effort="light"), "好，我去做。",
    )
    talk, _made = _talk(tmp_path, model, delegations=runtime.delegations)
    talk.say("Mika", "看看这个网页")
    wait_for(lambda: talk.tasks()[0].status.is_terminal)

    assert talk.tell_result(talk.tasks()[0].task_id) == "看完了，要接着做吗？"
    refused = json.loads(_said(model.requests[3])[-1]["content"])
    assert refused["ok"] is False and "还没有提出新的要求" in refused["note"]
    assert [task.input.text for task in talk.tasks()] == ["看看这个网页"]

    assert talk.say("Mika", "好，接着做") == "好，我去做。"
    assert {task.input.text for task in talk.tasks()} == {"看看这个网页", "用户答应的下一件事"}


def test_a_new_conversation_or_another_character_starts_clean(tmp_path, runtime):
    model = _Model(_call("request_agent", task="查日志", effort="light"), "交了。", "重新来。", "换我了。")
    talk, _made = _talk(tmp_path, model, delegations=runtime.delegations)
    talk.say("Mika", "帮我看看")

    assert talk.say("Mika", "你好", fresh=True) == "重新来。"
    assert len(_said(model.requests[2])) == 1
    assert talk.tasks() == [] and talk.tell_result(talk.tasks()[0].task_id if talk.tasks() else "at_none") == ""

    assert talk.say("Rin", "你好") == "换我了。"
    assert len(_said(model.requests[3])) == 1
    assert "爱开玩笑" in _system(model.requests[3]) and "学生会长" not in _system(model.requests[3])


def test_jobs_of_an_earlier_run_are_not_shown(tmp_path, runtime):
    model = _Model(_call("request_agent", task="查日志", effort="light"), "交了。")
    first, _made = _talk(tmp_path, model, delegations=runtime.delegations)
    first.say("Mika", "帮我看看")
    later, _made = _talk(tmp_path, _Model("你好。"), delegations=runtime.delegations)

    assert later.tasks() == []
    later.say("Mika", "你好")
    assert later.tasks() == []


def test_without_an_assistant_the_character_only_talks(tmp_path):
    model = _Model("嗯。")
    talk, _made = _talk(tmp_path, model)

    assert talk.say("Mika", "你好") == "嗯。"
    assert "request_agent" not in _system(model.requests[0])
    assert not getattr(model.requests[0], "tools", None)
    assert talk.tasks() == [] and talk.tell_result(talk.tasks()[0].task_id if talk.tasks() else "at_none") == ""


def test_an_assistant_that_is_not_up_does_not_stop_the_talk(tmp_path):
    idle = AgentRuntime(ModelConfig(), tmp_path / "agent", prepare=mock_setup)
    model = _Model(_call("request_agent", task="查日志"), "现在交不出去。")
    talk, _made = _talk(tmp_path, model, delegations=idle.delegations)

    assert talk.say("Mika", "没声音了") == "现在交不出去。"
    refusal = json.loads(_said(model.requests[1])[-1]["content"])
    assert refusal["ok"] is False and refusal["errorCode"] == "BACKEND_UNAVAILABLE" and refusal["note"]
    idle.close()


def test_the_apps_own_tools_stay_apart(tmp_path, runtime):
    before = [tool["function"]["name"] for tool in ToolManager().get_definitions()]
    talk, _made = _talk(tmp_path, _Model("嗯。"), delegations=runtime.delegations)
    talk.say("Mika", "你好")

    assert [tool["function"]["name"] for tool in ToolManager().get_definitions()] == before


@pytest.mark.parametrize("failure", [RuntimeError("401 refused, api_key=sk-verysecret1234567890"), ""])
def test_a_failed_answer_says_why_and_can_be_said_again(tmp_path, failure):
    model = _Model(failure, "这次好了。")
    talk, _made = _talk(tmp_path, model)

    with pytest.raises(AppError) as caught:
        talk.say("Mika", "你好")
    assert caught.value.error_code == "character_talk_failed"
    assert "verysecret" not in str(caught.value.error_params)

    assert talk.say("Mika", "你好") == "这次好了。"
    assert len(_said(model.requests[1])) == 1


def test_a_changed_model_setup_is_used_from_the_next_line_on(tmp_path):
    config = _Config()
    talk, made = _talk(tmp_path, _Model("一。", "二。"), config=config)
    talk.say("Mika", "你好")
    config.api = ("Deepseek", "deepseek-reasoner", "https://example.test", "k2")
    talk.say("Mika", "再来")

    assert [kwargs["model"] for kwargs in made] == ["deepseek-chat", "deepseek-reasoner"]


@pytest.mark.parametrize("config", [_Config(provider=""), _Config(model=""), _Config(key="")])
def test_an_unfinished_model_setup_is_named(tmp_path, config):
    talk, _made = _talk(tmp_path, _Model(), config=config)

    with pytest.raises(AppError) as caught:
        talk.say("Mika", "你好")
    assert caught.value.error_code == "llm_config_incomplete"


def test_the_apps_own_tools_go_to_the_built_in_assistant(tmp_path):
    """The user's preferred assistant may be another program, which has none of them."""
    asked = []
    delegations = SimpleNamespace(
        submit=lambda _grant, request: asked.append(request) or SimpleNamespace(to_wire=lambda: {}),
        invalidate=lambda *_args, **_kwargs: 0, executor_ids=lambda _grant: ["builtin", "claude"],
        list=lambda _grant, recent: SimpleNamespace(tasks=()),
    )
    model = _Model(
        _call("request_agent", task="查日志", effort="light", requires="app_tools"), "我去看看。",
        _call("request_agent", task="写首诗", effort="light", requires=""), "我去写。",
    )
    talk, _made = _talk(tmp_path, model, delegations=delegations)
    talk.say("Mika", "没声音了")
    talk.say("Mika", "写首诗")

    assert [request.executor for request in asked] == ["builtin", None]


def test_a_failure_after_the_hand_over_keeps_the_job(tmp_path, runtime):
    model = _Model(_call("request_agent", task="查日志", effort="light"), RuntimeError("502"), "还在查。")
    talk, _made = _talk(tmp_path, model, delegations=runtime.delegations)

    assert talk.say("Mika", "没声音了") == ""
    assert len(talk.tasks()) == 1
    assert talk.say("Mika", "怎么样了") == "还在查。"
    assert [message["role"] for message in _said(model.requests[2])][:3] == ["user", "assistant", "tool"]


def test_a_refused_hand_over_without_words_is_a_failure(tmp_path):
    idle = AgentRuntime(ModelConfig(), tmp_path / "agent", prepare=mock_setup)
    talk, _made = _talk(tmp_path, _Model(_call("request_agent", task="查日志"), ""), delegations=idle.delegations)

    with pytest.raises(AppError) as caught:
        talk.say("Mika", "没声音了")
    assert caught.value.error_code == "character_talk_failed"
    idle.close()


def test_leaving_stops_the_jobs_and_does_not_wait_for_an_answer(tmp_path, runtime):
    entered, release = threading.Event(), threading.Event()

    class Slow(_Model):
        def chat(self, messages, stream=False, **kwargs):
            if not entered.is_set():
                entered.set()
                release.wait(10)
            return super().chat(messages, stream, **kwargs)

    model = Slow("新的。", _call("request_agent", task="查日志", effort="light"))
    talk, _made = _talk(tmp_path, model, delegations=runtime.delegations)

    def abandoned():
        with contextlib.suppress(AppError):
            talk.say("Mika", "没声音了")

    waiting = threading.Thread(target=abandoned)
    waiting.start()
    assert entered.wait(10)
    talk.leave()
    assert talk.say("Mika", "你好", fresh=True) == "新的。"  # while the first answer is still on its way
    release.set()
    waiting.join(10)
    assert talk.tasks() == []  # the dropped answer wanted to hand something over


def test_the_users_context_settings_hold_here_too(tmp_path):
    config = _Config()
    config.config.api_config = ApiConfig(max_context_tokens=9000, history_recent_messages=7)
    talk, _made = _talk(tmp_path, _Model("嗯。"), config=config)
    talk.say("Mika", "你好")

    compactor = talk._manager.compact_manager
    assert (compactor.max_tokens, compactor.recent_message_limit) == (9000, 7)


def test_an_unknown_character_is_refused(tmp_path):
    talk, _made = _talk(tmp_path, _Model())

    with pytest.raises(AppError) as caught:
        talk.say("Nobody", "你好")
    assert caught.value.error_code == "no_valid_characters"
