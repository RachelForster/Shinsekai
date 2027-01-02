from __future__ import annotations

from pathlib import Path
import time

from config.models.remote_access import PairedDevicesDocument
from core.storage.codecs import PydanticYamlCodec
from core.storage.file_store import FileDocumentStore
from core.storage.in_memory import InMemoryDocumentStore
from core.storage.migrations.main_db import MAIN_DB_MIGRATIONS
from core.storage.sqlite_engine import SqliteEngine
from core.storage.stores.paired_device_store import YamlPairedDeviceStore


def _make_yaml_store(tmp_path: Path) -> YamlPairedDeviceStore:
    doc_store = FileDocumentStore(
        "settings.paired_devices",
        tmp_path / "paired_devices.yaml",
        PydanticYamlCodec(PairedDevicesDocument),
    )
    return YamlPairedDeviceStore(doc_store)


def test_paired_devices_do_not_create_main_db_table(tmp_path: Path) -> None:
    engine = SqliteEngine("db.main", tmp_path / "shinsekai.db", migrations=MAIN_DB_MIGRATIONS)
    try:
        engine.migrate()
        with engine.read_connection() as conn:
            tables = {
                row[0]
                for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
            }
        assert "paired_devices" not in tables
    finally:
        engine.close()


def test_paired_device_store_crud_revoke_and_reauthorize(tmp_path: Path) -> None:
    store = _make_yaml_store(tmp_path)
    try:
        status = store.status()
        assert status.healthy is True
        assert status.kind == "yaml"
        assert "rows=0" in status.detail

        created = store.register_or_update("peer-alpha-001", "Pixel 9 Pro", now=1000)
        assert created.endpoint_id == "peer-alpha-001"
        assert created.device_name == "Pixel 9 Pro"
        assert created.paired_at == 1000
        assert created.last_seen_at == 1000
        assert created.revoked is False
        assert (tmp_path / "paired_devices.yaml").is_file()

        assert store.touch_last_seen("peer-alpha-001", now=1200) is True
        fetched = store.get("peer-alpha-001")
        assert fetched is not None
        assert fetched.paired_at == 1000
        assert fetched.last_seen_at == 1200

        assert store.list_active_endpoint_ids() == ["peer-alpha-001"]

        revoked = store.revoke("peer-alpha-001")
        assert revoked is not None and revoked.revoked is True
        assert store.revoke("missing-peer") is None
        assert store.list_active_endpoint_ids() == []
        fetched_revoked = store.get("peer-alpha-001")
        assert fetched_revoked is not None and fetched_revoked.revoked is True

        # Revoked devices cannot have last_seen updated until re-paired.
        assert store.touch_last_seen("peer-alpha-001", now=1300) is False

        re_paired = store.register_or_update("peer-alpha-001", "Pixel 9 Renamed", now=1400)
        assert re_paired.revoked is False
        assert re_paired.paired_at == 1000
        assert re_paired.last_seen_at == 1400
        assert re_paired.device_name == "Pixel 9 Renamed"

        # Reloading from paired_devices.yaml preserves the in-memory table state.
        reloaded = _make_yaml_store(tmp_path)
        assert reloaded.get("peer-alpha-001") == re_paired

        assert store.delete("peer-alpha-001") is True
        assert store.delete("peer-alpha-001") is False
        assert store.get("peer-alpha-001") is None
    finally:
        store.close()


def test_paired_device_store_reloads_when_yaml_changes_on_disk(tmp_path: Path) -> None:
    yaml_path = tmp_path / "paired_devices.yaml"
    store = _make_yaml_store(tmp_path)
    external = _make_yaml_store(tmp_path)
    try:
        store.register_or_update("peer-first", "Phone A", now=1000)
        assert store.list_active_endpoint_ids() == ["peer-first"]

        # Bump file mtime/size via a second writer to ensure revision reload invalidates memory cache.
        time.sleep(0.02)
        external.register_or_update("peer-second", "Phone B", now=2000)
        assert store.list_active_endpoint_ids() == ["peer-second", "peer-first"]
        assert yaml_path.is_file()
    finally:
        external.close()
        store.close()


def test_paired_device_store_works_with_in_memory_document_store() -> None:
    store = YamlPairedDeviceStore(
        InMemoryDocumentStore("settings.paired_devices", PairedDevicesDocument)
    )
    store.register_or_update("peer-mem-1", "Memory Phone", now=500)
    assert store.status().kind == "memory"
    assert store.list_active_endpoint_ids() == ["peer-mem-1"]
    store.close()


def test_paired_device_store_does_not_mutate_memory_if_flush_fails(tmp_path: Path) -> None:
    doc_store = FileDocumentStore(
        "settings.paired_devices",
        tmp_path / "paired_devices.yaml",
        PydanticYamlCodec(PairedDevicesDocument),
    )
    store = YamlPairedDeviceStore(doc_store)
    store.register_or_update("peer-safe-1", "Phone Safe", now=500)

    def _boom(_doc: PairedDevicesDocument) -> str:
        raise OSError("disk full")

    doc_store.save = _boom  # type: ignore[method-assign]
    try:
        try:
            store.revoke("peer-safe-1")
            raise AssertionError("expected OSError")
        except OSError:
            pass
        assert store.get("peer-safe-1") is not None
        assert store.get("peer-safe-1").revoked is False
    finally:
        store.close()
