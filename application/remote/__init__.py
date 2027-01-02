"""Application use cases for P2P remote mobile access and paired device governance."""

from application.remote.create_pairing_session import (
    build_pairing_qr_payload,
    validate_pairing_uri,
)
from application.remote.manage_paired_devices import (
    delete_paired_device,
    get_remote_access_config,
    list_active_endpoint_ids,
    list_paired_devices,
    paired_device_to_payload,
    register_paired_device,
    remote_access_config_to_payload,
    revoke_paired_device,
    save_remote_access_config,
    touch_paired_device_seen,
)

__all__ = [
    "build_pairing_qr_payload",
    "delete_paired_device",
    "get_remote_access_config",
    "list_active_endpoint_ids",
    "list_paired_devices",
    "paired_device_to_payload",
    "register_paired_device",
    "remote_access_config_to_payload",
    "revoke_paired_device",
    "save_remote_access_config",
    "touch_paired_device_seen",
    "validate_pairing_uri",
]
