from __future__ import annotations

from core.messaging.dialog_reconciliation import reconcile_dialog_repair
from sdk.messages import LLMDialogMessage


def _dialog(
    speech: str,
    *,
    name: str = "Alice",
    sprite: str | int | None = "0",
) -> LLMDialogMessage:
    return LLMDialogMessage(character_name=name, speech=speech, sprite=sprite)


def test_exact_repair_appends_nothing() -> None:
    streamed = [_dialog("First"), _dialog("Second", name="Bob", sprite="1")]
    repaired = [_dialog("First"), _dialog("Second", name="Bob", sprite="1")]

    result = reconcile_dialog_repair(streamed, repaired)

    assert result.prefix_matched is True
    assert result.messages_to_append == ()


def test_empty_stream_appends_entire_repair() -> None:
    repaired = [_dialog("First"), _dialog("Second", name="Bob", sprite="1")]

    result = reconcile_dialog_repair([], repaired)

    assert result.prefix_matched is True
    assert result.messages_to_append == tuple(repaired)


def test_prefix_stream_appends_only_repaired_suffix() -> None:
    first = _dialog("First")
    second = _dialog("Second", name="Bob", sprite="1")

    result = reconcile_dialog_repair([first], [first, second])

    assert result.prefix_matched is True
    assert result.messages_to_append == (second,)


def test_intentional_duplicate_in_repaired_suffix_is_preserved() -> None:
    streamed = _dialog("Again")
    repaired_prefix = _dialog("Again")
    repaired_duplicate = _dialog("Again")

    result = reconcile_dialog_repair(
        [streamed],
        [repaired_prefix, repaired_duplicate],
    )

    assert result.prefix_matched is True
    assert result.messages_to_append == (repaired_duplicate,)


def test_non_prefix_repair_appends_nothing() -> None:
    first = _dialog("First")
    missing = _dialog("Missing", name="Bob", sprite="1")
    last = _dialog("Last", name="Carol", sprite="2")

    result = reconcile_dialog_repair(
        [first, last],
        [first, missing, last],
    )

    assert result.prefix_matched is False
    assert result.messages_to_append == ()


def test_numeric_and_string_asset_ids_match() -> None:
    streamed = _dialog("First", sprite=0)
    repaired_prefix = _dialog("First", sprite="0")
    repaired_suffix = _dialog("Second", name="Bob", sprite="1")

    result = reconcile_dialog_repair(
        [streamed],
        [repaired_prefix, repaired_suffix],
    )

    assert result.prefix_matched is True
    assert result.messages_to_append == (repaired_suffix,)


def test_none_and_default_asset_ids_remain_distinct() -> None:
    streamed = _dialog("First", sprite=None)
    repaired = _dialog("First", sprite="-1")

    result = reconcile_dialog_repair([streamed], [repaired])

    assert result.prefix_matched is False
    assert result.messages_to_append == ()


def test_outfit_and_voice_instruct_changes_invalidate_prefix() -> None:
    base = LLMDialogMessage(
        character_name="Alice",
        sprite="0",
        speech="Ready?",
        outfit="school",
        voice_instruct="whisper gently",
    )
    outfit_changed = base.model_copy(update={"outfit": "casual"})
    voice_changed = base.model_copy(update={"voice_instruct": "cheerful"})

    outfit_result = reconcile_dialog_repair([base], [outfit_changed])
    voice_result = reconcile_dialog_repair([base], [voice_changed])

    assert outfit_result.prefix_matched is False
    assert outfit_result.messages_to_append == ()
    assert voice_result.prefix_matched is False
    assert voice_result.messages_to_append == ()


def test_delivery_key_covers_every_delivery_field_on_llm_dialog_message() -> None:
    from core.messaging.dialog_reconciliation import _dialog_delivery_key

    non_delivery_fields = {"dialog_id", "turn_id"}
    delivery_fields = set(LLMDialogMessage.model_fields) - non_delivery_fields

    baseline = LLMDialogMessage(
        character_name="Alice",
        speech="Hi",
        sprite="0",
        vibe="calm",
        translate="你好",
        effect="spark",
        outfit="school",
        transition="fade",
        motion="nod",
        voice_instruct="softly",
        voice_text="[soft]Hi",
        stage_note="waves",
    )
    baseline_key = _dialog_delivery_key(baseline)
    assert len(baseline_key) == len(delivery_fields)

    mutations: dict[str, object] = {
        "name": "Bob",
        "text": "Changed",
        "asset_id": "1",
        "vibe": "happy",
        "translate": "嗨",
        "effect": "flash",
        "stage_note": "bows",
        "outfit": "casual",
        "transition": "cut",
        "motion": "shake",
        "voice_instruct": "loudly",
        "voice_text": "[loud]Hi",
    }
    assert set(mutations) == delivery_fields
    for field_name, updated_value in mutations.items():
        mutated = baseline.model_copy(update={field_name: updated_value})
        assert _dialog_delivery_key(mutated) != baseline_key, (
            f"{field_name!r} is missing from _dialog_delivery_key"
        )
