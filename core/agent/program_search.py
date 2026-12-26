"""Finding an installed command-line program wherever the user has put it."""

from __future__ import annotations

import os
from collections.abc import Iterator, Sequence
from pathlib import Path

_WINDOWS = os.name == "nt"
_SUFFIXES = (".exe", ".cmd") if _WINDOWS else ("",)

# Where installers and package managers put programs even when nobody added the folder to PATH.
_WINDOWS_FOLDERS = (
    "~/.local/bin", "$NPM_CONFIG_PREFIX", "$APPDATA/npm", "$PNPM_HOME", "$LOCALAPPDATA/pnpm",
    "$LOCALAPPDATA/Yarn/bin", "$BUN_INSTALL/bin", "~/.bun/bin", "$VOLTA_HOME/bin", "$LOCALAPPDATA/Volta/bin",
    "$NVM_SYMLINK", "$SCOOP/shims", "~/scoop/shims", "$LOCALAPPDATA/Microsoft/WinGet/Links",
    "$ProgramFiles/WinGet/Links", "$ProgramData/chocolatey/bin", "$LOCALAPPDATA/Microsoft/WindowsApps",
    "$ProgramFiles/nodejs",
)  # fmt: skip
_OTHER_FOLDERS = (
    "~/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin",
    "$NPM_CONFIG_PREFIX/bin", "~/.npm-global/bin", "$PNPM_HOME", "~/.local/share/pnpm", "~/Library/pnpm",
    "~/.yarn/bin", "~/.bun/bin", "~/.volta/bin",
)  # fmt: skip


def _stored_path() -> list[str]:
    """Windows' search path as it is now; a running program only has the one from its own start."""
    if not _WINDOWS:
        return []
    import winreg

    places = (
        (winreg.HKEY_CURRENT_USER, "Environment"),
        (winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
    )
    folders: list[str] = []
    for root, name in places:
        try:
            with winreg.OpenKey(root, name) as key:
                folders += str(winreg.QueryValueEx(key, "Path")[0]).split(os.pathsep)
        except OSError:
            continue
    return folders


def _absolute(folders: Sequence[str]) -> Iterator[str]:
    """Full paths only: an entry like ``.`` or an unset variable would mean the current folder."""
    for folder in folders:
        expanded = os.path.expanduser(os.path.expandvars(folder.strip().strip('"')))
        if os.path.isabs(expanded) and not expanded.startswith("$"):
            yield os.path.normpath(expanded)


def search_path() -> list[str]:
    """The folders of PATH, followed by those added since this program started."""
    folders: dict[str, str] = {}
    for folder in _absolute([*os.environ.get("PATH", "").split(os.pathsep), *_stored_path()]):
        folders.setdefault(os.path.normcase(folder), folder)
    return list(folders.values())


def find_program(command: str, folders: Sequence[str] = ()) -> Path | None:
    """``command`` on PATH, in ``folders``, or where package managers install programs.

    Never the current folder, unlike Windows' own search: a file lying next to a
    downloaded program must not run in place of the installed one.
    """
    usual = _WINDOWS_FOLDERS if _WINDOWS else _OTHER_FOLDERS
    for folder in (*search_path(), *_absolute([*folders, *usual])):
        for suffix in _SUFFIXES:
            file = os.path.join(folder, command + suffix)
            if os.path.isfile(file) and os.access(file, os.X_OK):
                return Path(file).resolve()
    return None


__all__ = ["find_program", "search_path"]
