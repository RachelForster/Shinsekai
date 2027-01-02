"""Shared permission rules and real-path resolution for Agent file access."""

from __future__ import annotations

import hashlib
import os
from pathlib import Path

import pytest

from core.agent.permissions.edit_preview import expected_after_edit, expected_after_write
from core.agent.permissions.file_identity import (
    FileVersion,
    build_scope,
    canonical_path,
    file_identity,
    links_leave_scope,
    read_version,
    same_target,
)
from core.agent.permissions.permission_policy import (
    PermissionRequest,
    PermissionScope,
    decide_permission,
    path_within,
)


@pytest.fixture
def layout(tmp_path):
    inside = tmp_path / "authorized"
    outside = tmp_path / "private"
    inside.mkdir()
    outside.mkdir()
    (inside / "notes.txt").write_text("inside\n", encoding="utf-8")
    (outside / "secret.txt").write_text("secret\n", encoding="utf-8")
    return inside, outside, build_scope([inside])


def _symlink(link: Path, target: Path, *, directory: bool) -> None:
    try:
        link.symlink_to(target, target_is_directory=directory)
    except OSError:
        pytest.skip("Creating symbolic links is not permitted on this machine")


def test_rules_cover_every_action(layout):
    inside, outside, scope = layout
    notes = canonical_path(str(inside / "notes.txt"))
    new = canonical_path(str(inside / "new.txt"))
    secret = canonical_path(str(outside / "secret.txt"))

    def verdict(**values):
        return decide_permission(scope, PermissionRequest(**values))

    assert verdict(action="read", target=notes, target_exists=True).verdict == "allow"
    assert verdict(action="read", target=secret, target_exists=True).reason == "outside_scope"
    assert verdict(action="read", target=secret, target_exists=True).verdict == "confirm"
    assert verdict(action="write", target=new).verdict == "allow"
    overwrite = verdict(action="write", target=notes, target_exists=True)
    assert (overwrite.verdict, overwrite.reason) == ("confirm", "overwrite")
    own = verdict(action="write", target=notes, target_exists=True, created_by_task=True)
    assert own.verdict == "allow"
    assert verdict(action="write", target=secret, target_exists=True).verdict == "confirm"
    assert verdict(action="write", target=str(outside / "x.txt")).verdict == "confirm"
    for action in ("delete", "move"):
        assert verdict(action=action, target=notes, target_exists=True).verdict == "confirm"
    for action in ("execute", "send"):
        assert verdict(action=action).verdict == "confirm"
    assert verdict(action="read", target=None).verdict == "deny"
    assert verdict(action="read", target="relative/path").verdict == "deny"
    links = verdict(action="read", target=canonical_path(str(inside)), links_leave_scope=True)
    unknown = verdict(action="read", target=canonical_path(str(inside)), links_leave_scope=None)
    assert (links.verdict, links.reason) == ("confirm", "links_outside")
    assert unknown.verdict == "confirm"


def test_dot_dot_and_prefix_tricks_stay_outside(layout):
    inside, outside, scope = layout
    escaped = canonical_path("../private/secret.txt", inside)
    assert escaped == canonical_path(str(outside / "secret.txt"))
    assert not scope.contains(escaped)
    sibling = inside.parent / (inside.name + "-evil")
    sibling.mkdir()
    assert not scope.contains(canonical_path(str(sibling)))
    assert decide_permission(
        scope, PermissionRequest("read", escaped, True)
    ).verdict == "confirm"


def test_symbolic_links_resolve_to_their_real_target(layout):
    inside, outside, scope = layout
    _symlink(inside / "shortcut.txt", outside / "secret.txt", directory=False)
    _symlink(inside / "door", outside, directory=True)
    via_file = canonical_path("shortcut.txt", inside)
    via_dir = canonical_path("door/secret.txt", inside)
    assert not scope.contains(via_file) and not scope.contains(via_dir)
    assert links_leave_scope(str(inside), scope) is True
    assert links_leave_scope(str(outside), build_scope([outside])) is False


