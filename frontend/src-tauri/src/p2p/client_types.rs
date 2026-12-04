//! Shared status, error, and session handle types for the mobile P2P client.

use std::sync::{Arc, Mutex as StdMutex};

use iroh::{
    endpoint::{Connection, VarInt},
    Endpoint,
};
use serde::Serialize;
use tokio::task::JoinHandle;

use super::{
    local_proxy::LocalProxy,
    protocol::{
        ControlMessage, ERR_DEVICE_REVOKED, ERR_PAIR_CODE_INVALID, ERR_PEER_OFFLINE,
        ERR_PROTOCOL_MISMATCH,
    },
};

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
