"""Which plugin tool arguments name local paths, and how a call runs on them."""

from __future__ import annotations

from pathlib import Path

import pytest

from core.agent.permissions.plugin_tool_paths import (
    PluginPath,
    path_words,
    pin_plugin_paths,
    plugin_tool_paths,
)


def test_argument_names_are_split_into_words():
    assert path_words("filePath") == {"file", "path"}
    assert path_words("output_dir") == {"output", "dir"}
    assert path_words("source-folder") == {"source", "folder"}
    assert path_words("profile") == {"profile"}  # Not "file".


def test_declared_arguments_are_paths_whatever_they_hold():
    found = plugin_tool_paths({"source": "notes.txt", "other": "notes.txt"}, {"source"})
    assert found == (PluginPath("source", "notes.txt"),)


@pytest.mark.parametrize(
    "value",
    ["C:\\Users\\me\\a.txt", "d:/data", "\\\\server\\share\\a.txt", "~", "~/notes", "~\\notes"],
)
def test_values_that_can_only_be_local_paths_are_paths_whatever_the_name(value):
    assert plugin_tool_paths({"query": f"  {value} "}) == (PluginPath("query", value),)


def test_a_file_url_names_its_local_file_and_is_passed_on():
    target = Path.cwd() / "a b.txt"
    (found,) = plugin_tool_paths({"url": target.as_uri()})
    assert Path(found.raw) == target and not found.pin and not found.guessed
    (local,) = plugin_tool_paths({"url": target.as_uri().replace("file://", "file://localhost")})
    assert Path(local.raw) == target
    # Another host's file cannot be checked: an empty path is refused by the host.
    assert plugin_tool_paths({"url": "file://server/share/a.txt"}) == (
        PluginPath("url", "", pin=False),
    )


def test_a_path_word_marks_rooted_and_relative_values():
    found = plugin_tool_paths(
        {"file_path": "/etc/passwd", "folder": "\\Windows", "dir": "notes/a", "filename": "a.txt"}
    )
    assert found == (
        PluginPath("file_path", "/etc/passwd"),
        PluginPath("folder", "\\Windows"),
        PluginPath("dir", "notes/a", guessed=True),
        PluginPath("filename", "a.txt", guessed=True),
    )


@pytest.mark.parametrize(
    "arguments",
    [
        {"query": "/etc/passwd"},  # A POSIX path without a path word: not recognized.
        {"query": "wiki", "file_type": "pdf"},  # "file_type" has a path word, "pdf" is guessed.
        {"url": "https://example.com/C:/x"},
        {"file_path": "https://example.com/a.txt"},
        {"file_path": "//cdn.example.com/a.js"},
        {"path": ""},
        {"path": "   "},
        {"path": None, "count": 3, "flag": True},
    ],
)
def test_other_values_are_not_certain_paths(arguments):
    assert all(path.guessed for path in plugin_tool_paths(arguments))


def test_only_guessed_values_with_a_path_word_are_listed():
    assert plugin_tool_paths({"query": "/etc/passwd", "url": "https://x"}) == ()
    assert plugin_tool_paths({"file_type": "pdf"}) == (PluginPath("file_type", "pdf", guessed=True),)


def test_pinning_replaces_checked_paths_and_keeps_everything_else():
    call = {
        "operation": "plugins.tools.invoke",
        "params": {"plugin_id": "p", "tool_name": "t"},
        "body": {"arguments": {"a": "x", "b": "y", "c": "file:///z", "d": 1}},
    }
    paths = (PluginPath("a", "x"), PluginPath("b", "y", guessed=True), PluginPath("c", "/z", pin=False))
    pinned = pin_plugin_paths(call, paths, ["/real/x", None, "/real/z"])
    assert pinned["body"]["arguments"] == {"a": "/real/x", "b": "y", "c": "file:///z", "d": 1}
    assert pinned["params"] == call["params"]
    assert call["body"]["arguments"]["a"] == "x"  # The original call is unchanged.
    with pytest.raises(ValueError):
        pin_plugin_paths(call, paths, ["/real/x"])