@pytest.mark.skipif(os.name != "nt", reason="Windows junctions")
def test_windows_junction_cannot_leave_the_scope(layout):
    import _winapi

    inside, outside, scope = layout
    _winapi.CreateJunction(str(outside), str(inside / "junction"))
    target = canonical_path("junction\\secret.txt", inside)
    assert target == canonical_path(str(outside / "secret.txt"))
    assert not scope.contains(target)
    assert links_leave_scope(str(inside), scope) is True
    assert decide_permission(
        scope,
        PermissionRequest("read", canonical_path(str(inside)), True, links_leave_scope=True),
    ).verdict == "confirm"


def test_link_scan_that_cannot_finish_is_not_trusted(layout, monkeypatch):
    inside, _, scope = layout
    monkeypatch.setattr("core.agent.permissions.file_identity._SCAN_LIMIT", 0)
    assert links_leave_scope(str(inside), scope) is None


def test_ambiguous_or_unresolvable_paths_are_refused(tmp_path):
    for raw in ("", " a.txt", "a.txt ", "a b.txt", "a　b", "file:///etc/passwd", None, 3):
        assert canonical_path(raw, tmp_path) is None
    assert canonical_path("relative.txt") is None
    assert canonical_path("~") == os.path.realpath(Path.home())


@pytest.mark.skipif(os.name != "nt", reason="Windows spelling rules")
def test_windows_case_and_drive_spellings_name_one_target(layout):
    inside, _, scope = layout
    notes = str(inside / "notes.txt")
    upper = notes[0].lower() + notes[1:].upper()
    assert scope.contains(canonical_path(upper))
    assert same_target(canonical_path(notes), file_identity(notes), canonical_path(upper))
    assert path_within(notes.replace("\\", "/"), str(inside))


def test_hard_link_and_spellings_share_identity(layout):
    inside, _, _ = layout
    notes = inside / "notes.txt"
    alias = inside / "alias.txt"
    try:
        os.link(notes, alias)
    except OSError:
        pytest.skip("Hard links are not supported here")
    bound = canonical_path(str(notes))
    assert same_target(bound, file_identity(bound), canonical_path(str(alias)))
    assert same_target(bound, file_identity(bound), canonical_path("./sub/../notes.txt", inside))
    assert not same_target(bound, file_identity(bound), canonical_path("other.txt", inside))


def test_scope_ignores_missing_or_relative_roots(tmp_path):
    scope = build_scope([tmp_path / "missing", "relative", None, "", tmp_path])
    assert scope.roots == (os.path.realpath(tmp_path),)
    assert PermissionScope.of([str(tmp_path), str(tmp_path)]).roots == (str(tmp_path),)


def test_versions_compare_content(tmp_path):
    path = tmp_path / "a.txt"
    assert read_version(str(path)) == FileVersion(False)
    path.write_bytes(b"one")
    first = read_version(str(path))
    assert first.sha256 == hashlib.sha256(b"one").hexdigest()
    path.write_bytes(b"two")
    assert not first.same_content(read_version(str(path)))
    assert FileVersion.from_record(first.to_record()) == first


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def test_edit_preview_matches_pi_rules():
    crlf = "﻿one\r\ntwo\r\n".encode("utf-8")
    edits = [{"oldText": "two\n", "newText": "two\nthree\n"}]
    assert expected_after_edit(crlf, edits) == _sha("﻿one\r\ntwo\r\nthree\r\n")
    assert expected_after_edit(b"a b a", [{"oldText": "a", "newText": "c"}]) is None
    assert expected_after_edit(b"x", [{"oldText": "y", "newText": "z"}]) is None
    assert expected_after_edit(b"x", [{"oldText": "x", "newText": "x"}]) is None
    assert expected_after_edit(b"\xff", edits) is None
    # Smart quotes would need Pi's fuzzy matching: not predictable.
    assert expected_after_edit("it’s".encode(), [{"oldText": "it's", "newText": "is"}]) is None
    both = [{"oldText": "one", "newText": "1"}, {"oldText": "two", "newText": "2"}]
    assert expected_after_edit(b"one two", both) == _sha("1 2")
    assert expected_after_write("hello") == _sha("hello")
    assert expected_after_write(3) is None
