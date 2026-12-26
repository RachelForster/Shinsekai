"""Unit tests for the TTS bundle ModelScope mirror script and workflow."""

from __future__ import annotations

import hashlib
from pathlib import Path

import pytest
import yaml

from core.model_assets.tts_bundle_manifest import load_tts_bundle_manifest
from scripts.portable.hub_providers import UploadTargetConfig, build_remote_url
from scripts.portable.mirror_tts_bundles import (
    MirrorBundleSpec,
    UPSTREAM_BUNDLE_SOURCES,
    mirror_bundles_to_modelscope,
    resolve_builtin_specs,
    resolve_custom_spec,
)

REPO_ROOT = Path(__file__).resolve().parents[3]


def _target() -> UploadTargetConfig:
    return UploadTargetConfig(
        provider="modelscope",
        enabled=True,
        token="ms-test-token",
        repo_id="twillzxy/shinsekai-portable",
        repo_type="model",
    )


def test_resolve_builtin_specs_matches_manifest() -> None:
    manifest = load_tts_bundle_manifest()
    specs = resolve_builtin_specs(["gptso", "gptso50"])
    assert [spec.kind for spec in specs] == ["gptso", "gptso50"]
    for spec in specs:
        entry = manifest[spec.kind]
        assert spec.remote_path == f"tts-bundles/{entry.filename}"
        assert spec.expected_size == entry.size
        assert spec.expected_sha256 == entry.sha256.lower()
        assert spec.source_url == UPSTREAM_BUNDLE_SOURCES[spec.kind]

    root_specs = resolve_builtin_specs(["gptso"], remote_prefix="")
    assert root_specs[0].remote_path == manifest["gptso"].filename


def test_resolve_builtin_specs_rejects_unknown_kind() -> None:
    with pytest.raises(ValueError, match="Unsupported bundle kind"):
        resolve_builtin_specs(["unknown"])


def test_resolve_custom_spec_validation() -> None:
    spec = resolve_custom_spec(
        source_url="https://example.com/pkg.7z",
        remote_path="/sub/pkg.7z",
        expected_sha256="A" * 64,
        expected_size=123,
    )
    assert spec.kind == "custom"
    assert spec.remote_path == "sub/pkg.7z"
    assert spec.expected_sha256 == "a" * 64
    assert spec.expected_size == 123

    with pytest.raises(ValueError, match="Invalid SHA-256"):
        resolve_custom_spec(
            source_url="https://example.com/pkg.7z",
            remote_path="pkg.7z",
            expected_sha256="not-a-sha",
        )


def test_mirror_skips_when_remote_sha256_matches_and_force_overrides(tmp_path: Path) -> None:
    payload = b"gpt-sovits-archive-bytes"
    digest = hashlib.sha256(payload).hexdigest()
    spec = MirrorBundleSpec(
        kind="gptso",
        source_url="https://example.com/pkg.7z",
        remote_path="GPT-SoVITS-v2pro-20250604.7z",
        expected_size=len(payload),
        expected_sha256=digest,
    )

    downloads: list[str] = []
    uploads: list[str] = []

    def fake_download(url: str, dest: Path, _hf_token: str) -> None:
        downloads.append(url)
        dest.write_bytes(payload)

    def fake_upload(cfg: UploadTargetConfig, local_path: Path, remote_path: str, _msg: str) -> str:
        assert local_path.is_file()
        uploads.append(remote_path)
        return build_remote_url(cfg, remote_path)

    def fake_inventory(_cfg: UploadTargetConfig) -> dict[str, tuple[int, str]]:
        return {spec.remote_path: (len(payload), digest)}

    summary = tmp_path / "summary.md"
    skipped_results = mirror_bundles_to_modelscope(
        target=_target(),
        specs=[spec],
        force=False,
        summary_path=summary,
        download_fn=fake_download,
        upload_fn=fake_upload,
        inventory_fn=fake_inventory,
    )
    assert len(skipped_results) == 1
    assert skipped_results[0].status == "Skipped (already synced)"
    assert downloads == []
    assert uploads == []
    assert "Skipped (already synced)" in summary.read_text(encoding="utf-8")

    forced_results = mirror_bundles_to_modelscope(
        target=_target(),
        specs=[spec],
        force=True,
        download_fn=fake_download,
        upload_fn=fake_upload,
        inventory_fn=fake_inventory,
    )
    assert len(forced_results) == 1
    assert forced_results[0].status == "Uploaded"
    assert downloads == [spec.source_url]
    assert uploads == [spec.remote_path]


