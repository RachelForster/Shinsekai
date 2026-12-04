"""Unit tests for trusted bundled runtime provenance and portable fallback."""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from application.perception import server_launcher
from config.perception import default_perception_python_path


def test_portable_relocated_bundled_runtime_falls_back_while_untrusted_paths_preserved(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    rel_py = Path("runtime/python.exe") if os.name == "nt" else Path("runtime/bin/python3")
    new_root = tmp_path / "Shinsekai-Portable-v2.7.0-win-x64"
    new_py = new_root / rel_py
    new_py.parent.mkdir(parents=True, exist_ok=True)
    new_py.write_bytes(b"fake-python")

    work_dir = tmp_path / "work"
    work_dir.mkdir()
    monkeypatch.chdir(work_dir)
    monkeypatch.setenv("SHINSEKAI_PERCEPTION_PYTHON", "")
    monkeypatch.setenv("SHINSEKAI_APP_ROOT", "")
    monkeypatch.setenv("SHINSEKAI_PROJECT_ROOT", str(work_dir))

    # Relocated portable folders and canonical bundled layout under trusted app_root fall back cleanly.
    stale_moved = rf"D:\Downloads\Shinsekai-Portable-v2.7.0-win-x64\{rel_py.as_posix()}"
    stale_prev_ver = rf"D:\Downloads\Shinsekai-Portable-v2.6.0-win-x64\{rel_py.as_posix()}"
    missing_in_current_app = str(
        new_root / "runtime" / ("python3.exe" if os.name == "nt" else "python3")
    )
    for candidate in (stale_moved, stale_prev_ver, missing_in_current_app):
        resolved_default = default_perception_python_path(
            candidate,
            project_root=work_dir,
            app_root=new_root,
        )
        resolved_discovered = server_launcher.discover_perception_python(
            candidate,
            project_root=work_dir,
            app_root=new_root,
        )
        assert Path(resolved_default).resolve() == new_py.resolve()
        assert Path(resolved_discovered).resolve() == new_py.resolve()

    # External virtualenvs (including cwd/SHINSEKAI_PROJECT_ROOT and Scripts/ under any root) must never fall back.
    untrusted_paths = (
        str(work_dir / "runtime" / "Scripts" / "python.exe"),
        str(work_dir / "runtime" / "python.exe"),
        str(new_root / "runtime" / "Scripts" / "python.exe"),
        r"C:\work\runtime\Scripts\python.exe",
        r"C:\work\runtime\python.exe",
        "/home/dev/runtime/bin/python3",
        str(tmp_path / "custom-venv" / ("python.exe" if os.name == "nt" else "python")),
    )
    for external_path in untrusted_paths:
        assert (
            default_perception_python_path(
                external_path,
                project_root=work_dir,
                app_root=new_root,
            )
            == external_path
        )
        with pytest.raises(ValueError, match="指定的 Python 路径不存在"):
            server_launcher.discover_perception_python(
                external_path,
                project_root=work_dir,
                app_root=new_root,
            )
