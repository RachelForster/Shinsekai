//! Shared status, error, and session handle types for the mobile P2P client.

use std::{
    net::SocketAddr,
    path::Path,
    str::FromStr,
    sync::{Arc, Mutex as StdMutex},
    time::Duration,
};

use iroh::{
    endpoint::{presets, Connection, VarInt},
    Endpoint, EndpointAddr, EndpointId, RelayMode, RelayUrl,
};
use serde::Serialize;
use tokio::{task::JoinHandle, time::timeout};

use super::{
    bootstrap::{
        build_relay_map, resolve_relay_config_with_quic_port, RelayEndpointEntry, RelayOverride,
    },
    identity::load_or_create_secret_key,
    local_proxy::LocalProxy,
    protocol::{
        ControlMessage, ERR_DEVICE_REVOKED, ERR_PAIR_CODE_INVALID, ERR_PEER_OFFLINE,
        ERR_PROTOCOL_MISMATCH, ERR_RELAY_UNREACHABLE,
    },
};

const ONLINE_WAIT_TIMEOUT: Duration = Duration::from_secs(15);

pub type MobileStateEmitter = Arc<dyn Fn(MobileConnectionStatus) + Send + Sync>;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct P2pCommandError {
    pub error_code: String,
    pub message: String,
}

impl P2pCommandError {
    pub fn new(error_code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            error_code: error_code.into(),
            message: message.into(),
        }
    }
}

impl std::fmt::Display for P2pCommandError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "[{}] {}", self.error_code, self.message)
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MobileConnectionStatus {
    pub state: String,
    pub path_type: String,
    pub rtt_ms: Option<u32>,
    pub local_base_url: Option<String>,
    pub local_token: Option<String>,
    pub pc_endpoint_id: Option<String>,
    pub pc_name: Option<String>,
    pub relay_url: Option<String>,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
}

impl Default for MobileConnectionStatus {
    fn default() -> Self {
        Self {
            state: "idle".to_string(),
            path_type: "unknown".to_string(),
            rtt_ms: None,
            local_base_url: None,
            local_token: None,
            pc_endpoint_id: None,
            pc_name: None,
            relay_url: None,
            error_code: None,
            error_message: None,
        }
    }
}

pub struct ActiveSession {
    pub endpoint: Endpoint,
    pub conn: Connection,
    pub proxy: Option<LocalProxy>,
    pub control_task: Option<JoinHandle<()>>,
    pub path_task: Option<JoinHandle<()>>,
}

impl ActiveSession {
    pub async fn shutdown(self) {
        if let Some(t) = self.control_task {
            t.abort();
        }
        if let Some(t) = self.path_task {
            t.abort();
        }
        if let Some(p) = self.proxy {
            p.stop();
        }
        self.conn
            .close(VarInt::from_u32(4000), b"client_disconnect");
        self.endpoint.close().await;
    }
}

#[derive(Default)]
pub struct ClientInner {
    pub generation: u64,
    pub session: Option<ActiveSession>,
}

pub type SharedClientInner = Arc<StdMutex<ClientInner>>;

pub fn normalize_device_name(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        "Mobile Device".to_string()
    } else {
        trimmed.chars().take(64).collect()
    }
}

pub fn parse_auth_response(
    msg: ControlMessage,
) -> Result<(String, u16, u16), (&'static str, P2pCommandError)> {
    match msg {
        ControlMessage::PairResponse {
            ok: true,
            pc_name,
            bridge_port,
            ws_port,
            ..
        } => Ok((
            pc_name.unwrap_or_else(|| "Shinsekai PC".to_string()),
            bridge_port.unwrap_or(8787),
            ws_port.unwrap_or(8788),
        )),
        ControlMessage::PairResponse {
            ok: false,
            error_code,
            message,
            ..
        } => {
            let code = error_code.unwrap_or_else(|| ERR_PAIR_CODE_INVALID.to_string());
            let text = message.unwrap_or_else(|| "Pairing rejected by desktop".to_string());
            let st = if code == ERR_DEVICE_REVOKED {
                "auth_revoked"
            } else {
                "disconnected"
            };
            Err((st, P2pCommandError::new(code, text)))
        }
        ControlMessage::AuthOk {
            pc_name,
            bridge_port,
            ws_port,
        } => Ok((pc_name, bridge_port, ws_port)),
        ControlMessage::AuthRevoked { error_code, reason } => {
            let code = if error_code.trim().is_empty() {
                ERR_DEVICE_REVOKED.to_string()
            } else {
                error_code
            };
            let text = reason.unwrap_or_else(|| "Device authorization revoked".to_string());
            let st = if code == ERR_PROTOCOL_MISMATCH {
                "disconnected"
            } else {
                "auth_revoked"
            };
            Err((st, P2pCommandError::new(code, text)))
        }
        _ => Err((
            "disconnected",
            P2pCommandError::new(ERR_PEER_OFFLINE, "Unexpected handshake response"),
        )),
    }
}

