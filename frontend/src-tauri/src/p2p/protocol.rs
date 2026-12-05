//! Wire protocol types, error codes, length-prefixed framing, and pairing URIs.

use std::str::FromStr;

use iroh::{EndpointId, RelayUrl};
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use url::Url;

use super::PROTOCOL_VERSION;

pub const ERR_PAIR_CODE_INVALID: &str = "PAIR_CODE_INVALID";
pub const ERR_PAIR_CODE_EXPIRED: &str = "PAIR_CODE_EXPIRED";
pub const ERR_DEVICE_REVOKED: &str = "DEVICE_REVOKED";
pub const ERR_PROTOCOL_MISMATCH: &str = "PROTOCOL_MISMATCH";
pub const ERR_BRIDGE_UNAVAILABLE: &str = "BRIDGE_UNAVAILABLE";
pub const ERR_RELAY_UNREACHABLE: &str = "RELAY_UNREACHABLE";
pub const ERR_PEER_OFFLINE: &str = "PEER_OFFLINE";

/// Maximum size of a single control-stream JSON frame (64 KiB).
pub const MAX_CONTROL_FRAME_BYTES: usize = 64 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ControlMessage {
    PairRequest {
        pair_code: String,
        device_name: String,
        protocol_version: u32,
    },
    PairResponse {
        ok: bool,
        pc_name: Option<String>,
        bridge_port: Option<u16>,
        ws_port: Option<u16>,
        error_code: Option<String>,
        message: Option<String>,
    },
    AuthHello {
        protocol_version: u32,
        device_name: String,
    },
    AuthOk {
        pc_name: String,
        bridge_port: u16,
        ws_port: u16,
    },
    AuthRevoked {
        error_code: String,
        reason: Option<String>,
    },
    Ping {
        ts_ms: u64,
    },
    Pong {
        ts_ms: u64,
    },
}

pub async fn write_control_frame<W: AsyncWrite + Unpin>(
    writer: &mut W,
    msg: &ControlMessage,
) -> Result<(), String> {
    let payload = serde_json::to_vec(msg)
        .map_err(|err| format!("failed to serialize control frame: {err}"))?;
    if payload.len() > MAX_CONTROL_FRAME_BYTES {
        return Err(format!(
            "control frame exceeds maximum {} bytes",
            MAX_CONTROL_FRAME_BYTES
        ));
    }
    let len_bytes = (payload.len() as u32).to_be_bytes();
    writer
        .write_all(&len_bytes)
        .await
        .map_err(|err| format!("failed to write control frame length: {err}"))?;
    writer
        .write_all(&payload)
        .await
        .map_err(|err| format!("failed to write control frame body: {err}"))?;
    writer
        .flush()
        .await
        .map_err(|err| format!("failed to flush control frame: {err}"))?;
    Ok(())
}

