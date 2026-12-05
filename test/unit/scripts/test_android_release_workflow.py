from __future__ import annotations

import base64
import csv
import hashlib
import io
import json
import re
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scripts import build_android_wheels  # noqa: E402
from scripts.android import plan_release, verify_apk  # noqa: E402


def _seed_release_repo(root: Path, version: str = "2.7.0", *, notes: str | None = "Notes") -> None:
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


def _write_fake_apk(
    path: Path,
    *,
    omit: set[str] | None = None,
    omit_app: set[str] | None = None,
    omit_req: set[str] | None = None,
) -> Path:
    omit = omit or set()
    omit_app = omit_app or set()
    omit_req = omit_req or set()

    app_buf = io.BytesIO()
    with zipfile.ZipFile(app_buf, "w") as app_zip:
        for item in (
            "mobile_bridge.pyc",
            "frontend_bridge_core/mobile_server.pyc",
            "assets/system/workflow/headless.yaml",
            "VERSION",
        ):
            if item not in omit_app:
                app_zip.writestr(item, b"data")

    req_buf = io.BytesIO()
    with zipfile.ZipFile(req_buf, "w") as req_zip:
        for item in verify_apk.REQUIRED_WHEEL_BINARIES:
            if item not in omit_req:
                req_zip.writestr(item, b"so")

    with zipfile.ZipFile(path, "w") as apk_zip:
        top_entries = {
            "AndroidManifest.xml": b"manifest",
            "lib/arm64-v8a/libshinsekai_desktop.so": b"rust",
            "lib/arm64-v8a/libpython3.13.so": b"py",
            "lib/arm64-v8a/libchaquopy_java.so": b"jni",
            "assets/chaquopy/app.imy": app_buf.getvalue(),
            "assets/chaquopy/build.json": b"{}",
            "assets/chaquopy/requirements-common.imy": req_buf.getvalue(),
        }
        for name, data in top_entries.items():
            if name not in omit:
                apk_zip.writestr(name, data)
    return path


def _make_test_wheel(path: Path, so_name: str, wheel_tag: str = "cp313-cp313-linux_x86_64") -> Path:
    wheel_meta = f"Wheel-Version: 1.0\nGenerator: maturin\nRoot-Is-Purelib: false\nTag: {wheel_tag}\n".encode("utf-8")
    so_bytes = b"ELF-mock"
    record_key = "demo_pkg-1.0.0.dist-info/RECORD"
    rows = [
        [so_name, build_android_wheels._sha256_record(so_bytes), str(len(so_bytes))],
        ["demo_pkg-1.0.0.dist-info/WHEEL", build_android_wheels._sha256_record(wheel_meta), str(len(wheel_meta))],
        [record_key, "", ""],
    ]
    buf = io.StringIO()
    csv.writer(buf, lineterminator="\n").writerows(rows)
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr(so_name, so_bytes)
        zf.writestr("demo_pkg-1.0.0.dist-info/WHEEL", wheel_meta)
        zf.writestr(record_key, buf.getvalue().encode("utf-8"))
    return path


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


def test_verify_apk_accepts_valid_bundle_and_rejects_missing_parts(tmp_path: Path) -> None:
    valid_apk = _write_fake_apk(tmp_path / "app-arm64-release.apk")
    summary = verify_apk.verify_android_apk(valid_apk, require_signed=False)
    assert summary["size_bytes"] > 0
    assert summary["signed_verified"] is False

    for missing in ("lib/arm64-v8a/libshinsekai_desktop.so", "lib/arm64-v8a/libpython3.13.so"):
        broken = _write_fake_apk(tmp_path / "broken-top.apk", omit={missing})
        with pytest.raises(ValueError, match=re.escape(missing)):
            verify_apk.verify_android_apk(broken)

    broken_app = _write_fake_apk(tmp_path / "broken-app.apk", omit_app={"mobile_bridge.pyc"})
    with pytest.raises(ValueError, match="mobile_bridge"):
        verify_apk.verify_android_apk(broken_app)

    broken_ver = _write_fake_apk(tmp_path / "broken-ver.apk", omit_app={"VERSION"})
    with pytest.raises(ValueError, match="VERSION"):
        verify_apk.verify_android_apk(broken_ver)

    for wheel_bin in verify_apk.REQUIRED_WHEEL_BINARIES:
        broken_req = _write_fake_apk(tmp_path / "broken-req.apk", omit_req={wheel_bin})
        with pytest.raises(ValueError, match=re.escape(wheel_bin)):
            verify_apk.verify_android_apk(broken_req)

    unsigned = _write_fake_apk(tmp_path / "app-arm64-release-unsigned.apk")
    with pytest.raises(ValueError, match="unsigned APK"):
        verify_apk.verify_android_apk(unsigned, require_signed=True)


