"""The director's model: a failed build is tried again after a short wait, a new route at once.

Both director tasks (the per-line stage cues and the CG prompt) go through ``DirectorRequests``,
so each case runs for both through their public entry points.
"""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest

from ai.llm.text_processor import TextProcessor
from application.chat.dialog_media.cg_prompt_director import CgPromptDirector
from application.chat.dialog_media.director_requests import ADAPTER_RETRY_SEC, NO_MODEL, DirectorRequests
from application.chat.dialog_media.stage_cues import StageCuesPass
from application.chat.dialog_media.stage_director import DirectorCircuitBreaker
from config.models import ApiConfig
from sdk.messages import LLMDialogMessage

pytestmark = pytest.mark.unit

SCENE = "Ruri on the rooftop under the fireworks."


class _Clock:
    def __init__(self) -> None:
        self.now = 100.0

    def __call__(self) -> float:
        return self.now


class _Llm:
    def __init__(self, answer: str) -> None:
        self.answer = answer
        self.requests = 0

    def chat(self, _messages: Any, stream: bool = False, **_kwargs: Any) -> str:
        self.requests += 1
        return self.answer

    def cancel(self) -> None:
        pass


class _Factory:
    """Builds adapters from a script: ``None`` or an exception is a failed build."""

    def __init__(self, *results: Any) -> None:
        self.results = list(results)
        self.calls = 0

    def __call__(self, _config: Any) -> Any:
        self.calls += 1
        result = self.results.pop(0) if len(self.results) > 1 else self.results[0]
        if isinstance(result, Exception):
            raise result
        return result


def _config(api_key: str = "key-1") -> SimpleNamespace:
    api = ApiConfig(
        llm_provider="Deepseek",
        llm_api_key={"Deepseek": api_key},
        llm_model={"Deepseek": "deepseek-chat"},
        stage_director_enabled=True,
    )
    return SimpleNamespace(config=SimpleNamespace(api_config=api, system_config=SimpleNamespace(ui_language="en")))


class _StageCues:
    """The per-line director: directed means the answer's motion was applied."""

    answer = '{"motion": "nod"}'

    def __init__(self, factory: _Factory, clock: _Clock) -> None:
        self.task = StageCuesPass(
            adapter_factory=factory, timeout=2.0, breaker=DirectorCircuitBreaker(clock=clock), clock=clock
        )

    def directed(self, config: Any) -> bool:
        runtime = SimpleNamespace(
            tts_manager=SimpleNamespace(tts_adapter=SimpleNamespace()), text_processor=TextProcessor(), config=config
        )
        line = LLMDialogMessage(name="Ruri", text="Late again.", asset_id="1")
        return self.task.apply(runtime, line, character_name="Ruri").motion == "nod"


class _CgPrompt:
    """The CG prompt director: directed means the answer's prompt replaced the description."""

    answer = '{"prompt": "highres, 1girl, rooftop, fireworks"}'

    def __init__(self, factory: _Factory, clock: _Clock) -> None:
        self.task = CgPromptDirector(
            adapter_factory=factory, timeout=2.0, cast=lambda _runtime: (), recent_dialogue=lambda _runtime: (), clock=clock
        )

    def directed(self, config: Any) -> bool:
        return self.task.write_prompt(SimpleNamespace(config=config), SCENE) != SCENE


TASKS = pytest.mark.parametrize("task", [_StageCues, _CgPrompt], ids=["stage_cues", "cg_prompt"])


@TASKS
@pytest.mark.parametrize("failure", [None, RuntimeError("SDK not ready")], ids=["no_adapter", "build_raised"])
def test_a_failed_build_is_tried_again_after_the_wait_and_not_before(task: Any, failure: Any) -> None:
    clock = _Clock()
    llm = _Llm(task.answer)
    factory = _Factory(failure, llm)
    director = task(factory, clock)
    config = _config()

    assert director.directed(config) is False
    assert factory.calls == 1

    clock.now += ADAPTER_RETRY_SEC - 1
    assert director.directed(config) is False
    assert factory.calls == 1  # still resting: no new build for each line or picture

    clock.now += 2
    assert director.directed(config) is True
    assert factory.calls == 2 and llm.requests == 1

    clock.now += ADAPTER_RETRY_SEC * 10
    assert director.directed(config) is True
    assert factory.calls == 2  # a built adapter is kept


@TASKS
def test_a_new_route_is_built_at_once_even_while_resting(task: Any) -> None:
    clock = _Clock()
    llm = _Llm(task.answer)
    factory = _Factory(None, llm)
    director = task(factory, clock)

    assert director.directed(_config("bad-key")) is False
    clock.now += 1
    assert director.directed(_config("good-key")) is True
    assert factory.calls == 2


@TASKS
def test_a_built_adapter_is_rebuilt_only_when_the_route_changes(task: Any) -> None:
    clock = _Clock()
    first, second = _Llm(task.answer), _Llm(task.answer)
    factory = _Factory(first, second)
    director = task(factory, clock)

    assert director.directed(_config("key-1")) and director.directed(_config("key-1"))
    assert factory.calls == 1 and first.requests == 2
    assert director.directed(_config("key-2"))
    assert factory.calls == 2 and second.requests == 1


@TASKS
def test_a_route_that_fails_again_rests_again(task: Any) -> None:
    clock = _Clock()
    factory = _Factory(None)
    director = task(factory, clock)

    for _ in range(3):
        assert director.directed(_config()) is False
        clock.now += ADAPTER_RETRY_SEC / 2
    # 100 (built), 115 (resting), 130 (tried again): two builds in 45 s, not one per request.
    assert factory.calls == 2


def test_without_a_model_no_prompt_is_made_and_no_request_is_sent() -> None:
    requests = DirectorRequests(
        name="stage_cues", feature="stage_cues", call_event="stage_cues.call", timeout=1.0, adapter_factory=_Factory(None)
    )

    answer = requests.ask(_config(), lambda: pytest.fail("prompts are made only for a request that is sent"))

    assert answer.outcome == NO_MODEL and answer.sent is False and answer.text == ""
