from __future__ import annotations

import base64
import csv
import hashlib
import io
import json
import re
import subprocess
import sys
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scripts import build_android_wheels  # noqa: E402
from scripts.android import chaquopy_target, plan_release, verify_apk  # noqa: E402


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


def _make_chaquopy_target_zip_bytes() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("jniLibs/arm64-v8a/libpython3.13.so", b"ELF-libpython")
    return buf.getvalue()


def test_http_read_retries_on_429_and_honors_retry_after(monkeypatch: pytest.MonkeyPatch) -> None:
    calls = 0

    class _FakeResp:
        def __enter__(self) -> _FakeResp:
            return self

        def __exit__(self, *args: object) -> None:
            return None

        def read(self) -> bytes:
            return b"ok"

    def _fake_urlopen(req: urllib.request.Request, timeout: int = 30) -> _FakeResp:
        nonlocal calls
        calls += 1
        if calls == 1:
            raise urllib.error.HTTPError(
                req.full_url,
                429,
                "Too Many Requests",
                hdrs={"Retry-After": "3"},
                fp=None,
            )
        return _FakeResp()

    monkeypatch.setattr(urllib.request, "urlopen", _fake_urlopen)
    sleeps: list[float] = []
    data = chaquopy_target.http_read(
        "https://example.invalid/item.zip",
        retries=3,
        backoff_seconds=1.0,
        sleep_fn=sleeps.append,
    )
    assert data == b"ok"
    assert calls == 2
    assert sleeps == [3.0]

    def _fake_404(req: urllib.request.Request, timeout: int = 30) -> _FakeResp:
        raise urllib.error.HTTPError(req.full_url, 404, "Not Found", hdrs=None, fp=None)

    monkeypatch.setattr(urllib.request, "urlopen", _fake_404)
    not_found_sleeps: list[float] = []
    with pytest.raises(urllib.error.HTTPError) as exc_info:
        chaquopy_target.http_read(
            "https://example.invalid/missing.zip",
            retries=3,
            sleep_fn=not_found_sleeps.append,
        )
    assert exc_info.value.code == 404
    assert not_found_sleeps == []


def test_ensure_chaquopy_target_falls_back_across_maven_mirrors_on_429(tmp_path: Path) -> None:
    zip_bytes = _make_chaquopy_target_zip_bytes()
    seen_urls: list[str] = []

    def _read_fn(url: str) -> bytes:
        seen_urls.append(url)
        if url.startswith(chaquopy_target.GOOGLE_MAVEN_CENTRAL_MIRROR):
            raise urllib.error.HTTPError(url, 429, "Too Many Requests", hdrs=None, fp=None)
        if url.startswith("https://repo1.maven.org/maven2"):
            return zip_bytes
        raise AssertionError(f"Unexpected fallback URL reached: {url}")

    lib_dir = chaquopy_target.ensure_chaquopy_target(
        tmp_path / "target",
        target_version="3.13.9-0",
        gradle_user_home=tmp_path / "empty-gradle",
        read_fn=_read_fn,
    )
    assert (lib_dir / "libpython3.13.so").is_file()
    assert len(seen_urls) == 2
    assert seen_urls[0].startswith(chaquopy_target.GOOGLE_MAVEN_CENTRAL_MIRROR)
    assert seen_urls[1].startswith("https://repo1.maven.org/maven2")


def test_ensure_chaquopy_target_reuses_gradle_cached_archive(tmp_path: Path) -> None:
    gradle_home = tmp_path / "gradle-home"
    cached_zip = (
        gradle_home
        / "caches"
        / "modules-2"
        / "files-2.1"
        / "com.chaquo.python"
        / "target"
        / "3.13.9-0"
        / "deadbeef"
        / "target-3.13.9-0-arm64-v8a.zip"
    )
    cached_zip.parent.mkdir(parents=True, exist_ok=True)
    cached_zip.write_bytes(_make_chaquopy_target_zip_bytes())

    def _fail_network(_url: str) -> bytes:
        raise AssertionError("should not hit network when Gradle cache has target zip")

    lib_dir = chaquopy_target.ensure_chaquopy_target(
        tmp_path / "target",
        target_version="3.13.9-0",
        gradle_user_home=gradle_home,
        read_fn=_fail_network,
    )
    assert (lib_dir / "libpython3.13.so").is_file()


def test_resolve_chaquopy_maven_bases_prefers_custom_then_google_mirror() -> None:
    assert chaquopy_target.resolve_chaquopy_maven_bases(None)[0] == chaquopy_target.GOOGLE_MAVEN_CENTRAL_MIRROR
    assert (
        chaquopy_target.resolve_chaquopy_maven_bases(chaquopy_target.DEFAULT_CHAQUOPY_MAVEN_BASE)[0]
        == chaquopy_target.GOOGLE_MAVEN_CENTRAL_MIRROR
    )
    custom = chaquopy_target.resolve_chaquopy_maven_bases("https://custom.example/maven2/")
    assert custom == (
        "https://custom.example/maven2",
        *chaquopy_target.DEFAULT_CHAQUOPY_MAVEN_BASES,
    )


