from __future__ import annotations

from pathlib import Path

import pytest

from sdk.host.path_utils import (
    is_portable_relative_path,
    safe_child_path,
    safe_existing_dir_path,
    safe_existing_file_path,
    safe_filename,
    safe_project_path,
)


@pytest.mark.parametrize(
    "value",
    ["characters/ling.yaml", r"characters\ling.yaml", "./chapter-1.yaml"],
)
def test_portable_relative_path_accepts_cross_platform_children(value) -> None:
    assert is_portable_relative_path(value)


@pytest.mark.parametrize(
    "value",
    [
        "",
        "../outside.yaml",
        r"..\outside.yaml",
        "/outside.yaml",
        r"\outside.yaml",
        r"C:\outside.yaml",
        r"C:outside.yaml",
        r"\\server\share\outside.yaml",
    ],
)
def test_portable_relative_path_rejects_escape_and_root_forms(value) -> None:
    assert not is_portable_relative_path(value)


def test_safe_project_path_accepts_only_paths_inside_root(tmp_path):
    root = tmp_path / "project"
    root.mkdir()

    assert safe_project_path("data/item.json", root=root) == (
        root / "data" / "item.json"
    ).resolve(strict=False)
    assert safe_project_path(root / "data" / "item.json", root=root) == (
        root / "data" / "item.json"
    ).resolve(strict=False)

    with pytest.raises(PermissionError):
        safe_project_path("../project-copy/item.json", root=root)

    with pytest.raises(PermissionError):
        safe_project_path(tmp_path / "outside.json", root=root)


def test_safe_project_path_rejects_symlink_escape(tmp_path):
    root = tmp_path / "project"
    outside = tmp_path / "outside"
    root.mkdir()
    outside.mkdir()
    link = root / "linked"
    try:
        link.symlink_to(outside, target_is_directory=True)
    except OSError:
        pytest.skip("directory symlinks are unavailable")

    with pytest.raises(PermissionError):
        safe_project_path(link / "secret.txt", root=root)


def test_safe_child_path_rejects_traversal_and_drive_paths(tmp_path):
    root = tmp_path / "root"
    root.mkdir()

    assert safe_child_path(root, "/assets/app.js") == (
        root / "assets" / "app.js"
    ).resolve(strict=False)

    with pytest.raises(PermissionError):
        safe_child_path(root, "../outside.txt")

    drive = Path(root.drive + "\\outside.txt") if root.drive else None
    if drive is not None:
        with pytest.raises(PermissionError):
            safe_child_path(root, drive)


def test_safe_filename_rejects_path_components():
    assert safe_filename("角色.char") == "角色.char"
    assert safe_filename("report", default_suffix=".txt") == "report.txt"

    for value in ("../secret", "folder/file", r"folder\file", ".", ".."):
        with pytest.raises(ValueError):
            safe_filename(value)


def test_safe_existing_file_path_requires_an_explicit_allowed_root(tmp_path):
    allowed = tmp_path / "allowed"
    outside = tmp_path / "outside"
    allowed.mkdir()
    outside.mkdir()
    expected = allowed / "item.txt"
    expected.write_text("ok", encoding="utf-8")
    secret = outside / "secret.txt"
    secret.write_text("no", encoding="utf-8")

    assert safe_existing_file_path(expected, roots=[allowed]) == expected.resolve()
    assert safe_existing_file_path("item.txt", roots=[allowed]) == expected.resolve()

    with pytest.raises(PermissionError):
        safe_existing_file_path(secret, roots=[allowed])

    with pytest.raises(ValueError, match="trusted path root"):
        safe_existing_file_path(expected, roots=[])


def test_safe_existing_dir_path_allows_the_exact_trusted_root(tmp_path):
    allowed = tmp_path / "allowed"
    allowed.mkdir()

    assert safe_existing_dir_path(allowed, roots=[allowed]) == allowed.resolve()
