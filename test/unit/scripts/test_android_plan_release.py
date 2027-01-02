from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scripts.android import plan_release  # noqa: E402


def _seed_release_repo(
    root: Path,
    version: str = "2.7.0",
    *,
    notes: str | None = "Notes",
    include_android_files: bool = True,
) -> None:
    (root / "VERSION").write_text(f"{version}\n", encoding="utf-8")
    (root / "frontend").mkdir(parents=True, exist_ok=True)
    (root / "frontend" / "package.json").write_text(
        json.dumps({"name": "shinsekai-frontend", "version": version}),
        encoding="utf-8",
    )
    if notes is not None:
        notes_file = root / "docs" / "releases" / f"{version}.md"
        notes_file.parent.mkdir(parents=True, exist_ok=True)
        notes_file.write_text(notes, encoding="utf-8")
    if include_android_files:
        for rel_path in plan_release.REQUIRED_ANDROID_BUILD_FILES:
            target = root / rel_path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text("# stub\n", encoding="utf-8")


def test_plan_formal_tag_push_with_all_signing_secrets(tmp_path: Path) -> None:
    _seed_release_repo(tmp_path, "2.7.0")
    plan = plan_release.resolve_android_release_plan(
        source_root=tmp_path,
        event_name="push",
        ref_name="v2.7.0",
        github_ref="refs/tags/v2.7.0",
        has_keystore_base64=True,
        has_keystore_password=True,
        has_key_alias=True,
        has_key_password=True,
    )
    assert plan == {
        "version": "2.7.0",
        "tag": "v2.7.0",
        "publish_release": "true",
        "prerelease": "false",
        "make_latest": "true",
        "signing_mode": "release",
        "notes_path": "docs/releases/2.7.0.md",
    }


def test_plan_formal_tag_push_requires_signing_secrets(tmp_path: Path) -> None:
    _seed_release_repo(tmp_path, "2.7.0")
    with pytest.raises(ValueError, match="ANDROID_KEYSTORE_BASE64"):
        plan_release.resolve_android_release_plan(
            source_root=tmp_path,
            event_name="push",
            ref_name="v2.7.0",
            github_ref="refs/tags/v2.7.0",
        )


def test_plan_rc_tag_allows_fallback_or_release_signing(tmp_path: Path) -> None:
    _seed_release_repo(tmp_path, "2.7.0")
    fallback = plan_release.resolve_android_release_plan(
        source_root=tmp_path,
        event_name="push",
        ref_name="v2.7.0-rc.1",
        github_ref="refs/tags/v2.7.0-rc.1",
    )
    assert fallback["signing_mode"] == "fallback"
    assert fallback["prerelease"] == "true"
    assert fallback["make_latest"] == "false"

    signed = plan_release.resolve_android_release_plan(
        source_root=tmp_path,
        event_name="push",
        ref_name="v2.7.0-rc.1",
        github_ref="refs/tags/v2.7.0-rc.1",
        has_keystore_base64=True,
        has_keystore_password=True,
        has_key_alias=True,
        has_key_password=True,
    )
    assert signed["signing_mode"] == "release"


def test_plan_rejects_partial_signing_secrets(tmp_path: Path) -> None:
    _seed_release_repo(tmp_path, "2.7.0")
    with pytest.raises(ValueError, match="ANDROID_KEY_ALIAS"):
        plan_release.resolve_android_release_plan(
            source_root=tmp_path,
            event_name="workflow_dispatch",
            has_keystore_base64=True,
            has_keystore_password=True,
        )


def test_plan_workflow_dispatch_build_only_modes(tmp_path: Path) -> None:
    _seed_release_repo(tmp_path, "2.7.0")
    empty_tag = plan_release.resolve_android_release_plan(
        source_root=tmp_path,
        event_name="workflow_dispatch",
        input_release_tag="",
        input_publish_release="true",
    )
    assert empty_tag["publish_release"] == "false"
    assert empty_tag["tag"] == ""
    assert empty_tag["signing_mode"] == "fallback"

    disabled_publish = plan_release.resolve_android_release_plan(
        source_root=tmp_path,
        event_name="workflow_dispatch",
        input_release_tag="v2.7.0",
        input_publish_release="false",
    )
    assert disabled_publish["publish_release"] == "false"
    assert disabled_publish["tag"] == ""


