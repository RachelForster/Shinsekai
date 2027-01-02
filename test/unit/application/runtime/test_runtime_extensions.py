"""Unit tests for typed ``RuntimeSlot`` and ``RuntimeExtensions`` on ``AppRuntime``."""

from __future__ import annotations

from dataclasses import replace
from types import SimpleNamespace
import pytest

from application.runtime.context import AppRuntime
from application.runtime.extensions import RuntimeExtensions, RuntimeSlot

pytestmark = pytest.mark.unit


def _make_runtime() -> AppRuntime:
    return AppRuntime(
        config=SimpleNamespace(),
        ui_update_manager=SimpleNamespace(),
        llm_manager=SimpleNamespace(),
        tts_manager=None,
        t2i_manager=None,
        bgm_list=[],
        user_input_queue=SimpleNamespace(),
        dialog_queue=SimpleNamespace(),
        presentation_queue=SimpleNamespace(),
        text_processor=SimpleNamespace(),
        opencc=SimpleNamespace(),
    )


def test_custom_slot_stores_capability_state_without_modifying_app_runtime() -> None:
    runtime = _make_runtime()
    slot: RuntimeSlot[dict[str, int]] = RuntimeSlot("custom.counter")

    assert slot.get(runtime) is None
    assert slot not in runtime.extensions

    payload = {"turns": 3}
    slot.set(runtime, payload)
    assert slot.get(runtime) is payload
    assert slot in runtime.extensions
    assert "custom.counter" in runtime.extensions
    assert runtime.extensions.keys() == ("custom.counter",)

    assert slot.clear(runtime, only_if={"turns": 3}) is False
    assert slot.get(runtime) is payload

    assert slot.clear(runtime, only_if=payload) is True
    assert slot.get(runtime) is None
    assert len(runtime.extensions) == 0


def test_get_or_set_populates_slot_once() -> None:
    runtime = _make_runtime()
    slot: RuntimeSlot[list[str]] = RuntimeSlot("custom.items")
    calls = 0

    def _factory() -> list[str]:
        nonlocal calls
        calls += 1
        return ["a"]

    first = slot.get_or_set(runtime, _factory)
    second = slot.get_or_set(runtime, _factory)
    assert first is second
    assert calls == 1


def test_dataclasses_replace_shares_runtime_extensions_with_scoped_view() -> None:
    runtime = _make_runtime()
    slot: RuntimeSlot[str] = RuntimeSlot("custom.scope")
    slot.set(runtime, "initial")

    scoped = replace(runtime, presentation_queue=SimpleNamespace())
    assert slot.get(scoped) == "initial"

    slot.set(scoped, "updated")
    assert slot.get(runtime) == "updated"


def test_legacy_properties_stay_synced_with_extensions_and_mock_runtimes() -> None:
    runtime = _make_runtime()
    slot: RuntimeSlot[object] = RuntimeSlot("character_state", legacy_attr="character_state")
    keeper = object()

    runtime.character_state = keeper
    assert slot.get(runtime) is keeper
    assert "character_state" in runtime.extensions

    other = object()
    slot.set(runtime, other)
    assert runtime.character_state is other

    slot.clear(runtime, only_if=other)
    assert runtime.character_state is None

    mock_rt = SimpleNamespace()
    slot.set(mock_rt, keeper)
    assert mock_rt.character_state is keeper
    assert slot.get(mock_rt) is keeper
    assert slot.clear(mock_rt, only_if=keeper) is True
    assert mock_rt.character_state is None


def test_runtime_slot_rejects_empty_name() -> None:
    with pytest.raises(ValueError, match="must not be empty"):
        RuntimeSlot("   ")

    ext = RuntimeExtensions()
    assert ext.snapshot() == {}
