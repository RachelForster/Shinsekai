"""A plugin tool can declare which of its parameters take local paths (``@tool(paths=...)``).

The declaration is an optional, backward-compatible addition: tools without it
register exactly as before, and registered entries keep their five fields.
"""

from __future__ import annotations

import pytest

from ai.tools.tool_manager import ToolManager
from sdk import tool_registry
from sdk.tool_registry import declare_tool_paths, declared_tool_paths, tool


@pytest.fixture(autouse=True)
def isolated_registry(monkeypatch):
    monkeypatch.setattr(tool_registry, "_Entries", [])
    monkeypatch.setattr(tool_registry, "_Paths", {})
    monkeypatch.setattr(ToolManager, "_instance", None)  # Restored after the test.


def test_a_tool_declares_its_path_parameters():
    @tool(name="read_note", paths=("file_path", " folder "))
    def read_note(file_path: str, folder: str = "", query: str = ""):
        return file_path

    @tool(paths="target")
    def copy_note(target: str):
        return target

    assert declared_tool_paths(read_note) == {"file_path", "folder"}
    assert declared_tool_paths(copy_note) == {"target"}


def test_tools_without_a_declaration_register_as_before():
    @tool
    def plain(query: str):
        return query

    class Unhashable:
        __hash__ = None

        def __call__(self, query: str):
            return query

    callable_object = Unhashable()
    tool(callable_object, name="unhashable")  # Still accepted without ``paths``.
    assert declared_tool_paths(plain) == frozenset()
    assert declared_tool_paths(callable_object) == frozenset()
    entries = list(tool_registry.iter_registered_tools())
    assert [len(entry) for entry in entries] == [5, 5]
    assert entries[0] == (plain, None, None, "default", "low")


def test_declarations_add_up_and_ignore_blank_names():
    def lookup(path: str, other: str):
        return path

    declare_tool_paths(lookup, ["path", "", "  "])
    declare_tool_paths(lookup, "other")
    assert declared_tool_paths(lookup) == {"path", "other"}


def test_the_tool_manager_keeps_only_declared_parameters_of_the_function():
    @tool(name="read_note", paths=("file_path", "not_a_parameter"))
    def read_note(file_path: str, query: str = ""):
        return file_path

    def plain(path: str):
        return path

    manager = ToolManager()
    tool_registry.apply_registered_tools(manager)
    manager.register_function(plain, name="plain")
    assert manager.get_tool_paths("read_note") == {"file_path"}
    assert manager.get_tool_paths("plain") == frozenset()  # Not declared: nothing assumed.
    assert manager.get_tool_paths("missing") == frozenset()
    manager.unregister_function("read_note")
    assert manager.get_tool_paths("read_note") == frozenset()


def test_imperative_registration_can_declare_paths_first():
    def open_folder(directory: str):
        return directory

    declare_tool_paths(open_folder, ("directory",))
    manager = ToolManager()
    manager.register_function(open_folder, name="open_folder")
    assert manager.get_tool_paths("open_folder") == {"directory"}
