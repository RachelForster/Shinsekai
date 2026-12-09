"""Cross-layer contract tests between backend/Rust remote error codes and i18n."""

from __future__ import annotations

import ast
import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
REMOTE_BACKEND_PATHS = [
    *sorted((REPO_ROOT / "application" / "remote").glob("*.py")),
    REPO_ROOT / "frontend_bridge_core" / "routes" / "remote_routes.py",
]
REMOTE_I18N_LOCALES = ("zh_CN", "en", "ja")
RUST_P2P_PROTOCOL_PATH = REPO_ROOT / "frontend" / "src-tauri" / "src" / "p2p" / "protocol.rs"
TS_P2P_TYPES_PATH = REPO_ROOT / "frontend" / "src" / "shared" / "platform" / "p2pConnectionTypes.ts"


def _extract_app_error_codes(paths: list[Path]) -> set[str]:
    codes: set[str] = set()
    for path in paths:
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            func = node.func
            name = func.id if isinstance(func, ast.Name) else getattr(func, "attr", None)
            if name != "AppError" or not node.args:
                continue
            first = node.args[0]
            if isinstance(first, ast.Constant) and isinstance(first.value, str):
                codes.add(first.value)
    return codes


def _extract_remote_i18n_keys(locale: str) -> set[str]:
    text = (
        REPO_ROOT / "frontend" / "src" / "shared" / "i18n" / "messages" / locale / "remote.ts"
    ).read_text(encoding="utf-8")
    return set(re.findall(r'"((?:error|remoteP2p\.error)\.[A-Za-z0-9_.]+)"\s*:', text))


def test_every_backend_remote_app_error_code_has_three_locale_entries():
    codes = _extract_app_error_codes(REMOTE_BACKEND_PATHS)
    assert "remote_desktop_only" in codes

    for locale in REMOTE_I18N_LOCALES:
        keys = _extract_remote_i18n_keys(locale)
        missing = sorted(f"error.{code}" for code in codes if f"error.{code}" not in keys)
        assert not missing, f"Locale {locale} missing remote AppError keys: {missing}"


def test_every_rust_p2p_protocol_error_maps_to_three_locale_entries():
    protocol_text = RUST_P2P_PROTOCOL_PATH.read_text(encoding="utf-8")
    rust_codes = set(re.findall(r'pub const ERR_[A-Z0-9_]+:\s*&str\s*=\s*"([A-Z0-9_]+)";', protocol_text))
    assert rust_codes, "Expected ERR_* constants in Rust p2p/protocol.rs"

    ts_text = TS_P2P_TYPES_PATH.read_text(encoding="utf-8")
    ts_pairs = dict(re.findall(r'([A-Z0-9_]+):\s*"(remoteP2p\.error\.[A-Za-z0-9_]+)"', ts_text))

    unmapped = sorted(rust_codes - set(ts_pairs))
    assert not unmapped, f"Rust P2P codes missing from P2P_ERROR_CODE_I18N: {unmapped}"

    for locale in REMOTE_I18N_LOCALES:
        keys = _extract_remote_i18n_keys(locale)
        missing = sorted(
            f"{code} -> {i18n_key}"
            for code in rust_codes
            if (i18n_key := ts_pairs[code]) not in keys
        )
        assert not missing, f"Locale {locale} missing Rust P2P error keys: {missing}"