def test_build_android_wheels_cross_platform_helpers(tmp_path: Path) -> None:
    ndk = tmp_path / "ndk"
    win_bin, win_clang, win_ar = build_android_wheels._host_ndk_toolchain_paths(ndk, "win32")
    assert win_bin.parts[-3:] == ("windows-x86_64", "bin") or win_bin.parts[-2:] == ("windows-x86_64", "bin")
    assert win_clang.name == "aarch64-linux-android24-clang.cmd"
    assert win_ar.name == "llvm-ar.exe"

    lin_bin, lin_clang, lin_ar = build_android_wheels._host_ndk_toolchain_paths(ndk, "linux")
    assert lin_bin.parts[-2:] == ("linux-x86_64", "bin")
    assert lin_clang.name == "aarch64-linux-android24-clang"
    assert lin_ar.name == "llvm-ar"

    mac_bin, mac_clang, mac_ar = build_android_wheels._host_ndk_toolchain_paths(ndk, "darwin")
    assert mac_bin.parts[-2:] == ("darwin-x86_64", "bin")
    assert mac_clang.name == "aarch64-linux-android24-clang"
    assert mac_ar.name == "llvm-ar"

    url = build_android_wheels._chaquopy_target_url("3.13.9-0")
    assert url == "https://repo.maven.apache.org/maven2/com/chaquo/python/target/3.13.9-0/target-3.13.9-0-arm64-v8a.zip"


@pytest.mark.parametrize(
    "bad_so",
    [
        "demo_pkg/_demo.cpython-313-aarch64-android-android.so",
        "demo_pkg/_demo.cpython-313-x86_64-linux-gnu.so",
    ],
)
def test_normalize_wheel_tag_rewrites_extension_suffix_and_record(tmp_path: Path, bad_so: str) -> None:
    wheel = _make_test_wheel(tmp_path / "demo_pkg-1.0.0-cp313-cp313-linux_x86_64.whl", bad_so)
    normalized = build_android_wheels._normalize_wheel_tag(wheel)
    assert normalized.name == "demo_pkg-1.0.0-cp313-cp313-android_24_arm64_v8a.whl"

    expected_so = "demo_pkg/_demo.cpython-313-aarch64-linux-android.so"
    with zipfile.ZipFile(normalized, "r") as zf:
        names = set(zf.namelist())
        assert expected_so in names
        assert bad_so not in names
        wheel_meta = zf.read("demo_pkg-1.0.0.dist-info/WHEEL").decode("utf-8")
        assert "Tag: cp313-cp313-android_24_arm64_v8a" in wheel_meta
        record_rows = list(csv.reader(io.StringIO(zf.read("demo_pkg-1.0.0.dist-info/RECORD").decode("utf-8"))))
        so_row = next(row for row in record_rows if row[0] == expected_so)
        expected_hash = "sha256=" + base64.urlsafe_b64encode(hashlib.sha256(zf.read(expected_so)).digest()).rstrip(
            b"="
        ).decode("ascii")
        assert so_row[1] == expected_hash
        assert so_row[2] == str(len(zf.read(expected_so)))


def test_prepare_android_project_overlay_and_verify(tmp_path: Path) -> None:
    target_dir = tmp_path / "android-out"
    stale_bg = target_dir / "app" / "src" / "main" / "res" / "drawable" / "ic_launcher_background.xml"
    stale_fg = target_dir / "app" / "src" / "main" / "res" / "drawable-v24" / "ic_launcher_foreground.xml"
    stale_bg.parent.mkdir(parents=True, exist_ok=True)
    stale_fg.parent.mkdir(parents=True, exist_ok=True)
    stale_bg.write_text("<vector/>", encoding="utf-8")
    stale_fg.write_text("<vector/>", encoding="utf-8")

    script = REPO_ROOT / "frontend" / "scripts" / "prepare-android-project.mjs"
    apply_res = subprocess.run(
        ["node", str(script), "--skip-init", "--android-dir", str(target_dir)],
        cwd=REPO_ROOT / "frontend",
        capture_output=True,
        text=True,
        check=False,
    )
    assert apply_res.returncode == 0, apply_res.stderr
    assert not stale_bg.exists()
    assert not stale_fg.exists()
    assert (target_dir / "app" / "src" / "main" / "res" / "mipmap-anydpi-v26" / "ic_launcher.xml").is_file()
    assert (target_dir / "app" / "src" / "main" / "java" / "studio" / "shinsekai" / "MainActivity.kt").is_file()

    verify_res = subprocess.run(
        ["node", str(script), "--verify", "--android-dir", str(target_dir)],
        cwd=REPO_ROOT / "frontend",
        capture_output=True,
        text=True,
        check=False,
    )
    assert verify_res.returncode == 0, verify_res.stderr

    (target_dir / "gradle.properties").write_text("# tampered\n", encoding="utf-8")
    tamper_res = subprocess.run(
        ["node", str(script), "--verify", "--android-dir", str(target_dir)],
        cwd=REPO_ROOT / "frontend",
        capture_output=True,
        text=True,
        check=False,
    )
    assert tamper_res.returncode != 0