@pytest.mark.parametrize(
    "version,pkg_version,tag,prerelease,notes,expected_err",
    [
        ("2.7.0", "2.6.0", "v2.7.0-rc.1", "true", "Notes", "must match frontend/package.json"),
        ("2.7.0", "2.7.0", "v2.6.0-rc.1", "true", "Notes", "must match VERSION"),
        ("2.7.0", "2.7.0", "v2.7.0-rc.1", "false", "Notes", "RC tags must remain prereleases"),
        ("2.7.0", "2.7.0", "v2.7.0", "false", None, "Missing release notes"),
    ],
)
def test_plan_validation_failures(
    tmp_path: Path,
    version: str,
    pkg_version: str,
    tag: str,
    prerelease: str,
    notes: str | None,
    expected_err: str,
) -> None:
    _seed_release_repo(tmp_path, version, notes=notes)
    (tmp_path / "frontend" / "package.json").write_text(
        json.dumps({"name": "shinsekai-frontend", "version": pkg_version}),
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match=expected_err):
        plan_release.resolve_android_release_plan(
            source_root=tmp_path,
            event_name="workflow_dispatch",
            input_release_tag=tag,
            input_publish_release="true",
            input_prerelease=prerelease,
            has_keystore_base64=True,
            has_keystore_password=True,
            has_key_alias=True,
            has_key_password=True,
        )


def test_plan_stable_tag_cannot_bypass_signing_or_notes_via_prerelease_checkbox(
    tmp_path: Path,
) -> None:
    _seed_release_repo(tmp_path, "2.7.0", notes="Notes")
    with pytest.raises(ValueError, match="Stable Android release tags require"):
        plan_release.resolve_android_release_plan(
            source_root=tmp_path,
            event_name="workflow_dispatch",
            input_release_tag="v2.7.0",
            input_publish_release="true",
            input_prerelease="true",
        )

    no_notes_root = tmp_path / "no-notes"
    no_notes_root.mkdir()
    _seed_release_repo(no_notes_root, "2.7.0", notes=None)
    with pytest.raises(ValueError, match="Missing release notes"):
        plan_release.resolve_android_release_plan(
            source_root=no_notes_root,
            event_name="workflow_dispatch",
            input_release_tag="v2.7.0",
            input_publish_release="true",
            input_prerelease="true",
            has_keystore_base64=True,
            has_keystore_password=True,
            has_key_alias=True,
            has_key_password=True,
        )


def test_plan_rejects_target_without_android_build_support(tmp_path: Path) -> None:
    _seed_release_repo(tmp_path, "2.7.0", include_android_files=False)
    with pytest.raises(ValueError) as exc_info:
        plan_release.resolve_android_release_plan(
            source_root=tmp_path,
            target_sha="1384b2ed9ebc804b",
            event_name="workflow_dispatch",
            input_release_tag="v2.7.0",
            input_publish_release="true",
            input_prerelease="false",
        )
    message = str(exc_info.value)
    assert "v2.7.0" in message
    assert "1384b2ed9ebc" in message
    assert "mobile_bridge.py" in message
    assert "scripts/build_android_wheels.py" in message


def test_plan_main_uses_isolated_source_root_and_writes_github_output(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    target_dir = tmp_path / "isolated-worktree"
    target_dir.mkdir()
    _seed_release_repo(target_dir, "2.8.0")
    output_file = tmp_path / "github_output.txt"

    monkeypatch.setenv("EVENT_NAME", "workflow_dispatch")
    monkeypatch.setenv("INPUT_RELEASE_TAG", "v2.8.0-rc.1")
    monkeypatch.setenv("INPUT_PUBLISH_RELEASE", "true")
    monkeypatch.setenv("INPUT_PRERELEASE", "true")
    monkeypatch.setenv("GITHUB_OUTPUT", str(output_file))
    for var in (
        "HAS_ANDROID_KEYSTORE_BASE64",
        "HAS_ANDROID_KEYSTORE_PASSWORD",
        "HAS_ANDROID_KEY_ALIAS",
        "HAS_ANDROID_KEY_PASSWORD",
    ):
        monkeypatch.delenv(var, raising=False)

    rc = plan_release.main(["--source-root", str(target_dir), "--target-sha", "abc1234567890"])
    assert rc == 0
    written = dict(line.split("=", 1) for line in output_file.read_text(encoding="utf-8").splitlines())
    assert written == {
        "version": "2.8.0",
        "tag": "v2.8.0-rc.1",
        "publish_release": "true",
        "prerelease": "true",
        "make_latest": "false",
        "signing_mode": "fallback",
        "notes_path": "docs/releases/2.8.0.md",
    }

    pre_android_dir = tmp_path / "pre-android-worktree"
    pre_android_dir.mkdir()
    _seed_release_repo(pre_android_dir, "2.7.0", include_android_files=False)
    monkeypatch.setenv("INPUT_RELEASE_TAG", "v2.7.0")
    monkeypatch.setenv("INPUT_PRERELEASE", "false")
    rc_fail = plan_release.main(["--source-root", str(pre_android_dir), "--target-sha", "1384b2ed9ebc804b"])
    assert rc_fail == 1
    assert "android plan error:" in capsys.readouterr().err

    rc_missing = plan_release.main(["--source-root", str(tmp_path / "does-not-exist")])
    assert rc_missing == 1
    assert "Target source root does not exist" in capsys.readouterr().err
