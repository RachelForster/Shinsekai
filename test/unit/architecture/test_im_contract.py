"""Contract guard: IM Pydantic Wire DTOs match generatedImTypes.ts and re-exports."""

from __future__ import annotations

from pathlib import Path
import re

from application.im.protocol.sync_types import (
    EXPORTED_IM_ALIASES,
    EXPORTED_IM_MODELS,
    FRONTEND_IM_TYPES_PATH,
    NON_NULLABLE_OPTIONAL_FIELDS,
    NULLABLE_OPTIONAL_FIELDS,
    main as sync_im_main,
    sync_im_types,
)

REPO_ROOT = Path(__file__).resolve().parents[3]
SLICE_IM_TYPES_PATH = (
    REPO_ROOT / "frontend" / "src" / "shared" / "platform" / "slices" / "imTypes.ts"
)
IM_STORAGE_MODELS_PATH = (
    REPO_ROOT / "core" / "storage" / "stores" / "im_models.py"
)


def _extract_ts_interface_fields(source: str, interface_name: str) -> set[str]:
    match = re.search(
        rf"export interface {re.escape(interface_name)}\s*\{{(.*?)\n\}}",
        source,
        re.DOTALL,
    )
    assert match is not None, (
        f"Could not locate interface {interface_name} in generatedImTypes.ts"
    )
    fields: set[str] = set()
    for line in match.group(1).splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith(("//", "/*", "*")):
            continue
        field_match = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)\??\s*:", stripped)
        if field_match:
            fields.add(field_match.group(1))
    return fields


def test_im_wire_types_match_generated_typescript_ssot() -> None:
    assert FRONTEND_IM_TYPES_PATH.is_file()
    assert sync_im_types(check=True) is True
    assert sync_im_main(["--check"]) == 0

    generated_source = FRONTEND_IM_TYPES_PATH.read_text(encoding="utf-8")
    for alias_name, _ in EXPORTED_IM_ALIASES:
        assert f"export type {alias_name} =" in generated_source

    for model_cls, interface_name in EXPORTED_IM_MODELS:
        py_fields = set(model_cls.model_fields)
        ts_fields = _extract_ts_interface_fields(generated_source, interface_name)
        assert py_fields == ts_fields, (
            f"{interface_name} field drift between Python and TypeScript: "
            f"missing_in_ts={sorted(py_fields - ts_fields)}, "
            f"extra_in_ts={sorted(ts_fields - py_fields)}"
        )
        non_null_opt = NON_NULLABLE_OPTIONAL_FIELDS.get(model_cls, frozenset())
        nullable_opt = NULLABLE_OPTIONAL_FIELDS.get(model_cls, frozenset())
        assert non_null_opt <= py_fields
        assert nullable_opt <= py_fields
        assert not (non_null_opt & nullable_opt)

    slice_source = SLICE_IM_TYPES_PATH.read_text(encoding="utf-8")
    assert "./generatedImTypes" in slice_source
    for _, interface_name in EXPORTED_IM_MODELS:
        assert re.search(rf"\b{interface_name}\b", slice_source)
        assert not re.search(rf"export\s+interface\s+{interface_name}\b", slice_source), (
            f"imTypes.ts must not hand-define {interface_name}; "
            "modify application/im/protocol/wire_models.py and run `python -m application.im.protocol.sync_types`"
        )
    for alias_name, _ in EXPORTED_IM_ALIASES:
        assert re.search(rf"\b{alias_name}\b", slice_source)
        assert not re.search(rf"export\s+type\s+{alias_name}\b", slice_source)

    storage_source = IM_STORAGE_MODELS_PATH.read_text(encoding="utf-8")
    assert "def to_summary_dict" not in storage_source
    assert "def to_message_dict" not in storage_source


def test_sync_im_types_writes_and_detects_drift(tmp_path: Path) -> None:
    target = tmp_path / "generatedImTypes.ts"
    assert sync_im_types(check=True, types_path=target) is False
    assert sync_im_types(check=False, types_path=target) is True
    assert sync_im_types(check=True, types_path=target) is True

    original = target.read_text(encoding="utf-8")
    target.write_text("export interface ImMessage {}\n", encoding="utf-8")
    assert sync_im_types(check=True, types_path=target) is False
    target.write_text(original, encoding="utf-8")
    assert sync_im_types(check=True, types_path=target) is True
