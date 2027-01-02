"""Pure Pydantic models for P2P remote mobile access and paired device records."""

from __future__ import annotations

from typing import Any
from urllib.parse import urlsplit, urlunsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator

from config.models.common import DefaultIfNone

DEFAULT_IROH_RELAY_URL = "https://www.dreemurr.com.cn/shinsekai/service/"
DEFAULT_IROH_RELAY_QUIC_PORT = 7842
DEFAULT_P2P_BOOTSTRAP_URL = ""


def _normalize_http_url(
    raw: Any,
    *,
    ensure_trailing_slash: bool,
    field_name: str,
) -> str:
    value = str(raw or "").strip()
    if not value:
        return ""
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in value):
        raise ValueError(f"{field_name} contains control characters")
    try:
        parsed = urlsplit(value)
        port = parsed.port
    except ValueError as exc:
        raise ValueError(f"{field_name} must be a valid http or https URL") from exc
    scheme = parsed.scheme.lower()
    if (
        scheme not in {"http", "https"}
        or not parsed.netloc
        or not parsed.hostname
        or (port is not None and not (1 <= port <= 65535))
    ):
        raise ValueError(f"{field_name} must be a valid http or https URL")
    path = parsed.path or "/"
    if ensure_trailing_slash and not parsed.query and not path.endswith("/"):
        path = f"{path}/"
    return urlunsplit((scheme, parsed.netloc, path, parsed.query, ""))


class RemoteAccessConfig(BaseModel):
    """Declarative desktop P2P remote-access settings persisted inside SystemConfig."""

    enabled: DefaultIfNone[bool] = Field(
        default=False,
        description="Whether P2P remote access listener starts automatically on desktop.",
    )
    device_name: DefaultIfNone[str] = Field(
        default="",
        description="Optional human-readable desktop name shown in pairing QR payloads.",
    )
    bootstrap_url: DefaultIfNone[str] = Field(
        default=DEFAULT_P2P_BOOTSTRAP_URL,
        description="Optional bootstrap manifest URL for iroh relay discovery.",
    )
    custom_relay_enabled: DefaultIfNone[bool] = Field(
        default=False,
        description="Whether to override default/bootstrap relays with a custom relay URL.",
    )
    custom_relay_url: DefaultIfNone[str] = Field(
        default="",
        description="Custom iroh-relay HTTPS URL (trailing slash enforced).",
    )
    custom_relay_quic_port: DefaultIfNone[int] = Field(
        default=DEFAULT_IROH_RELAY_QUIC_PORT,
        description="QUIC Address Discovery (QAD) UDP port for custom relay (0 disables QAD).",
    )

    @field_validator("device_name", mode="before")
    @classmethod
    def _clean_device_name(cls, value: Any) -> str:
        text = str(value or "").strip()
        if any(ord(ch) < 32 or ord(ch) == 127 for ch in text):
            raise ValueError("device_name contains control characters")
        return text[:128]

    @field_validator("bootstrap_url", mode="before")
    @classmethod
    def _validate_bootstrap_url(cls, value: Any) -> str:
        return _normalize_http_url(
            value,
            ensure_trailing_slash=False,
            field_name="bootstrap_url",
        )

    @field_validator("custom_relay_url", mode="before")
    @classmethod
    def _validate_custom_relay_url(cls, value: Any) -> str:
        return _normalize_http_url(
            value,
            ensure_trailing_slash=True,
            field_name="custom_relay_url",
        )

    @field_validator("custom_relay_quic_port", mode="before")
    @classmethod
    def _validate_quic_port(cls, value: Any) -> int:
        if value is None or value == "":
            return DEFAULT_IROH_RELAY_QUIC_PORT
        port = int(value)
        if port < 0 or port > 65535:
            raise ValueError("custom_relay_quic_port must be between 0 and 65535")
        return port


class PairedDeviceRecord(BaseModel):
    """Immutable projection of a paired mobile endpoint persisted in YAML."""

    model_config = ConfigDict(frozen=True)

    endpoint_id: str
    device_name: str
    paired_at: int
    last_seen_at: int
    revoked: bool = False


class PairedDevicesDocument(BaseModel):
    """YAML document storing authorized/revoked mobile endpoints."""

    devices: DefaultIfNone[list[PairedDeviceRecord]] = Field(
        default_factory=list,
        description="Authorized or revoked P2P mobile endpoints indexed in memory.",
    )


__all__ = [
    "DEFAULT_IROH_RELAY_QUIC_PORT",
    "DEFAULT_IROH_RELAY_URL",
    "DEFAULT_P2P_BOOTSTRAP_URL",
    "PairedDeviceRecord",
    "PairedDevicesDocument",
    "RemoteAccessConfig",
]