def test_mirror_rejects_size_and_sha256_mismatch_without_uploading() -> None:
    payload = b"corrupted-data"
    uploads: list[str] = []

    def fake_download(_url: str, dest: Path, _hf_token: str) -> None:
        dest.write_bytes(payload)

    def fake_upload(cfg: UploadTargetConfig, _local: Path, remote_path: str, _msg: str) -> str:
        uploads.append(remote_path)
        return build_remote_url(cfg, remote_path)

    bad_size_spec = MirrorBundleSpec(
        kind="gptso",
        source_url="https://example.com/pkg.7z",
        remote_path="pkg.7z",
        expected_size=len(payload) + 1,
        expected_sha256=hashlib.sha256(payload).hexdigest(),
    )
    with pytest.raises(ValueError, match="Size mismatch"):
        mirror_bundles_to_modelscope(
            target=_target(),
            specs=[bad_size_spec],
            download_fn=fake_download,
            upload_fn=fake_upload,
            inventory_fn=lambda _cfg: {},
        )

    bad_sha_spec = MirrorBundleSpec(
        kind="gptso",
        source_url="https://example.com/pkg.7z",
        remote_path="pkg.7z",
        expected_size=len(payload),
        expected_sha256="0" * 64,
    )
    with pytest.raises(ValueError, match="SHA-256 mismatch"):
        mirror_bundles_to_modelscope(
            target=_target(),
            specs=[bad_sha_spec],
            download_fn=fake_download,
            upload_fn=fake_upload,
            inventory_fn=lambda _cfg: {},
        )
    assert uploads == []


def test_mirror_cleans_up_temp_files_after_upload() -> None:
    payload = b"ok-archive"
    digest = hashlib.sha256(payload).hexdigest()
    seen_paths: list[Path] = []

    def fake_download(_url: str, dest: Path, _hf_token: str) -> None:
        seen_paths.append(dest)
        dest.write_bytes(payload)

    def fake_upload(cfg: UploadTargetConfig, local: Path, remote_path: str, _msg: str) -> str:
        assert local.read_bytes() == payload
        return build_remote_url(cfg, remote_path)

    spec = MirrorBundleSpec(
        kind="gptso",
        source_url="https://example.com/pkg.7z",
        remote_path="pkg.7z",
        expected_size=len(payload),
        expected_sha256=digest,
    )
    results = mirror_bundles_to_modelscope(
        target=_target(),
        specs=[spec],
        download_fn=fake_download,
        upload_fn=fake_upload,
        inventory_fn=lambda _cfg: {},
    )
    assert results[0].status == "Uploaded"
    assert len(seen_paths) == 1
    assert not seen_paths[0].exists()


def test_mirror_workflow_yaml_contract() -> None:
    workflow_path = REPO_ROOT / ".github" / "workflows" / "mirror-tts-bundles.yml"
    data = yaml.safe_load(workflow_path.read_text(encoding="utf-8"))
    assert data["name"] == "Mirror TTS Bundles to ModelScope"
    on_block = data.get("on") or data.get(True)
    assert "workflow_dispatch" in on_block
    inputs = on_block["workflow_dispatch"]["inputs"]
    assert {"modelscope_repo_id", "remote_prefix", "bundle_kinds", "force_upload", "custom_source_url"} <= set(inputs)
    job = data["jobs"]["mirror"]
    assert job["runs-on"] == "ubuntu-latest"
    steps = job["steps"]
    mirror_step = steps[-1]
    assert "scripts/portable/mirror_tts_bundles.py" in mirror_step["run"]
    assert mirror_step["env"]["MODELSCOPE_TOKEN"] == "${{ secrets.MODELSCOPE_TOKEN }}"
    assert "MODELSCOPE_PORTABLE_REPO_ID" in mirror_step["env"]["MODELSCOPE_TTS_REPO_ID"]
