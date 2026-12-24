"""Unit tests for i18n — translation loading, fallback, parameter substitution, and locale integrity."""

import ast
import json
from pathlib import Path
import re

import pytest

from i18n import (
    bind_language,
    err_tr,
    is_operation_error_message,
    tr,
    tr_in_bundle,
    init_i18n,
    current_language,
    SUPPORTED_LANGS,
    normalize_lang,
)

REPO_ROOT = Path(__file__).resolve().parents[3]
LOCALES_DIR = REPO_ROOT / "i18n" / "locales"
PLACEHOLDER_RE = re.compile(r"\{([a-zA-Z_][a-zA-Z0-9_]*)\}")
BACKEND_SOURCE_ROOTS = (
    "ai",
    "application",
    "config",
    "core",
    "frontend_bridge_core",
    "plugin_system",
    "sdk",
    "tools",
)
DOWNLOAD_ERROR_REASONS = (
    "unauthorized",
    "forbidden",
    "not_found",
    "rate_limited",
    "timeout",
    "proxy_error",
    "ssl_error",
    "http_status",
    "generic",
)


class TestInitI18n:
    def test_default_language_is_zh_CN(self):
        assert current_language() == "zh_CN"

    def test_init_english(self):
        init_i18n("en")
        assert current_language() == "en"

    def test_init_japanese(self):
        init_i18n("ja")
        assert current_language() == "ja"

    def test_init_normalizes_code(self):
        init_i18n("EN")
        assert current_language() == "en"

    def test_init_unknown_falls_back_to_zh_CN(self):
        init_i18n("fr")
        assert current_language() == "zh_CN"

    def test_init_none_falls_back(self):
        init_i18n(None)
        assert current_language() == "zh_CN"


class TestTr:
    def test_returns_translated_string(self):
        init_i18n("en")
        s = tr("main.notify_chat")
        assert isinstance(s, str)
        assert s != "main.notify_chat"
        assert len(s) > 0

    def test_missing_key_falls_back_to_en(self, monkeypatch):
        import i18n

        monkeypatch.setattr(
            i18n,
            "_bundles",
            {
                "ja": {},
                "en": {"main": {"notify_chat": "Start chatting…"}},
            },
        )
        with bind_language("ja"):
            assert tr("main.notify_chat") == "Start chatting…"

    def test_nonexistent_key_returns_key_itself(self):
        init_i18n("zh_CN")
        s = tr("this.key.does.not.exist.xyz")
        assert s == "this.key.does.not.exist.xyz"

    def test_parameter_substitution(self):
        init_i18n("en")
        s = tr("main.notify_tool_calling", name="TestTool")
        assert "TestTool" in s

    def test_parameter_substitution_with_missing_key(self):
        """Missing format keys are silently ignored."""
        init_i18n("en")
        s = tr("main.notify_chat", missing_key="ignored")
        assert isinstance(s, str)
        assert s != "main.notify_chat"
        assert len(s) > 0


class TestTrInBundle:
    def test_returns_from_specified_bundle(self):
        s = tr_in_bundle("main.notify_chat", "en")
        assert isinstance(s, str)
        assert s != "main.notify_chat"
        assert len(s) > 0

    def test_does_not_change_current_language(self):
        init_i18n("zh_CN")
        s = tr_in_bundle("main.notify_chat", "ja")
        assert current_language() == "zh_CN"
        assert isinstance(s, str)
        assert s != "main.notify_chat"

    def test_missing_key_falls_back(self):
        s = tr_in_bundle("this.key.does.not.exist.xyz", "en")
        assert s == "this.key.does.not.exist.xyz"

    def test_parameter_in_bundle(self):
        s = tr_in_bundle("main.notify_tool_calling", "en", name="MyTool")
        assert "MyTool" in s

    def test_another_loaded_language_does_not_hide_the_requested_one(self, monkeypatch):
        import i18n

        # ``tr`` loads only its own language and English.
        monkeypatch.setattr(i18n, "_bundles", {})
        with i18n.bind_language("zh_CN"):
            assert tr("common.cancel")
        assert tr_in_bundle("common.cancel", "ja") == i18n._load_json("ja")["common"]["cancel"]


class TestSupportedLangs:
    def test_three_languages(self):
        assert len(SUPPORTED_LANGS) == 3
        assert "zh_CN" in SUPPORTED_LANGS
        assert "en" in SUPPORTED_LANGS
        assert "ja" in SUPPORTED_LANGS


