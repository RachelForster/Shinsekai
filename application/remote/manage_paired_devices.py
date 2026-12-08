"""Application use cases for P2P remote access settings and paired devices."""

from __future__ import annotations

from collections.abc import Mapping
import re
import threading
from typing import Any, Protocol

from pydantic import ValidationError

from config.models.remote_access import (
    DEFAULT_IROH_RELAY_QUIC_PORT,
    DEFAULT_IROH_RELAY_URL,
    PairedDeviceRecord,
    RemoteAccessConfig,
)
from config.models.system_settings import SystemConfig
from sdk.exception import AppError
from sdk.host.path_utils import reject_control_chars

_ENDPOINT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,128}$")

_PATCH_FIELD_ALIASES: dict[str, str] = {
    "enabled": "enabled",
    "deviceName": "device_name",
    "device_name": "device_name",
    "bootstrapUrl": "bootstrap_url",
    "bootstrap_url": "bootstrap_url",
    "customRelayEnabled": "custom_relay_enabled",
    "custom_relay_enabled": "custom_relay_enabled",
    "customRelayUrl": "custom_relay_url",
    "custom_relay_url": "custom_relay_url",
    "customRelayQuicPort": "custom_relay_quic_port",
    "custom_relay_quic_port": "custom_relay_quic_port",
}


_REMOTE_CONFIG_LOCK = threading.RLock()


def remote_config_lock() -> threading.RLock:
    """Return the re-entrant lock serializing ``SystemConfig.remote_access`` updates."""
    return _REMOTE_CONFIG_LOCK


def merge_preserved_remote_access(
    state: Any,
    raw_system_body: Mapping[str, Any] | None,
) -> dict[str, Any]:
    """Return a copy of a raw system-config payload preserving existing ``remote_access`` when omitted."""
    body = dict(raw_system_body or {})
    if body.get("remote_access") is None:
        body["remote_access"] = get_remote_access_config(state).model_dump(mode="python")
    return body


class PairedDeviceCatalogPort(Protocol):
    """Narrow storage port for authorized P2P client devices."""

    def list_all(self, *, include_revoked: bool = True) -> list[PairedDeviceRecord]: ...

    def list_active_endpoint_ids(self) -> list[str]: ...

    def get(self, endpoint_id: str) -> PairedDeviceRecord | None: ...

    def register_or_update(
        self,
        endpoint_id: str,
        device_name: str,
        *,
        now: int | None = None,
    ) -> PairedDeviceRecord: ...

    def touch_last_seen(self, endpoint_id: str, *, now: int | None = None) -> bool: ...

    def revoke(self, endpoint_id: str) -> PairedDeviceRecord | None: ...

    def delete(self, endpoint_id: str) -> bool: ...


def _paired_device_store(state: Any) -> PairedDeviceCatalogPort:
    stores = getattr(state, "stores", None)
    store = getattr(stores, "paired_devices", None)
    if store is None:
        raise AppError(
            "remote_store_unavailable",
            http_status=503,
            fallback_message="Paired device store is unavailable",
        )
    return store


def _system_settings_store(state: Any) -> Any:
    stores = getattr(state, "stores", None)
    return getattr(stores, "system_settings", None)


def _extract_remote_access(system_cfg: SystemConfig) -> RemoteAccessConfig:
    remote = getattr(system_cfg, "remote_access", None)
    if isinstance(remote, RemoteAccessConfig):
        return remote
    return RemoteAccessConfig.model_validate(remote or {})


def _merge_remote_access(
    current_sys: SystemConfig,
    patch: Mapping[str, Any],
) -> tuple[SystemConfig, RemoteAccessConfig]:
    current_remote = _extract_remote_access(current_sys)
    merged = current_remote.model_dump(mode="python")
    for raw_key, value in dict(patch or {}).items():
        canonical = _PATCH_FIELD_ALIASES.get(str(raw_key))
        if canonical is not None:
            merged[canonical] = value
    try:
        validated = RemoteAccessConfig.model_validate(merged)
    except (ValidationError, ValueError) as exc:
        raise AppError(
            "remote_config_invalid",
            {"detail": str(exc)},
            fallback_message=str(exc),
            http_status=400,
        ) from exc
    next_sys = current_sys.model_copy(update={"remote_access": validated})
    return next_sys, validated


def _publish_config_manager_system_config(cfg_mgr: Any, persisted_sys: SystemConfig) -> None:
    if cfg_mgr is None or getattr(cfg_mgr, "config", None) is None:
        return
    published = persisted_sys
    existing = getattr(cfg_mgr.config, "system_config", None)
    geometry = str(getattr(existing, "chat_window_geometry_b64", "") or "")
    if geometry and not persisted_sys.chat_window_geometry_b64:
        published = persisted_sys.model_copy(
            update={"chat_window_geometry_b64": geometry}
        )
    cfg_mgr.config.system_config = published


def _current_system_config(state: Any) -> SystemConfig:
    system_store = _system_settings_store(state)
    if system_store is not None:
        return system_store.get()
    cfg_mgr = getattr(state, "config_manager", None)
    with _REMOTE_CONFIG_LOCK:
        if cfg_mgr is not None and getattr(cfg_mgr, "config", None) is not None:
            return cfg_mgr.config.system_config
    return SystemConfig()


def get_remote_access_config(state: Any) -> RemoteAccessConfig:
    """Return the persisted desktop P2P remote-access configuration."""
    return _extract_remote_access(_current_system_config(state))


