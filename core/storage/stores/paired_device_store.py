"""YAML-backed in-memory table store for authorized mobile iroh endpoints."""

from __future__ import annotations

import threading
import time

from config.models.remote_access import PairedDeviceRecord, PairedDevicesDocument
from sdk.adapters.storage import BackendStatus, DocumentStore


def _clean_endpoint_id(endpoint_id: str) -> str:
    cleaned = str(endpoint_id or "").strip()
    if not cleaned:
        raise ValueError("endpoint_id is required")
    return cleaned


def _clean_device_name(device_name: str) -> str:
    cleaned = str(device_name or "").strip()[:128]
    return cleaned or "Mobile Device"


def _sort_key(record: PairedDeviceRecord) -> tuple[bool, int, str]:
    return (record.revoked, -int(record.last_seen_at), record.endpoint_id)


class YamlPairedDeviceStore:
    """Manage authorized and revoked mobile iroh endpoints via an in-memory table persisted to YAML."""

    def __init__(
        self,
        document_store: DocumentStore[PairedDevicesDocument],
        *,
        name: str = "catalog.paired_devices",
    ) -> None:
        self._store = document_store
        self._name = str(name or "").strip() or "catalog.paired_devices"
        self._lock = threading.RLock()
        self._table: dict[str, PairedDeviceRecord] = {}
        self._synced_revision: str = ""
        self._initialized = False

    @property
    def name(self) -> str:
        return self._name

    def _sync_locked(self) -> None:
        current_revision = self._store.revision
        if self._initialized and current_revision == self._synced_revision:
            return
        document = self._store.get()
        rebuilt: dict[str, PairedDeviceRecord] = {}
        for item in document.devices:
            cleaned_id = str(item.endpoint_id or "").strip()
            if not cleaned_id:
                continue
            rebuilt[cleaned_id] = PairedDeviceRecord(
                endpoint_id=cleaned_id,
                device_name=_clean_device_name(item.device_name),
                paired_at=int(item.paired_at),
                last_seen_at=int(item.last_seen_at),
                revoked=bool(item.revoked),
            )
        self._table = rebuilt
        self._synced_revision = self._store.revision
        self._initialized = True

    def _flush_table_locked(self, table: dict[str, PairedDeviceRecord]) -> None:
        ordered = sorted(table.values(), key=_sort_key)
        self._synced_revision = self._store.save(PairedDevicesDocument(devices=ordered))
        self._initialized = True

    def status(self) -> BackendStatus:
        doc_status = self._store.status()
        if not doc_status.healthy:
            return BackendStatus(
                name=self._name,
                kind=doc_status.kind,
                location=doc_status.location,
                healthy=False,
                schema_version=doc_status.schema_version,
                detail=doc_status.detail,
            )
        with self._lock:
            self._sync_locked()
            count = len(self._table)
        return BackendStatus(
            name=self._name,
            kind=doc_status.kind,
            location=doc_status.location,
            healthy=True,
            schema_version=doc_status.schema_version,
            detail=f"file=paired_devices.yaml rows={count}",
        )

    def close(self) -> None:
        with self._lock:
            self._table.clear()
            self._synced_revision = ""
            self._initialized = False
        self._store.close()

    def get(self, endpoint_id: str) -> PairedDeviceRecord | None:
        cleaned = str(endpoint_id or "").strip()
        if not cleaned:
            return None
        with self._lock:
            self._sync_locked()
            return self._table.get(cleaned)

    def list_all(self, *, include_revoked: bool = True) -> list[PairedDeviceRecord]:
        with self._lock:
            self._sync_locked()
            records = (
                self._table.values()
                if include_revoked
                else (item for item in self._table.values() if not item.revoked)
            )
            return sorted(records, key=_sort_key)

    def list_active_endpoint_ids(self) -> list[str]:
        with self._lock:
            self._sync_locked()
            active = sorted(
                (item for item in self._table.values() if not item.revoked),
                key=lambda item: (-int(item.last_seen_at), item.endpoint_id),
            )
            return [item.endpoint_id for item in active]

    def register_or_update(
        self,
        endpoint_id: str,
        device_name: str,
        *,
        now: int | None = None,
    ) -> PairedDeviceRecord:
        cleaned_id = _clean_endpoint_id(endpoint_id)
        cleaned_name = _clean_device_name(device_name)
        ts = int(now if now is not None else time.time())
        with self._lock:
            self._sync_locked()
            existing = self._table.get(cleaned_id)
            paired_at = int(existing.paired_at) if existing is not None else ts
            record = PairedDeviceRecord(
                endpoint_id=cleaned_id,
                device_name=cleaned_name,
                paired_at=paired_at,
                last_seen_at=ts,
                revoked=False,
            )
            next_table = dict(self._table)
            next_table[cleaned_id] = record
            self._flush_table_locked(next_table)
            self._table = next_table
            return record

    def touch_last_seen(self, endpoint_id: str, *, now: int | None = None) -> bool:
        cleaned_id = str(endpoint_id or "").strip()
        if not cleaned_id:
            return False
        ts = int(now if now is not None else time.time())
        with self._lock:
            self._sync_locked()
            existing = self._table.get(cleaned_id)
            if existing is None or existing.revoked:
                return False
            next_table = dict(self._table)
            next_table[cleaned_id] = existing.model_copy(update={"last_seen_at": ts})
            self._flush_table_locked(next_table)
            self._table = next_table
            return True

    def revoke(self, endpoint_id: str) -> PairedDeviceRecord | None:
        cleaned_id = str(endpoint_id or "").strip()
        if not cleaned_id:
            return None
        with self._lock:
            self._sync_locked()
            existing = self._table.get(cleaned_id)
            if existing is None:
                return None
            if existing.revoked:
                return existing
            updated = existing.model_copy(update={"revoked": True})
            next_table = dict(self._table)
            next_table[cleaned_id] = updated
            self._flush_table_locked(next_table)
            self._table = next_table
            return updated

    def delete(self, endpoint_id: str) -> bool:
        cleaned_id = str(endpoint_id or "").strip()
        if not cleaned_id:
            return False
        with self._lock:
            self._sync_locked()
            if cleaned_id not in self._table:
                return False
            next_table = dict(self._table)
            next_table.pop(cleaned_id, None)
            self._flush_table_locked(next_table)
            self._table = next_table
            return True


__all__ = ["YamlPairedDeviceStore"]