def test_android_release_workflow_and_overlay_contracts() -> None:
    workflow_text = (REPO_ROOT / ".github" / "workflows" / "android-release.yml").read_text(encoding="utf-8")
    workflow = yaml.safe_load(workflow_text)
    triggers = workflow.get("on") or workflow.get(True)
    assert triggers["push"]["tags"] == ["v*"]
    assert "workflow_dispatch" in triggers
    assert workflow["permissions"] == {"contents": "write"}

    plan_job = workflow["jobs"]["plan"]
    assert plan_job["outputs"]["checkout_ref"] == "${{ steps.target.outputs.checkout_ref }}"
    assert plan_job["outputs"]["target_sha"] == "${{ steps.target.outputs.target_sha }}"
    assert "refs/tags/${TAG_TRIMMED}" in workflow_text

    build_job = workflow["jobs"]["build"]
    steps = build_job["steps"]
    checkout_step = next(s for s in steps if s.get("uses") == "actions/checkout@v4")
    assert checkout_step["with"]["ref"] == "${{ needs.plan.outputs.checkout_ref }}"
    step_uses = {step.get("uses") for step in steps if step.get("uses")}
    assert "dtolnay/rust-toolchain@1.96.0" in step_uses
    rust_step = next(s for s in steps if s.get("uses") == "dtolnay/rust-toolchain@1.96.0")
    assert rust_step["with"]["targets"] == "aarch64-linux-android"
    java_step = next(s for s in steps if s.get("uses") == "actions/setup-java@v4")
    assert str(java_step["with"]["java-version"]) == "17"
    py_step = next(s for s in steps if s.get("uses") == "actions/setup-python@v5")
    assert str(py_step["with"]["python-version"]) == "3.13"

    assert "--split-per-abi" in workflow_text
    assert '--target "${TARGET_SHA}"' in workflow_text
    assert "${GITHUB_SHA}" not in workflow_text
    assert "actions/cache@" not in workflow_text
    assert "actions/cache/save@" not in workflow_text
    assert "gh release upload" in workflow_text and "--clobber" in workflow_text
    for secret in plan_release.SIGNING_INPUT_NAMES:
        assert secret in workflow_text

    app_gradle = (REPO_ROOT / "frontend" / "src-tauri" / "android" / "app" / "build.gradle.kts").read_text(
        encoding="utf-8"
    )
    assert 'include("mobile_bridge.py", "VERSION")' in app_gradle
    assert 'install("pydantic-core==2.27.1")' in app_gradle
    assert 'install("jiter==0.15.0")' in app_gradle
    assert 'manifestPlaceholders["usesCleartextTraffic"] = "true"' in app_gradle

    proguard = (REPO_ROOT / "frontend" / "src-tauri" / "android" / "app" / "proguard-rules.pro").read_text(
        encoding="utf-8"
    )
    assert "-keep class com.chaquo.python.**" in proguard

    manifest = (
        REPO_ROOT / "frontend" / "src-tauri" / "android" / "app" / "src" / "main" / "AndroidManifest.xml"
    ).read_text(encoding="utf-8")
    assert '@xml/network_security_config' in manifest
    assert 'android.permission.RECORD_AUDIO' in manifest
    assert 'android.permission.MODIFY_AUDIO_SETTINGS' in manifest

    tauri_android_conf = json.loads(
        (REPO_ROOT / "frontend" / "src-tauri" / "tauri.android.conf.json").read_text(encoding="utf-8")
    )
    assert tauri_android_conf["bundle"]["createUpdaterArtifacts"] is False
