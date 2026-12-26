"""Installed programs are found in other people's folders too, and only there."""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from core.agent import external_agents, program_search

SUFFIX = ".exe" if os.name == "nt" else ""


def program(folder: Path, name: str, suffix: str = SUFFIX) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    file = folder / f"{name}{suffix}"
    file.write_text("", encoding="utf-8")
    file.chmod(0o755)
    return file.resolve()


@pytest.fixture(autouse=True)
def empty_computer(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """No program installed, and a home folder of its own."""
    monkeypatch.setattr(program_search, "_stored_path", list)
    monkeypatch.setattr(program_search, "_OTHER_FOLDERS", ("~/.local/bin", "$PNPM_HOME"))
    for name in ("PATH", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ProgramFiles", "ProgramData"):
        monkeypatch.setenv(name, str(tmp_path / name))
    for name in ("PNPM_HOME", "BUN_INSTALL", "VOLTA_HOME", "NVM_SYMLINK", "SCOOP", "NPM_CONFIG_PREFIX"):
        monkeypatch.delenv(name, raising=False)


def test_a_folder_added_while_running_is_searched(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    file = program(tmp_path / "other drive" / "tools", "codex")
    assert external_agents.find_external_agent("codex") is None
    monkeypatch.setattr(program_search, "_stored_path", lambda: [f'"{file.parent}"'])
    assert external_agents.find_external_agent("codex") == file
    assert str(file.parent) in external_agents.agent_environment()["PATH"].split(os.pathsep)


def test_the_own_search_path_comes_first(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    first, second = program(tmp_path / "PATH", "codex"), program(tmp_path / "later", "codex")
    monkeypatch.setattr(program_search, "_stored_path", lambda: [str(second.parent), str(first.parent)])
    assert external_agents.find_external_agent("codex") == first
    assert program_search.search_path() == [str(tmp_path / "PATH"), str(tmp_path / "later")]


def test_package_manager_folders_need_no_path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PNPM_HOME", str(tmp_path / "pnpm"))
    file = program(tmp_path / "pnpm", "claude", ".cmd" if os.name == "nt" else "")
    assert external_agents.find_external_agent("claude") == file


@pytest.mark.skipif(os.name != "nt", reason="Windows folders")
@pytest.mark.parametrize(
    ("kind", "folder", "name"),
    [
        ("claude", "USERPROFILE/.local/bin", "claude.exe"),
        ("codex", "LOCALAPPDATA/Programs/OpenAI/Codex/bin", "codex.exe"),
        ("antigravity", "LOCALAPPDATA/agy/bin", "agy.exe"),
        ("cursor", "LOCALAPPDATA/cursor-agent", "cursor-agent.cmd"),
        ("dsh", "APPDATA/npm", "dsh.cmd"),
        ("codex", "USERPROFILE/scoop/shims", "codex.exe"),
        ("claude", "LOCALAPPDATA/Microsoft/WinGet/Links", "claude.exe"),
    ],
)
def test_usual_windows_folders(tmp_path: Path, kind: str, folder: str, name: str) -> None:
    file = program(tmp_path / folder, name, "")
    assert external_agents.find_external_agent(kind) == file


def test_the_current_folder_is_never_searched(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    program(tmp_path / "downloads", "codex")
    monkeypatch.chdir(tmp_path / "downloads")
    monkeypatch.setenv("PATH", os.pathsep.join((".", "", "downloads", "$NOWHERE")))
    assert external_agents.find_external_agent("codex") is None
    assert program_search.search_path() == []


def test_unknown_programs_are_not_found() -> None:
    assert external_agents.find_external_agent("calc") is None


@pytest.mark.skipif(os.name != "nt", reason="reads the Windows registry")
def test_reads_the_search_path_windows_has_stored(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.undo()
    assert any("system32" in folder.lower() for folder in program_search._stored_path())
