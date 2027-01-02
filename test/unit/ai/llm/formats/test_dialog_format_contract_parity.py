"""Cross-format contract parity & speculative propagation guards for json_v1, xml_v1, and renpy_v1."""

from __future__ import annotations

import json
from pathlib import Path
import threading
from types import SimpleNamespace
from typing import Any

import pytest

from ai.llm.formats import resolve_dialog_format
from ai.llm.speculative_dialog import run_speculative_dialog_generation
from application.novel_theater.turn_delivery import execute_direct_beat_generation
from application.novel_theater.turn_runner import NovelTheaterTurnRunner
from application.session_behavior.prefetch import SpeculativePrefetchCoordinator
from core.document import ChapterEntry, DocumentChunk
from core.messaging.dialog_output import (
    has_valid_dialog_output,
    parse_and_validate_dialog_output,
)
from sdk.messages import LLMDialogMessage

REPO_ROOT = Path(__file__).resolve().parents[5]
GOLDEN_PATH = REPO_ROOT / "test" / "fixtures" / "dialog_format_golden.json"
GOLDEN = json.loads(GOLDEN_PATH.read_text(encoding="utf-8"))
FORMAT_IDS = ("json_v1", "xml_v1", "renpy_v1")


class _SequenceAdapter:
    def __init__(self, responses: list[str]) -> None:
        self._responses = list(responses)
        self.calls: list[list[dict[str, Any]]] = []

    def chat(self, messages: list[dict[str, Any]], stream: bool = False, **kwargs: Any) -> str:
        del stream, kwargs
        self.calls.append(list(messages))
        return self._responses.pop(0)


@pytest.mark.parametrize("format_id", FORMAT_IDS)
def test_golden_roundtrip_preserves_delivery_fields(format_id: str) -> None:
    fmt = resolve_dialog_format(format_id)
    source = [LLMDialogMessage.model_validate(item) for item in GOLDEN["roundtrip_items"]]

    serialized = fmt.serialize(source)
    assert isinstance(serialized, str) and serialized.strip()
    reparsed = fmt.parse_complete(serialized)
    assert len(reparsed) == len(source)

    for original, parsed in zip(source, reparsed):
        assert parsed.name.upper() == original.name.upper()
        assert parsed.text == original.text
        assert str(parsed.asset_id) == str(original.asset_id)
        assert parsed.vibe == original.vibe
        assert parsed.translate == original.translate
        assert parsed.effect == original.effect
        assert parsed.outfit == original.outfit
        assert parsed.transition == original.transition
        assert parsed.motion == original.motion
        assert parsed.voice_instruct == original.voice_instruct


@pytest.mark.parametrize(
    "case",
    GOLDEN["validation_cases"],
    ids=[case["id"] for case in GOLDEN["validation_cases"]],
)
@pytest.mark.parametrize("format_id", FORMAT_IDS)
def test_validation_contract_parity_across_formats(
    case: dict[str, Any],
    format_id: str,
) -> None:
    payload = case["payloads"][format_id]
    bound = set(case["bound_speakers"]) if case["bound_speakers"] is not None else None
    speaker_requires_media = (lambda name: name in bound) if bound is not None else None

    actual_valid = has_valid_dialog_output(
        payload,
        media_selection_mode=case["media_selection_mode"],
        speaker_requires_media=speaker_requires_media,
        format_id=format_id,
    )
    assert actual_valid is case["expected_valid"], (
        f"{case['id']} mismatch for {format_id}: {payload!r}"
    )

    ok, parsed_items = parse_and_validate_dialog_output(
        payload,
        media_selection_mode=case["media_selection_mode"],
        speaker_requires_media=speaker_requires_media,
        format_id=format_id,
    )
    assert ok is case["expected_valid"]
    if case["expected_valid"]:
        assert parsed_items and "speech" in parsed_items[0]
    else:
        assert parsed_items == []