def test_http_read_and_chaquopy_target_redact_url_credentials_in_logs_and_errors(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    assert (
        chaquopy_target.redact_url("https://user:pass@host.example:8443/path/to/item?token=x#frag")
        == "https://host.example:8443/path/to/item"
    )
    assert chaquopy_target.redact_url("https://token@host.example/simple/jiter/") == "https://host.example/simple/jiter/"
    assert chaquopy_target.redact_url("https://u:p@[::1]:8443/maven2") == "https://[::1]:8443/maven2"
    assert chaquopy_target.redact_url("https://repo1.maven.org/maven2") == "https://repo1.maven.org/maven2"

    raw_index_url = "https://alice:top-secret@pypi.example.invalid/simple/jiter/?token=qsecret"
    attempts = 0

    class _FakeResp:
        def __enter__(self) -> _FakeResp:
            return self

        def __exit__(self, *args: object) -> None:
            return None

        def read(self) -> bytes:
            return b"ok"

    def _fake_urlopen(req: urllib.request.Request, timeout: int = 30) -> _FakeResp:
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise urllib.error.HTTPError(req.full_url, 429, "Too Many Requests", hdrs=None, fp=None)
        if attempts == 2:
            raise urllib.error.URLError(f"tunnel failed for {req.full_url}")
        return _FakeResp()

    monkeypatch.setattr(urllib.request, "urlopen", _fake_urlopen)
    data = chaquopy_target.http_read(raw_index_url, retries=3, backoff_seconds=0.0, sleep_fn=lambda _s: None)
    assert data == b"ok"
    stderr = capsys.readouterr().err
    assert "https://pypi.example.invalid/simple/jiter/" in stderr
    for secret in ("alice", "top-secret", "qsecret"):
        assert secret not in stderr

    def _always_fail(url: str) -> bytes:
        raise urllib.error.URLError(f"blocked {url}")

    with pytest.raises(RuntimeError) as exc_info:
        chaquopy_target.ensure_chaquopy_target(
            tmp_path / "target",
            target_version="3.13.9-0",
            maven_base="https://ci-user:maven-secret@maven.example.invalid/maven2",
            gradle_user_home=tmp_path / "empty-gradle",
            read_fn=_always_fail,
        )
    mirror_stderr = capsys.readouterr().err
    expected_safe = "https://maven.example.invalid/maven2/com/chaquo/python/target/3.13.9-0/target-3.13.9-0-arm64-v8a.zip"
    assert expected_safe in str(exc_info.value)
    assert expected_safe in mirror_stderr
    for secret in ("ci-user", "maven-secret"):
        assert secret not in str(exc_info.value)
        assert secret not in mirror_stderr


def test_verify_build_python_modules_checks_installed_and_missing_modules() -> None:
    build_android_wheels._verify_build_python_modules(Path(sys.executable), ("json",))
    with pytest.raises(RuntimeError) as exc_info:
        build_android_wheels._verify_build_python_modules(
            Path(sys.executable),
            ("json", "_nonexistent_shinsekai_mod_xyz"),
        )
    message = str(exc_info.value)
    assert "_nonexistent_shinsekai_mod_xyz" in message
    assert f'"{Path(sys.executable)}" -m pip install' in message
    assert "typing-extensions" in message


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
    assert "git checkout --detach" not in workflow_text
    assert "git worktree add --detach" in workflow_text
    assert '--source-root "${TARGET_SOURCE_ROOT}"' in workflow_text
    assert "git worktree remove --force" in workflow_text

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
    assert "maturin>=1.9.4,<2" in workflow_text
    assert "typing-extensions>=4.6.0,!=4.7.0" in workflow_text
    assert '--target "${TARGET_SHA}"' in workflow_text
    assert "${GITHUB_SHA}" not in workflow_text
    assert "actions/cache@" not in workflow_text
    assert "actions/cache/save@" not in workflow_text
    assert "gh release upload" in workflow_text and "--clobber" in workflow_text
    for secret in plan_release.SIGNING_INPUT_NAMES:
        assert secret in workflow_text

    root_gradle = (REPO_ROOT / "frontend" / "src-tauri" / "android" / "build.gradle.kts").read_text(
        encoding="utf-8"
    )
    mirror_url = "https://maven-central.storage-download.googleapis.com/maven2/"
    assert root_gradle.count(mirror_url) >= 2
    assert root_gradle.index(mirror_url) < root_gradle.index("mavenCentral()")
    allprojects_section = root_gradle.split("allprojects", 1)[1]
    assert allprojects_section.index(mirror_url) < allprojects_section.index("mavenCentral()")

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
    assert 'android.permission.CAMERA' in manifest
    assert 'android.hardware.camera' in manifest

    tauri_android_conf = json.loads(
        (REPO_ROOT / "frontend" / "src-tauri" / "tauri.android.conf.json").read_text(encoding="utf-8")
    )
    assert tauri_android_conf["bundle"]["createUpdaterArtifacts"] is False
