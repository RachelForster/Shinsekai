"""Which app operation arguments name local paths, and pinning them to checked paths."""

from __future__ import annotations

import pytest

from application.characters.voice.pipeline.source_acquisition import _has_uri_scheme
from core.agent.permissions.host_tool_paths import (
    HOST_TOOL_PATHS,
    is_local_source,
    named_paths,
    pin_paths,
)
from core.agent.permissions.tool_effect_declarations import HOST_TOOL_EFFECTS
from frontend_bridge_core.transport.agent_http_tools import READ_APIS, WRITE_APIS

READ, WRITE = "shinsekai.bridge.read", "shinsekai.bridge.write"


def _raw(tool, operation, body):
    paths = named_paths(tool, {"operation": operation, "body": body})
    return None if paths is None else [(path.raw, path.index) for path in paths]


def test_every_declared_operation_exists_and_has_effects():
    apis = {READ: READ_APIS, WRITE: WRITE_APIS}
    for tool, operation in HOST_TOOL_PATHS:
        assert operation in apis[tool]
        assert operation in HOST_TOOL_EFFECTS[tool].operations


def test_a_listing_names_its_folder_or_the_workspace():
    assert _raw(READ, "files.browse", {"path": "  C:/x  ", "showHidden": True}) == [("C:/x", None)]
    assert _raw(READ, "files.browse", {}) == [(".", None)]
    assert _raw(READ, "files.browse", {"path": ""}) == [(".", None)]
    assert _raw(READ, "files.browse", {"path": 7}) is None


def test_lists_keep_positions_and_skip_empty_entries():
    body = {"name": "Mika", "paths": ["/a.png", " ", "/b.png"]}
    assert _raw(WRITE, "characters.sprites.import", body) == [("/a.png", 0), ("/b.png", 2)]
    assert _raw(WRITE, "characters.sprites.import", {"paths": ["/a.png", {"x": 1}]}) is None
    assert _raw(WRITE, "characters.sprites.import", {"paths": {"x": "/a.png"}}) is None


def test_an_optional_reference_is_only_a_path_when_given():
    assert _raw(WRITE, "characters.sprites.render", {"name": "Mika"}) == []
    assert _raw(WRITE, "characters.sprites.render", {"referenceImage": False}) == []
    assert _raw(WRITE, "characters.sprites.render", {"referenceImage": "ref.png"}) == [("ref.png", None)]
    # Planning only notes that a reference exists; it reads nothing.
    assert _raw(WRITE, "characters.sprites.plan", {"referenceImage": "ref.png"}) == []


def test_voice_sources_name_only_local_files():
    sources = ["https://example.com/v.ogg", "bilisearch1:Mika", "ytsearch:Mika", "D:/voices", "clip.wav"]
    assert _raw(WRITE, "characters.voice.prepare", {"sources": sources}) == [("D:/voices", 3), ("clip.wav", 4)]
    assert _raw(WRITE, "characters.voice.prepare", {"sources": "clip.wav"}) == [("clip.wav", None)]
    assert _raw(WRITE, "characters.voice.prepare", {"query": "Mika"}) == []


@pytest.mark.parametrize(
    "value",
    ["https://a/b.ogg", "http://a", "file:///C:/x.wav", "bilisearch1:x", "ytsearch5:x", "C:\\v.wav", "/v", "v.wav"],
)
def test_voice_source_kinds_match_the_voice_pipeline(value):
    pipeline_local = not value.startswith(("bilisearch", "ytsearch")) and not _has_uri_scheme(value)
    assert is_local_source(value) is pipeline_local


def test_other_calls_name_no_path():
    assert named_paths(READ, {"operation": "logs.read", "body": {"path": "logs/a.jsonl"}}) == ()
    assert named_paths(WRITE, {"operation": "characters.save", "body": {"character": {}}}) == ()
    assert named_paths("other.tool", {"operation": "files.browse"}) == ()
    assert named_paths(READ, None) == ()


def test_pinning_replaces_only_the_named_paths():
    arguments = {
        "operation": "characters.voice.prepare",
        "body": {"name": "Mika", "sources": ["https://a/v.ogg", "clip.wav"]},
    }
    paths = named_paths(WRITE, arguments)
    pinned = pin_paths(arguments, paths, ["/real/clip.wav"])
    assert pinned == {
        "operation": "characters.voice.prepare",
        "body": {"name": "Mika", "sources": ["https://a/v.ogg", "/real/clip.wav"]},
    }
    assert arguments["body"]["sources"][1] == "clip.wav"  # The original call is unchanged.
    listing = {"operation": "files.browse", "body": {}}
    assert pin_paths(listing, named_paths(READ, listing), ["/ws"]) == {
        "operation": "files.browse",
        "body": {"path": "/ws"},
    }
    with pytest.raises(ValueError):
        pin_paths(listing, named_paths(READ, listing), [])
