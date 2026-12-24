//! Bridge HTTP synchronization and LAN discovery helpers for P2P host.

use std::{
    net::{IpAddr, UdpSocket},
    time::Duration,
};

use serde::Deserialize;

use super::{bootstrap::RelayOverride, pairing::now_unix_secs};

const BRIDGE_SYNC_TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeRemoteConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub device_name: String,
    #[serde(default)]
    pub bootstrap_url: String,
    #[serde(default)]
    pub custom_relay_enabled: bool,
    #[serde(default)]
    pub custom_relay_url: String,
    #[serde(default)]
    pub custom_relay_quic_port: Option<u16>,
}

impl BridgeRemoteConfig {
    pub fn into_relay_override(self) -> (bool, String, RelayOverride) {
        let name = if self.device_name.trim().is_empty() {
            "Shinsekai PC".to_string()
        } else {
            self.device_name.trim().to_string()
        };
        let ov = RelayOverride {
            custom_relay_enabled: self.custom_relay_enabled,
            custom_relay_url: self.custom_relay_url,
            custom_relay_quic_port: self.custom_relay_quic_port,
            bootstrap_url: self.bootstrap_url,
        };
        (self.enabled, name, ov)
    }
}

#[derive(Deserialize)]
struct DevicesListResponse {
    #[serde(default)]
    devices: Vec<BridgeDeviceItem>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BridgeDeviceItem {
    endpoint_id: String,
    #[serde(default)]
    revoked: bool,
}

pub fn detect_lan_ipv4() -> Option<String> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("8.8.8.8:80").ok()?;
    match socket.local_addr().ok()?.ip() {
        IpAddr::V4(v4) if !v4.is_loopback() && !v4.is_unspecified() => Some(v4.to_string()),
        _ => None,
    }
}

pub async fn fetch_bridge_remote_config(
    bridge_port: u16,
    bridge_token: &str,
) -> Result<BridgeRemoteConfig, String> {
    let client = reqwest::Client::builder()
        .timeout(BRIDGE_SYNC_TIMEOUT)
        .build()
        .map_err(|e| e.to_string())?;
    let url = format!("http://127.0.0.1:{bridge_port}/api/remote/config");
    let resp = client
        .get(&url)
        .header("X-Shinsekai-Bridge-Token", bridge_token)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!(
            "bridge /api/remote/config returned {}",
            resp.status()
        ));
    }
    resp.json::<BridgeRemoteConfig>()
        .await
        .map_err(|e| e.to_string())
}

pub async fn fetch_bridge_active_endpoints(
    bridge_port: u16,
    bridge_token: &str,
) -> Result<Vec<String>, String> {
    let client = reqwest::Client::builder()
        .timeout(BRIDGE_SYNC_TIMEOUT)
        .build()
        .map_err(|e| e.to_string())?;
    let url = format!("http://127.0.0.1:{bridge_port}/api/remote/devices");
    let resp = client
        .get(&url)
        .header("X-Shinsekai-Bridge-Token", bridge_token)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("bridge returned {}", resp.status()));
    }
    let body = resp
        .json::<DevicesListResponse>()
        .await
        .map_err(|e| e.to_string())?;
    Ok(body
        .devices
        .into_iter()
        .filter(|d| !d.revoked)
        .map(|d| d.endpoint_id)
        .collect())
}

pub async fn register_bridge_device(
    bridge_port: u16,
    bridge_token: &str,
    endpoint_id: &str,
    device_name: &str,
) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .timeout(BRIDGE_SYNC_TIMEOUT)
        .build()
        .map_err(|e| e.to_string())?;
    let url = format!("http://127.0.0.1:{bridge_port}/api/remote/devices/register");
    let safe_name = if device_name.trim().is_empty() {
        "Mobile Device"
    } else {
        device_name.trim()
    };
    let resp = client
        .post(&url)
        .header("X-Shinsekai-Bridge-Token", bridge_token)
        .json(&serde_json::json!({
            "endpointId": endpoint_id,
            "deviceName": safe_name,
            "lastSeenAt": now_unix_secs() as f64,
        }))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("register returned {}", resp.status()));
    }
    Ok(())
}

pub async fn touch_bridge_device_seen(
    bridge_port: u16,
    bridge_token: &str,
    endpoint_id: &str,
) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .timeout(BRIDGE_SYNC_TIMEOUT)
        .build()
        .map_err(|e| e.to_string())?;
    let url = format!("http://127.0.0.1:{bridge_port}/api/remote/devices/{endpoint_id}/seen");
    let _ = client
        .post(&url)
        .header("X-Shinsekai-Bridge-Token", bridge_token)
        .send()
        .await;
    Ok(())
}

pub async fn revoke_bridge_device(
    bridge_port: u16,
    bridge_token: &str,
    endpoint_id: &str,
) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .timeout(BRIDGE_SYNC_TIMEOUT)
        .build()
        .map_err(|e| e.to_string())?;
    let url = format!("http://127.0.0.1:{bridge_port}/api/remote/devices/{endpoint_id}/revoke");
    let resp = client
        .post(&url)
        .header("X-Shinsekai-Bridge-Token", bridge_token)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("bridge revoke returned {}", resp.status()));
    }
    Ok(())
}