@pytest.mark.parametrize(
    ("format_id", "malformed", "repaired"),
    [
        (
            "xml_v1",
            "Oops plain text without xml tags",
            '<say char="Alice" sprite="01" voice_instruct="softly">Hello!</say>',
        ),
        (
            "renpy_v1",
            'Alice "Missing sprite for bound speaker"',
            'Alice [sprite="01", voice_instruct="softly"] "Hello!"',
        ),
    ],
)
def test_speculative_dialog_repairs_and_parses_non_json_formats(
    format_id: str,
    malformed: str,
    repaired: str,
) -> None:
    direct_adapter = _SequenceAdapter([repaired])
    direct = run_speculative_dialog_generation(
        adapter=direct_adapter,
        messages=[{"role": "user", "content": "Next beat"}],
        speaker_requires_media=lambda name: name == "Alice",
        bound_speakers=("Alice",),
        output_format_id=format_id,
        locale="en",
    )
    assert direct.error is None
    assert len(direct.dialogs) == 1
    assert direct.dialogs[0]["character_name"] == "Alice"
    assert direct.dialogs[0]["speech"] == "Hello!"
    assert direct.dialogs[0]["voice_instruct"] == "softly"

    repaired_adapter = _SequenceAdapter([malformed, repaired])
    recovered = run_speculative_dialog_generation(
        adapter=repaired_adapter,
        messages=[{"role": "user", "content": "Next beat"}],
        speaker_requires_media=lambda name: name == "Alice",
        bound_speakers=("Alice",),
        output_format_id=format_id,
        locale="en",
    )
    assert len(repaired_adapter.calls) == 2
    assert recovered.error is None
    assert len(recovered.dialogs) == 1
    assert recovered.dialogs[0]["voice_instruct"] == "softly"


def test_novel_theater_runner_and_direct_beat_propagate_output_format() -> None:
    xml_reply = '<say char="Alice" sprite="01">From turn runner</say>'
    renpy_reply = 'Alice [sprite="01"] "From prefetch"'
    chunk = DocumentChunk(
        chunk_id="c1",
        index=0,
        chapter_index=0,
        text="Body",
        lookahead="",
        char_start=0,
        char_end=4,
    )
    chapter = ChapterEntry(index=0, title="Ch 1", char_start=0, char_end=4)

    coordinator = SpeculativePrefetchCoordinator(
        create_prefetch_adapter=lambda: _SequenceAdapter([renpy_reply]),
        locale_provider=lambda: "en",
    )
    try:
        llm_manager = SimpleNamespace(
            output_format="renpy_v1",
            generation_config={},
            get_messages=lambda: [{"role": "system", "content": "sys"}],
        )
        runner = NovelTheaterTurnRunner(
            chunks=[chunk],
            chapters=[chapter],
            toc_entries=[],
            prefetch=coordinator,
            create_adapter=lambda: _SequenceAdapter([xml_reply]),
            llm_manager=llm_manager,
            dialog_queue=None,
            media_selection_mode="indexed",
            locale_provider=lambda: "en",
        )
        runner.ensure_prefetched(
            branch_id="main",
            chunk_index=0,
            state_version=0,
            state_snapshot={"phase": "playing", "cast": []},
        )
        hit = runner.try_consume_prefetched(
            branch_id="main",
            chunk_index=0,
            state_version=0,
            wait_timeout=5.0,
        )
        assert hit is not None
        res, _prompt, _msgs, _turn_id = hit
        assert res.dialogs[0]["speech"] == "From prefetch"

        llm_manager.output_format = "xml_v1"
        direct_res, _direct_msgs, _direct_tid = execute_direct_beat_generation(
            prompt="Chunk 1",
            payload_messages=[{"role": "user", "content": "Chunk 1"}],
            state_snapshot={"phase": "playing", "cast": []},
            llm_manager=llm_manager,
            create_adapter=lambda: _SequenceAdapter([xml_reply]),
            opencc_provider=lambda: None,
            cancel_event=threading.Event(),
            media_selection_mode="indexed",
            locale_provider=lambda: "en",
        )
        assert direct_res.error is None
        assert direct_res.dialogs[0]["speech"] == "From turn runner"
        runner.shutdown()
    finally:
        coordinator.shutdown()
