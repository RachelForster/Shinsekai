from __future__ import annotations

from pathlib import Path
import threading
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
from config.models.system_settings import SystemConfig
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
        "shinsekai://pair?v=1&eid=abcdef1234567890&relay=https://&code=12345678&exp=12345",
        "shinsekai://pair?v=1&eid=abcdef1234567890&relay=https%3A%2F%2F%5B&code=12345678&exp=12345",
        "shinsekai://pair?v=1&eid=abcdef1234567890&relay=https://:443/&code=12345678&exp=12345",
        "shinsekai://pair?v=1&eid=abcdef1234567890&relay=https://r.example:99999/&code=12345678&exp=12345",
        "shinsekai://pair?v=1&eid=abcdef1234567890&code=12345678&exp=12345",
        "shinsekai://pair?v=1&eid=abcdef1234567890&addr=192.168.1.25:51234&rqp=7842&code=12345678&exp=12345",
        "shinsekai://pair?v=1&eid=abcdef1234567890&relay=https://r.example/&rqp=notint&code=12345678&exp=12345",
        "shinsekai://pair?v=1&eid=abcdef1234567890&addr=not-an-ip&code=12345678&exp=12345",
        "shinsekai://pair?v=1&eid=abcdef1234567890&relay=https://r.example/&code=12345678&exp=notint",
    ):
        with pytest.raises(AppError) as exc_info:
            validate_pairing_uri(bad_uri)
        assert exc_info.value.error_code == "remote_pairing_uri_invalid"

    relay_with_quic = (
        "shinsekai://pair?v=1&eid=abcdef1234567890"
        f"&relay={DEFAULT_IROH_RELAY_URL}&rqp=9000"
        "&code=secret_pair_code_123&exp=1999999999"
    )
    assert validate_pairing_uri(relay_with_quic) == relay_with_quic

    relay_disabled_direct = (
        "shinsekai://pair?v=1&eid=abcdef1234567890"
        "&addr=192.168.1.25:51234&code=secret_pair_code_123&exp=1999999999"
    )
    assert validate_pairing_uri(relay_disabled_direct) == relay_disabled_direct


def test_remote_config_concurrent_patches_and_write_failure_atomicity(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        cfg_mgr = SimpleNamespace(
            config=SimpleNamespace(system_config=SystemConfig()),
            active_backend=None,
            save_system_config=lambda: None,
        )
        state = SimpleNamespace(stores=stores, config_manager=cfg_mgr)

        barrier = threading.Barrier(2)
        errors: list[Exception] = []

        def _worker(patch: dict[str, object]) -> None:
            try:
                barrier.wait(timeout=5)
                save_remote_access_config(state, patch)
            except Exception as exc:  # pragma: no cover
                errors.append(exc)

        t1 = threading.Thread(target=_worker, args=({"enabled": True},))
        t2 = threading.Thread(target=_worker, args=({"deviceName": "Studio PC"},))
        t1.start()
        t2.start()
        t1.join(timeout=5)
        t2.join(timeout=5)
        assert errors == []

        persisted = get_remote_access_config(state)
        assert persisted.enabled is True
        assert persisted.device_name == "Studio PC"
        assert cfg_mgr.config.system_config.remote_access == persisted

        # Failed store write must leave memory and disk unchanged.
        def _boom(*_args, **_kwargs) -> None:
            raise OSError("disk full")

        monkeypatch.setattr("core.storage.file_store.durable_rename", _boom)
        with pytest.raises(OSError):
            save_remote_access_config(state, {"deviceName": "Should Not Commit"})
        assert cfg_mgr.config.system_config.remote_access.device_name == "Studio PC"
        assert get_remote_access_config(state).device_name == "Studio PC"

        # ConfigManager-only fallback must roll back in-memory state if save_system_config fails.
        fallback_mgr = SimpleNamespace(
            config=SimpleNamespace(system_config=SystemConfig()),
            active_backend=None,
            save_system_config=lambda: (_ for _ in ()).throw(OSError("fallback failed")),
        )
        fallback_state = SimpleNamespace(stores=None, config_manager=fallback_mgr)
        with pytest.raises(OSError):
            save_remote_access_config(fallback_state, {"enabled": True})
        assert fallback_mgr.config.system_config.remote_access.enabled is False
    finally:
        stores.close()


def test_revoke_paired_device_handles_concurrent_delete_without_second_read(
    tmp_path: Path,
) -> None:
    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        register_paired_device(
            SimpleNamespace(stores=stores, config_manager=None),
            endpoint_id="endpoint-concurrent-1",
            device_name="Phone A",
        )
        backing = stores.paired_devices

        class _RacyDeleteStore:
            def __getattr__(self, item: str):
                return getattr(backing, item)

            def revoke(self, endpoint_id: str):
                return backing.revoke(endpoint_id)

            def get(self, _endpoint_id: str):
                return None

        racy_state = SimpleNamespace(
            stores=SimpleNamespace(paired_devices=_RacyDeleteStore()),
            config_manager=None,
        )
        payload = revoke_paired_device(racy_state, endpoint_id="endpoint-concurrent-1")
        assert payload["endpointId"] == "endpoint-concurrent-1"
        assert payload["revoked"] is True
    finally:
        stores.close()
