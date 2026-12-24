from __future__ import annotations

import pytest

from core.knowledge.lorebook import (
    extract_lorebook_from_payload,
    format_lorebook_entry,
    is_lorebook_payload,
    parse_lorebook_payload,
    substitute_card_macros,
)


def test_substitute_card_macros_is_case_insensitive():
    text = "{{char}} meets <CHAR> and <Bot> in the library."
    assert substitute_card_macros(text, char_name="Seraphina") == (
        "Seraphina meets Seraphina and Seraphina in the library."
    )
    assert substitute_card_macros("plain text", char_name="") == "plain text"


def test_world_info_dict_entries_and_skipping_rules():
    payload = {
        "name": "Eldoria",
        "entries": {
            "2": {
                "uid": 2,
                "key": ["  Crystal Spire ", "spire", ""],
                "keysecondary": "tower, magic, Tower",
                "comment": "Tower of Eldoria",
                "content": "The {{char}} guards the spire.",
                "disable": False,
                "order": 20,
            },
            "0": {
                "uid": 0,
                "key": ["Disabled"],
                "content": "Should not import",
                "disable": True,
            },
            "1": {
                "uid": 1,
                "key": ["Empty"],
                "content": "   \n ",
                "disable": False,
            },
        },
    }
    assert is_lorebook_payload(payload) is True
    book = parse_lorebook_payload(payload)
    assert book.name == "Eldoria"
    assert book.skipped_disabled == 1
    assert book.skipped_empty == 1
    assert len(book.entries) == 1
    entry = book.entries[0]
    assert entry.keys == ("Crystal Spire", "spire")
    assert entry.secondary_keys == ("tower", "magic")
    assert entry.insertion_order == 20
    formatted = format_lorebook_entry(entry, char_name="Seraphina")
    assert formatted == "[Tower of Eldoria] (Crystal Spire, spire, tower, magic)\nThe Seraphina guards the spire."


def test_ccv3_lorebook_wrapper_and_card_embedded_book():
    wrapped = {
        "spec": "lorebook_v3",
        "data": {
            "name": "Velvet City",
            "entries": [
                {
                    "id": "e1",
                    "keys": ["Neon Dock", "Dock"],
                    "secondary_keys": ["harbor"],
                    "name": "Harbor Entry",
                    "content": "Ships dock at midnight.",
                    "enabled": True,
                    "insertion_order": 5,
                },
                {
                    "id": "e2",
                    "keys": ["Off"],
                    "content": "Disabled in v3",
                    "enabled": False,
                },
            ],
        },
    }
    assert is_lorebook_payload(wrapped) is True
    parsed = extract_lorebook_from_payload(wrapped)
    assert parsed is not None
    assert parsed.name == "Velvet City"
    assert parsed.skipped_disabled == 1
    assert [format_lorebook_entry(e) for e in parsed.entries] == [
        "[Harbor Entry] (Neon Dock, Dock, harbor)\nShips dock at midnight."
    ]

    card_with_book = {
        "spec": "chara_card_v2",
        "spec_version": "2.0",
        "data": {
            "name": "Seraphina",
            "description": "Librarian",
            "character_book": {
                "name": "Eldoria Archive",
                "entries": [
                    {"keys": ["Archive"], "content": "Ancient scrolls rest here.", "enabled": True}
                ],
            },
        },
    }
    assert is_lorebook_payload(card_with_book) is False
    extracted = extract_lorebook_from_payload(card_with_book)
    assert extracted is not None
    assert extracted.name == "Eldoria Archive"
    assert len(extracted.entries) == 1


def test_non_lorebook_payloads_rejected():
    chat_history = {
        "messages": [{"role": "user", "content": "hello", "key": ["x"]}],
        "entries": [{"key": ["k"], "content": "c"}],
    }
    assert is_lorebook_payload(chat_history) is False
    assert extract_lorebook_from_payload([{"role": "user", "content": "hi"}]) is None
    assert extract_lorebook_from_payload({"messages": []}) is None
    with pytest.raises(ValueError, match="JSON object"):
        parse_lorebook_payload(["not-a-dict"])
