"""Contract guard: Python SystemConfig/RemoteAccessConfig fields match TypeScript DTOs."""

from __future__ import annotations

from pathlib import Path
import re

from config.models.remote_access import RemoteAccessConfig
from config.models.system_settings import SystemConfig

REPO_ROOT = Path(__file__).resolve().parents[3]
TS_CONFIG_TYPES_PATH = (
    REPO_ROOT / "frontend" / "src" / "shared" / "platform" / "slices" / "configTypes.ts"
)


def _extract_ts_interface_fields(source: str, interface_name: str) -> set[str]:
    match = re.search(
        rf"export interface {re.escape(interface_name)}\s*\{{(.*?)\n\}}",
        source,
        re.DOTALL,
    )
    assert match is not None, f"Could not locate interface {interface_name} in configTypes.ts"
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


def test_system_config_fields_match_frontend_typescript_contract() -> None:
    ts_source = TS_CONFIG_TYPES_PATH.read_text(encoding="utf-8")

    py_system_fields = _persisted_pydantic_fields(SystemConfig)
    ts_system_fields = _extract_ts_interface_fields(ts_source, "SystemConfig")
    missing_system = sorted(py_system_fields - ts_system_fields)
    extra_system = sorted(ts_system_fields - py_system_fields)
    assert not missing_system and not extra_system, (
        "SystemConfig field drift between Python and TypeScript: "
        f"missing_in_ts={missing_system}, extra_in_ts={extra_system}"
    )

    py_remote_fields = _persisted_pydantic_fields(RemoteAccessConfig)
    ts_remote_fields = _extract_ts_interface_fields(ts_source, "SystemRemoteAccessConfig")
    missing_remote = sorted(py_remote_fields - ts_remote_fields)
    extra_remote = sorted(ts_remote_fields - py_remote_fields)
    assert not missing_remote and not extra_remote, (
        "SystemRemoteAccessConfig field drift between Python and TypeScript: "
        f"missing_in_ts={missing_remote}, extra_in_ts={extra_remote}"
    )
