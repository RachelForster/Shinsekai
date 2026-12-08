"""Contract guards syncing runtime_manifest.json, Python pip_index, and Rust runtime defaults."""

from __future__ import annotations

import json
import re
from pathlib import Path

from core.runtime_env import pip_index

REPO_ROOT = Path(__file__).resolve().parents[4]
MANIFEST_PATH = REPO_ROOT / "frontend" / "src-tauri" / "runtime_manifest.json"
RUST_MANIFEST_PATH = REPO_ROOT / "frontend" / "src-tauri" / "src" / "runtime" / "manifest.rs"
RUST_MANIFEST_NETWORK_PATH = (
    REPO_ROOT / "frontend" / "src-tauri" / "src" / "runtime" / "manifest_network.rs"
)


def _extract_rust_string_array(text: str, const_name: str) -> list[str]:
    match = re.search(
        rf"const\s+{re.escape(const_name)}:\s*&\[&str\]\s*=\s*&\[(?P<body>[^\]]*)\];",
        text,
        re.DOTALL,
    )
    assert match is not None, f"Could not find Rust array {const_name}"
    return re.findall(r'"([^"]+)"', match.group("body"))


def _extract_rust_string_const(text: str, const_name: str) -> str:
    match = re.search(
        rf'const\s+{re.escape(const_name)}:\s*&str\s*=\s*"([^"]+)";',
        text,
    )
    assert match is not None, f"Could not find Rust string const {const_name}"
    return match.group(1)


def test_runtime_manifest_defaults_stay_in_sync_across_json_python_and_rust():
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    rust_manifest = RUST_MANIFEST_PATH.read_text(encoding="utf-8")
    rust_network = RUST_MANIFEST_NETWORK_PATH.read_text(encoding="utf-8")

    expected_modules = manifest["required_modules"]
    rust_modules = _extract_rust_string_array(rust_manifest, "DEFAULT_REQUIRED_IMPORTS")
    assert rust_modules == expected_modules

    expected_python = manifest["profiles"]["desktop-core"]["python"]
    rust_python = _extract_rust_string_const(rust_manifest, "DEFAULT_PYTHON_REQUIREMENT")
    assert rust_python == expected_python

    expected_china_urls = manifest["pip_indexes"]["china_urls"]
    rust_china_urls = _extract_rust_string_array(rust_network, "CHINA_PIP_INDEX_URLS")
    assert rust_china_urls == expected_china_urls
    assert list(pip_index._DEFAULT_CHINA_INDEXES) == expected_china_urls
    assert "mirrors.aliyun.com" not in " ".join(rust_china_urls)


def test_python_pip_index_loads_both_dev_and_packaged_manifest_layouts(tmp_path, monkeypatch):
    monkeypatch.delenv("SHINSEKAI_RUNTIME_MANIFEST", raising=False)
    monkeypatch.delenv("SHINSEKAI_SOURCE_ROOT", raising=False)
    monkeypatch.delenv("SHINSEKAI_PROJECT_ROOT", raising=False)
    monkeypatch.delenv("EASYAI_PROJECT_ROOT", raising=False)

    dev_root = tmp_path / "dev_repo"
    dev_manifest = dev_root / "frontend" / "src-tauri" / "runtime_manifest.json"
    dev_manifest.parent.mkdir(parents=True)
    dev_manifest.write_text(
        json.dumps({"pip_indexes": {"china_urls": ["https://dev-mirror.example/simple/"]}}),
        encoding="utf-8",
    )

    packaged_root = tmp_path / "packaged_app"
    packaged_root.mkdir(parents=True)
    (packaged_root / "runtime_manifest.json").write_text(
        json.dumps({"pip_indexes": {"china_urls": ["https://pkg-mirror.example/simple/"]}}),
        encoding="utf-8",
    )

    loaded_dev = pip_index._load_runtime_manifest(dev_root)
    loaded_packaged = pip_index._load_runtime_manifest(packaged_root)

    assert loaded_dev is not None
    assert loaded_dev["pip_indexes"]["china_urls"] == ["https://dev-mirror.example/simple/"]
    assert loaded_packaged is not None
    assert loaded_packaged["pip_indexes"]["china_urls"] == [
        "https://pkg-mirror.example/simple/"
    ]