def save_remote_access_config(
    state: Any,
    patch: Mapping[str, Any],
) -> RemoteAccessConfig:
    """Validate, merge, and atomically persist updates to ``SystemConfig.remote_access``."""
    system_store = _system_settings_store(state)
    cfg_mgr = getattr(state, "config_manager", None)
    with _REMOTE_CONFIG_LOCK:
        if system_store is not None:
            validated_box: list[RemoteAccessConfig] = []

            def _mutator(current_sys: SystemConfig) -> SystemConfig:
                next_sys, validated = _merge_remote_access(current_sys, patch)
                validated_box.clear()
                validated_box.append(validated)
                return next_sys

            persisted_sys = system_store.update(_mutator)
            _publish_config_manager_system_config(cfg_mgr, persisted_sys)
            return validated_box[0]

        if cfg_mgr is not None and getattr(cfg_mgr, "config", None) is not None:
            previous_sys = cfg_mgr.config.system_config
            next_sys, validated = _merge_remote_access(previous_sys, patch)
            backend = getattr(cfg_mgr, "active_backend", None)
            if backend is not None:
                backend.save_system_config(next_sys)
                cfg_mgr.config.system_config = next_sys
                return validated
            cfg_mgr.config.system_config = next_sys
            try:
                cfg_mgr.save_system_config()
            except Exception:
                cfg_mgr.config.system_config = previous_sys
                raise
            return validated

        _, validated = _merge_remote_access(SystemConfig(), patch)
        return validated


def remote_access_config_to_payload(
    cfg: RemoteAccessConfig,
    *,
    lan_hint: str = "",
) -> dict[str, Any]:
    """Project ``RemoteAccessConfig`` to a camelCase bridge payload."""
    return {
        "enabled": bool(cfg.enabled),
        "deviceName": str(cfg.device_name or ""),
        "bootstrapUrl": str(cfg.bootstrap_url or ""),
        "customRelayEnabled": bool(cfg.custom_relay_enabled),
        "customRelayUrl": str(cfg.custom_relay_url or ""),
        "customRelayQuicPort": int(cfg.custom_relay_quic_port),
        "defaultRelayUrl": DEFAULT_IROH_RELAY_URL,
        "defaultRelayQuicPort": DEFAULT_IROH_RELAY_QUIC_PORT,
        "lanHint": str(lan_hint or "").strip(),
    }


def paired_device_to_payload(record: PairedDeviceRecord) -> dict[str, Any]:
    """Project ``PairedDeviceRecord`` to a camelCase bridge payload."""
    return {
        "endpointId": record.endpoint_id,
        "deviceName": record.device_name,
        "pairedAt": int(record.paired_at),
        "lastSeenAt": int(record.last_seen_at),
        "revoked": bool(record.revoked),
    }


def _validate_endpoint_id(endpoint_id: str) -> str:
    try:
        cleaned = reject_control_chars(str(endpoint_id or "").strip(), field="endpoint_id")
    except ValueError as exc:
        raise AppError(
            "remote_invalid_endpoint_id",
            http_status=400,
            fallback_message="Invalid endpointId",
        ) from exc
    if not _ENDPOINT_ID_RE.fullmatch(cleaned):
        raise AppError(
            "remote_invalid_endpoint_id",
            http_status=400,
            fallback_message="Invalid endpointId",
        )
    return cleaned


def list_paired_devices(
    state: Any,
    *,
    include_revoked: bool = True,
) -> list[dict[str, Any]]:
    """Return all paired mobile device records ordered by activity."""
    store = _paired_device_store(state)
    return [paired_device_to_payload(item) for item in store.list_all(include_revoked=include_revoked)]


def list_active_endpoint_ids(state: Any) -> list[str]:
    """Return active (non-revoked) mobile endpoint IDs."""
    return _paired_device_store(state).list_active_endpoint_ids()


def register_paired_device(
    state: Any,
    *,
    endpoint_id: str,
    device_name: str,
) -> dict[str, Any]:
    """Authorize (or re-authorize) a mobile endpoint after pairing verification."""
    cleaned_id = _validate_endpoint_id(endpoint_id)
    try:
        cleaned_name = reject_control_chars(str(device_name or "").strip(), field="device_name")[:128]
    except ValueError:
        cleaned_name = "Mobile Device"
    record = _paired_device_store(state).register_or_update(
        cleaned_id,
        cleaned_name or "Mobile Device",
    )
    return paired_device_to_payload(record)


def touch_paired_device_seen(state: Any, *, endpoint_id: str) -> bool:
    """Update ``last_seen_at`` when an authorized mobile device reconnects."""
    cleaned_id = _validate_endpoint_id(endpoint_id)
    return _paired_device_store(state).touch_last_seen(cleaned_id)


def revoke_paired_device(state: Any, *, endpoint_id: str) -> dict[str, Any]:
    """Mark a paired mobile endpoint revoked so subsequent reconnects fail closed."""
    cleaned_id = _validate_endpoint_id(endpoint_id)
    revoked = _paired_device_store(state).revoke(cleaned_id)
    if revoked is None:
        raise AppError(
            "remote_device_not_found",
            {"endpointId": cleaned_id},
            fallback_message="Paired device not found",
            http_status=404,
        )
    return paired_device_to_payload(revoked)


def delete_paired_device(state: Any, *, endpoint_id: str) -> bool:
    """Permanently delete a paired device record from the YAML store."""
    cleaned_id = _validate_endpoint_id(endpoint_id)
    deleted = _paired_device_store(state).delete(cleaned_id)
    if not deleted:
        raise AppError(
            "remote_device_not_found",
            {"endpointId": cleaned_id},
            fallback_message="Paired device not found",
            http_status=404,
        )
    return True