pub fn merge_direct_addrs(explicit: &[SocketAddr], from_uri: &[SocketAddr]) -> Vec<SocketAddr> {
    let mut merged = Vec::with_capacity(explicit.len() + from_uri.len());
    for addr in explicit.iter().chain(from_uri.iter()) {
        if !merged.contains(addr) {
            merged.push(*addr);
        }
    }
    merged
}

pub(crate) async fn bind_client_endpoint(
    data_dir: &Path,
    pc_eid: EndpointId,
    relay_hint: &str,
    relay_quic_hint: Option<u16>,
    relay_override: &RelayOverride,
    direct_addrs: &[SocketAddr],
    use_relay: bool,
) -> Result<(Endpoint, EndpointAddr, Option<String>), P2pCommandError> {
    let secret = load_or_create_secret_key(data_dir)
        .map_err(|msg| P2pCommandError::new(ERR_PEER_OFFLINE, msg))?;

    if !use_relay {
        let ep = Endpoint::builder(presets::Minimal)
            .secret_key(secret)
            .relay_mode(RelayMode::Disabled)
            .bind()
            .await
            .map_err(|err| P2pCommandError::new(ERR_PEER_OFFLINE, err.to_string()))?;
        let mut addr = EndpointAddr::new(pc_eid);
        for ip in direct_addrs {
            addr = addr.with_ip_addr(*ip);
        }
        return Ok((ep, addr, None));
    }

    let resolved = resolve_relay_config_with_quic_port(
        data_dir,
        relay_override,
        (!relay_hint.trim().is_empty()).then_some(relay_hint),
        relay_quic_hint,
    )
    .await
    .map_err(|err| P2pCommandError::new(err.error_code, err.message))?;

    let relay_map = resolved.relay_map.clone();
    if !relay_override.custom_relay_enabled && !relay_hint.trim().is_empty() {
        if let Ok(parsed_hint) = RelayUrl::from_str(relay_hint.trim()) {
            if !relay_map.contains(&parsed_hint) {
                let extra = [RelayEndpointEntry {
                    url: parsed_hint.to_string(),
                    quic_port: relay_quic_hint.or(resolved.primary_quic_port),
                    region: None,
                    auth_mode: None,
                    token_endpoint: None,
                }];
                if let Ok(extra_map) = build_relay_map(&extra, None).await {
                    relay_map.extend(&extra_map);
                }
            }
        }
    }

    let ep = Endpoint::builder(presets::Minimal)
        .secret_key(secret)
        .relay_mode(RelayMode::Custom(relay_map))
        .bind()
        .await
        .map_err(|err| {
            P2pCommandError::new(
                ERR_RELAY_UNREACHABLE,
                format!("failed to bind iroh mobile endpoint: {err}"),
            )
        })?;

    if timeout(ONLINE_WAIT_TIMEOUT, ep.online()).await.is_err() && direct_addrs.is_empty() {
        ep.close().await;
        return Err(P2pCommandError::new(
            ERR_RELAY_UNREACHABLE,
            "Unable to reach relay server within timeout",
        ));
    }

    let dial_relay = if relay_override.custom_relay_enabled || relay_hint.trim().is_empty() {
        resolved.primary_url.clone()
    } else {
        relay_hint.trim().to_string()
    };
    let mut addr = EndpointAddr::new(pc_eid);
    if let Ok(url) = RelayUrl::from_str(&dial_relay) {
        addr = addr.with_relay_url(url);
    }
    for ip in direct_addrs {
        addr = addr.with_ip_addr(*ip);
    }
    Ok((ep, addr, Some(dial_relay)))
}
