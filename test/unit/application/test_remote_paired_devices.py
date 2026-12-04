from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest

from application.remote import (
    build_pairing_qr_payload,
    delete_paired_device,
    get_remote_access_config,
    list_active_endpoint_ids,
    list_paired_devices,
    register_paired_device,
    revoke_paired_device,
    save_remote_access_config,
    touch_paired_device_seen,
    validate_pairing_uri,
)
from application.runtime.stores import build_app_stores
from config.models.remote_access import (
    DEFAULT_IROH_RELAY_QUIC_PORT,
    DEFAULT_IROH_RELAY_URL,
)
from sdk.exception import AppError


def _make_state(tmp_path: Path):
    stores = build_app_stores(tmp_path, bind_globals=False)
    state = SimpleNamespace(stores=stores, config_manager=None)
    return stores, state


def test_remote_access_config_defaults_and_updates(tmp_path: Path) -> None:
    stores, state = _make_state(tmp_path)
    try:
        initial = get_remote_access_config(state)
        assert initial.enabled is False
        assert initial.custom_relay_quic_port == DEFAULT_IROH_RELAY_QUIC_PORT

        updated = save_remote_access_config(
            state,
            {
                "enabled": True,
                "deviceName": "Desktop Rig",
                "customRelayEnabled": True,
                "customRelayUrl": "https://relay.example.org/iroh",
                "customRelayQuicPort": 7842,
            },
        )
        assert updated.enabled is True
        assert updated.device_name == "Desktop Rig"
        assert updated.custom_relay_enabled is True
        # Trailing slash is enforced on relay URLs for subpath compatibility.
        assert updated.custom_relay_url == "https://relay.example.org/iroh/"
        assert get_remote_access_config(state).enabled is True

        with pytest.raises(AppError) as exc_info:
            save_remote_access_config(state, {"customRelayUrl": "ftp://bad.example.org/"})
        assert exc_info.value.error_code == "remote_config_invalid"
    finally:
        stores.close()


def test_paired_device_use_cases_lifecycle(tmp_path: Path) -> None:
    stores, state = _make_state(tmp_path)
    try:
        reg = register_paired_device(
            state,
            endpoint_id="endpoint-mobile-1234",
            device_name="Xiaomi 14",
        )
        assert reg["endpointId"] == "endpoint-mobile-1234"
        assert reg["revoked"] is False
        assert list_active_endpoint_ids(state) == ["endpoint-mobile-1234"]
        assert touch_paired_device_seen(state, endpoint_id="endpoint-mobile-1234") is True

        revoked = revoke_paired_device(state, endpoint_id="endpoint-mobile-1234")
        assert revoked["revoked"] is True
        assert list_active_endpoint_ids(state) == []
        assert len(list_paired_devices(state, include_revoked=True)) == 1
        assert list_paired_devices(state, include_revoked=False) == []

        assert delete_paired_device(state, endpoint_id="endpoint-mobile-1234") is True
        with pytest.raises(AppError) as not_found:
            revoke_paired_device(state, endpoint_id="endpoint-mobile-1234")
        assert not_found.value.error_code == "remote_device_not_found"

        with pytest.raises(AppError) as bad_id:
            register_paired_device(state, endpoint_id="../bad", device_name="Phone")
        assert bad_id.value.error_code == "remote_invalid_endpoint_id"
    finally:
        stores.close()


def test_validate_pairing_uri_and_qr_payload() -> None:
    valid_uri = (
        "shinsekai://pair?v=1&eid=abcdef1234567890"
        f"&relay={DEFAULT_IROH_RELAY_URL}"
        "&code=secret_pair_code_123&exp=1999999999&lan=192.168.1.50:8787&name=PC"
    )
    assert validate_pairing_uri(valid_uri) == valid_uri

    payload = build_pairing_qr_payload(valid_uri, qr_generator=lambda u: f"qr:{u}")
    assert payload == {"uri": valid_uri, "qrCodeDataUrl": f"qr:{valid_uri}"}

    for bad_uri in (
        "",
        "http://example.com/pair",
        "shinsekai://pair?v=2&eid=abcdef1234567890&relay=https://r.example/&code=12345678&exp=12345",
        "shinsekai://pair?v=1&eid=short&relay=https://r.example/&code=12345678&exp=12345",
        "shinsekai://pair?v=1&eid=abcdef1234567890&relay=ws://r.example/&code=12345678&exp=12345",
        "shinsekai://pair?v=1&eid=abcdef1234567890&relay=https://r.example/&code=12345678&exp=notint",
    ):
        with pytest.raises(AppError) as exc_info:
            validate_pairing_uri(bad_uri)
        assert exc_info.value.error_code == "remote_pairing_uri_invalid"