class TestNormalizeLang:
    def test_supported_codes(self):
        assert normalize_lang("zh_CN") == "zh_CN"
        assert normalize_lang("en") == "en"
        assert normalize_lang("ja") == "ja"

    def test_case_variants(self):
        assert normalize_lang("EN") == "en"
        assert normalize_lang("JA") == "ja"

    def test_hyphen_underscore(self):
        assert normalize_lang("zh-CN") == "zh_CN"

    def test_zh_variants(self):
        assert normalize_lang("zh") == "zh_CN"
        assert normalize_lang("Chinese") == "zh_CN"

    def test_ja_variants(self):
        assert normalize_lang("japanese") == "ja"

    def test_en_variants(self):
        assert normalize_lang("english") == "en"

    def test_none(self):
        assert normalize_lang(None) == "zh_CN"

    def test_empty(self):
        assert normalize_lang("") == "zh_CN"

    def test_unknown(self):
        assert normalize_lang("fr") == "zh_CN"


def _flatten_bundle(data: dict, prefix: str = "") -> dict[str, object]:
    flat: dict[str, object] = {}
    for key, value in data.items():
        path = f"{prefix}.{key}" if prefix else key
        if isinstance(value, dict):
            flat.update(_flatten_bundle(value, path))
        else:
            flat[path] = value
    return flat


def _extract_placeholders(template: str) -> set[str]:
    return set(PLACEHOLDER_RE.findall(template.replace("{{", "").replace("}}", "")))


def _iter_backend_python_files() -> list[Path]:
    files: list[Path] = []
    for root_name in BACKEND_SOURCE_ROOTS:
        root_dir = REPO_ROOT / root_name
        if root_dir.is_dir():
            files.extend(sorted(root_dir.rglob("*.py")))
    main_py = REPO_ROOT / "main.py"
    if main_py.is_file():
        files.append(main_py)
    return files


def _docstring_node_ids(tree: ast.AST) -> set[int]:
    ids: set[int] = set()
    for node in ast.walk(tree):
        if isinstance(
            node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)
        ):
            if (
                node.body
                and isinstance(node.body[0], ast.Expr)
                and isinstance(node.body[0].value, ast.Constant)
                and isinstance(node.body[0].value.value, str)
            ):
                ids.add(id(node.body[0].value))
    return ids


def _collect_backend_locale_references(
    known_keys: set[str],
) -> tuple[set[str], list[tuple[str, str]]]:
    """Return ``(referenced_keys, static_dangling_calls)`` across backend Python code."""
    referenced: set[str] = {
        f"download.error.{reason}" for reason in DOWNLOAD_ERROR_REASONS
    }
    dangling: list[tuple[str, str]] = []

    for py_file in _iter_backend_python_files():
        rel_path = py_file.relative_to(REPO_ROOT).as_posix()
        src = py_file.read_text(encoding="utf-8")
        tree = ast.parse(src, filename=str(py_file))
        doc_ids = _docstring_node_ids(tree)

        # Track locally bound direct imports from `i18n` (e.g. `from i18n import tr as tr_i18n`).
        direct_i18n_names: set[str] = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.module == "i18n":
                for alias in node.names:
                    if alias.name in {"tr", "err_tr", "tr_in_bundle"}:
                        direct_i18n_names.add(alias.asname or alias.name)

        for node in ast.walk(tree):
            if (
                isinstance(node, ast.Constant)
                and isinstance(node.value, str)
                and id(node) not in doc_ids
                and node.value in known_keys
            ):
                referenced.add(node.value)

        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            fn = node.func
            resolved_key: str | None = None
            if isinstance(fn, ast.Name) and fn.id in direct_i18n_names | {"tr_or"}:
                if (
                    node.args
                    and isinstance(node.args[0], ast.Constant)
                    and isinstance(node.args[0].value, str)
                ):
                    resolved_key = node.args[0].value
            elif (
                rel_path == "frontend_bridge_core/plugin_ui_builtin.py"
                and isinstance(fn, ast.Name)
                and fn.id == "tr"
                and node.args
                and isinstance(node.args[0], ast.Constant)
                and isinstance(node.args[0].value, str)
            ):
                resolved_key = f"bridge.plugin_ui.{node.args[0].value}"
            elif isinstance(fn, ast.Name) and fn.id == "bridge_tr":
                if (
                    len(node.args) >= 2
                    and isinstance(node.args[1], ast.Constant)
                    and isinstance(node.args[1].value, str)
                ):
                    raw = node.args[1].value
                    resolved_key = raw if raw.startswith("bridge.") else f"bridge.{raw}"
            elif isinstance(fn, ast.Name) and fn.id == "bridge_error":
                key_kw = next((kw.value for kw in node.keywords if kw.arg == "key"), None)
                if key_kw is not None:
                    if isinstance(key_kw, ast.Constant) and isinstance(key_kw.value, str):
                        raw = key_kw.value
                        resolved_key = raw if raw.startswith("bridge.") else f"bridge.{raw}"
                elif (
                    len(node.args) >= 3
                    and isinstance(node.args[2], ast.Constant)
                    and isinstance(node.args[2].value, str)
                ):
                    resolved_key = f"bridge.err.{node.args[2].value}"
            elif isinstance(fn, ast.Name) and fn.id == "renpy_error":
                if (
                    node.args
                    and isinstance(node.args[0], ast.Constant)
                    and isinstance(node.args[0].value, str)
                ):
                    resolved_key = f"desktop.renpy_parse.{node.args[0].value}"

            if resolved_key is not None:
                referenced.add(resolved_key)
                if resolved_key not in known_keys:
                    dangling.append((f"{rel_path}:{node.lineno}", resolved_key))

    return referenced, dangling