pub async fn read_control_frame<R: AsyncRead + Unpin>(
    reader: &mut R,
) -> Result<ControlMessage, String> {
    let mut len_buf = [0u8; 4];
    reader
        .read_exact(&mut len_buf)
        .await
        .map_err(|err| format!("failed to read control frame length: {err}"))?;
    let len = u32::from_be_bytes(len_buf) as usize;
    if len == 0 || len > MAX_CONTROL_FRAME_BYTES {
        return Err(format!("invalid control frame length: {len}"));
    }
    let mut payload = vec![0u8; len];
    reader
        .read_exact(&mut payload)
        .await
        .map_err(|err| format!("failed to read control frame payload: {err}"))?;
    serde_json::from_slice(&payload)
        .map_err(|err| format!("failed to parse control frame JSON: {err}"))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairingUri {
    pub version: u32,
    pub endpoint_id: String,
    pub relay_url: String,
    pub pair_code: String,
    pub expires_at: u64,
    pub lan_hint: Option<String>,
    pub pc_name: Option<String>,
}

impl PairingUri {
    pub fn to_uri_string(&self) -> Result<String, String> {
        let mut url = Url::parse("shinsekai://pair")
            .map_err(|err| format!("failed to construct base pairing URI: {err}"))?;
        {
            let mut pairs = url.query_pairs_mut();
            pairs.append_pair("v", &self.version.to_string());
            pairs.append_pair("eid", self.endpoint_id.trim());
            pairs.append_pair("relay", self.relay_url.trim());
            pairs.append_pair("code", self.pair_code.trim());
            pairs.append_pair("exp", &self.expires_at.to_string());
            if let Some(lan) = self
                .lan_hint
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                pairs.append_pair("lan", lan);
            }
            if let Some(name) = self
                .pc_name
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                pairs.append_pair("name", name);
            }
        }
        Ok(url.into())
    }

    pub fn parse(raw: &str) -> Result<Self, (Option<&'static str>, String)> {
        let trimmed = raw.trim();
        let url = Url::parse(trimmed).map_err(|err| {
            (
                Some(ERR_PAIR_CODE_INVALID),
                format!("invalid pairing URI: {err}"),
            )
        })?;
        if url.scheme() != "shinsekai" || url.host_str() != Some("pair") {
            return Err((
                Some(ERR_PAIR_CODE_INVALID),
                "pairing URI must start with shinsekai://pair".to_string(),
            ));
        }

        let mut version: Option<u32> = None;
        let mut endpoint_id: Option<String> = None;
        let mut relay_url: Option<String> = None;
        let mut pair_code: Option<String> = None;
        let mut expires_at: Option<u64> = None;
        let mut lan_hint: Option<String> = None;
        let mut pc_name: Option<String> = None;

        for (key, value) in url.query_pairs() {
            let val = value.trim().to_string();
            match key.as_ref() {
                "v" => version = val.parse::<u32>().ok(),
                "eid" => endpoint_id = (!val.is_empty()).then_some(val),
                "relay" => relay_url = (!val.is_empty()).then_some(val),
                "code" => pair_code = (!val.is_empty()).then_some(val),
                "exp" => expires_at = val.parse::<u64>().ok(),
                "lan" => lan_hint = (!val.is_empty()).then_some(val),
                "name" => pc_name = (!val.is_empty()).then_some(val),
                _ => {}
            }
        }

        let version = version.unwrap_or(0);
        if version != PROTOCOL_VERSION {
            return Err((
                Some(ERR_PROTOCOL_MISMATCH),
                format!("unsupported pairing URI version: {version}"),
            ));
        }

        let endpoint_id = endpoint_id.ok_or_else(|| {
            (
                Some(ERR_PAIR_CODE_INVALID),
                "pairing URI missing endpoint id".to_string(),
            )
        })?;
        EndpointId::from_str(&endpoint_id).map_err(|err| {
            (
                Some(ERR_PAIR_CODE_INVALID),
                format!("invalid endpoint id in pairing URI: {err}"),
            )
        })?;

        let relay_url_raw = relay_url.ok_or_else(|| {
            (
                Some(ERR_PAIR_CODE_INVALID),
                "pairing URI missing relay URL".to_string(),
            )
        })?;
        let parsed_relay = RelayUrl::from_str(&relay_url_raw).map_err(|err| {
            (
                Some(ERR_PAIR_CODE_INVALID),
                format!("invalid relay URL in pairing URI: {err}"),
            )
        })?;

        let pair_code = pair_code.ok_or_else(|| {
            (
                Some(ERR_PAIR_CODE_INVALID),
                "pairing URI missing pair code".to_string(),
            )
        })?;

        let expires_at = expires_at.ok_or_else(|| {
            (
                Some(ERR_PAIR_CODE_INVALID),
                "pairing URI missing expiry timestamp".to_string(),
            )
        })?;

        Ok(Self {
            version,
            endpoint_id,
            relay_url: parsed_relay.to_string(),
            pair_code,
            expires_at,
            lan_hint,
            pc_name,
        })
    }
}
