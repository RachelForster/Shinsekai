"""Contract guard: Python ApiConfig/SystemConfig/RemoteAccessConfig fields match TypeScript DTOs."""

from __future__ import annotations

from pathlib import Path
import re

from config.models.api_settings import ApiConfig
from config.models.remote_access import RemoteAccessConfig
from config.models.system_settings import SystemConfig

REPO_ROOT = Path(__file__).resolve().parents[3]
GENERATED_CONFIG_TYPES_PATH = (
    REPO_ROOT / "frontend" / "src" / "shared" / "config" / "generatedConfigTypes.ts"
)
TS_CONFIG_TYPES_PATH = (
    REPO_ROOT / "frontend" / "src" / "shared" / "platform" / "slices" / "configTypes.ts"
)


def _extract_ts_interface_fields(source: str, interface_name: str) -> set[str]:
    match = re.search(
        rf"export interface {re.escape(interface_name)}\s*\{{(.*?)\n\}}",
        source,
        re.DOTALL,
    )
    assert match is not None, (
        f"Could not locate interface {interface_name} in generatedConfigTypes.ts"
    )
    body = match.group(1)
    fields: set[str] = set()
    for line in body.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("//") or stripped.startswith("/*") or stripped.startswith("*"):
            continue
        field_match = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)\??\s*:", stripped)
        if field_match:
            fields.add(field_match.group(1))
    return fields


def _persisted_pydantic_fields(model_cls: type) -> set[str]:
    return {
        name
        for name, info in model_cls.model_fields.items()
        if info.exclude is not True
    }


def _assert_model_fields_match(
    ts_source: str,
    model_cls: type,
    ts_interface_name: str,
) -> None:
    py_fields = _persisted_pydantic_fields(model_cls)
    ts_fields = _extract_ts_interface_fields(ts_source, ts_interface_name)
    missing = sorted(py_fields - ts_fields)
    extra = sorted(ts_fields - py_fields)
    assert not missing and not extra, (
        f"{ts_interface_name} field drift between Python and TypeScript: "
        f"missing_in_ts={missing}, extra_in_ts={extra}"
    )


def test_system_config_fields_match_frontend_typescript_contract() -> None:
    generated_source = GENERATED_CONFIG_TYPES_PATH.read_text(encoding="utf-8")

    _assert_model_fields_match(generated_source, ApiConfig, "ApiConfig")
    _assert_model_fields_match(generated_source, SystemConfig, "SystemConfig")
    _assert_model_fields_match(
        generated_source, RemoteAccessConfig, "SystemRemoteAccessConfig"
    )

    slice_source = TS_CONFIG_TYPES_PATH.read_text(encoding="utf-8")
    assert "../../config/generatedConfigTypes" in slice_source, (
        "configTypes.ts must re-export generated config DTOs from ../../config/generatedConfigTypes"
    )
    for interface_name in ("ApiConfig", "SystemConfig", "SystemRemoteAccessConfig"):
        assert re.search(rf"\b{interface_name}\b", slice_source), (
            f"configTypes.ts must re-export {interface_name}"
        )
        assert not re.search(
            rf"export\s+interface\s+{interface_name}\b", slice_source
        ), (
            f"configTypes.ts must not hand-define {interface_name}; "
            "modify config/models/ and run `python -m config.models.sync` instead"
        )