class TestAllLocaleKeysExist:
    """Verify locale bundle parity, placeholders, and zero orphaned/dangling keys."""

    @pytest.fixture(autouse=True)
    def _init_bundles(self):
        init_i18n("zh_CN")

    def _load(self, code: str) -> dict:
        path = LOCALES_DIR / f"{code}.json"
        assert path.is_file(), f"Missing locale bundle: {path}"
        return json.loads(path.read_text(encoding="utf-8"))

    def test_all_locales_have_identical_nonempty_keys(self):
        bundles = {code: _flatten_bundle(self._load(code)) for code in SUPPORTED_LANGS}
        zh_keys = set(bundles["zh_CN"])
        assert len(zh_keys) >= 300, "Expected populated zh_CN locale bundle"

        for code in SUPPORTED_LANGS:
            keys = set(bundles[code])
            assert keys == zh_keys, (
                f"Locale {code} key mismatch: "
                f"missing={sorted(zh_keys - keys)}, extra={sorted(keys - zh_keys)}"
            )
            for key, value in bundles[code].items():
                assert isinstance(value, str) and value.strip(), (
                    f"Empty or non-string value for {code}:{key!r}"
                )

    def test_placeholder_variables_match_across_all_locales(self):
        bundles = {code: _flatten_bundle(self._load(code)) for code in SUPPORTED_LANGS}
        for key, zh_val in bundles["zh_CN"].items():
            zh_vars = _extract_placeholders(str(zh_val))
            for code in ("en", "ja"):
                loc_vars = _extract_placeholders(str(bundles[code][key]))
                assert loc_vars == zh_vars, (
                    f"Placeholder mismatch for {key!r} between zh_CN ({zh_vars}) "
                    f"and {code} ({loc_vars})"
                )

    def test_no_orphaned_or_dangling_backend_locale_keys(self):
        zh_keys = set(_flatten_bundle(self._load("zh_CN")))
        referenced, dangling = _collect_backend_locale_references(zh_keys)
        orphaned = sorted(zh_keys - referenced)
        assert not dangling, f"Backend i18n calls referencing missing locale keys: {dangling}"
        assert not orphaned, f"Unused orphaned keys in i18n/locales/*.json: {orphaned}"


@pytest.fixture(autouse=True)
def _reset_default_i18n_locale():
    yield
    init_i18n("zh_CN")


class TestContextLocaleAndErrorMarkers:
    def test_bind_language_restores_previous_locale(self):
        init_i18n("zh_CN")
        assert current_language() == "zh_CN"
        with bind_language("en"):
            assert current_language() == "en"
            with bind_language("japanese"):
                assert current_language() == "ja"
            assert current_language() == "en"
        assert current_language() == "zh_CN"

    def test_bind_language_ignores_empty_and_keeps_active(self):
        init_i18n("zh_CN")
        with bind_language(""):
            assert current_language() == "zh_CN"
        with bind_language(None):
            assert current_language() == "zh_CN"

    def test_err_tr_marks_error_string_across_locales(self):
        with bind_language("en"):
            msg = err_tr("i18n.nonexistent.key")
            assert isinstance(msg, str)
            assert is_operation_error_message(msg) is True
        assert is_operation_error_message("Saved successfully") is False
        assert is_operation_error_message("❌ failed") is True
        assert is_operation_error_message("保存失败: disk full") is True
        assert is_operation_error_message("已保存背景") is False
        assert is_operation_error_message(None) is False

