//! Desktop P2P Host: accepts paired mobile peers and proxies HTTP/WS over `iroh`.

use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{Arc, RwLock},
    time::Duration,
};

use iroh::{
    endpoint::{presets, VarInt},
    Endpoint, RelayMode,
};
use serde::Serialize;
use tokio::{sync::Mutex, task::JoinHandle, time::timeout};

use super::{
    bootstrap::{resolve_relay_config, RelayOverride},
    host_bridge::{detect_lan_ipv4, fetch_bridge_active_endpoints},
    host_session::{run_accept_loop, PeerHandle},
    identity::load_or_create_secret_key,
    pairing::{PairingSessionStore, DEFAULT_PAIR_CODE_TTL_SECS},
    protocol::PairingUri,
    ALPN, PROTOCOL_VERSION,
};

const ONLINE_WAIT_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone)]
pub struct HostConfig {
    pub data_dir: PathBuf,
    pub bridge_port: u16,
    pub ws_port: u16,
    pub bridge_token: String,
    pub pc_name: String,
    pub relay_override: RelayOverride,
    pub initial_allowed_endpoints: Vec<String>,
    pub sync_with_python_bridge: bool,
    pub use_relay: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostStatus {
    pub running: bool,
    pub endpoint_id: Option<String>,
    pub relay_url: Option<String>,
    pub relay_source: Option<String>,
    pub connected_peers: usize,
    pub allowed_device_count: usize,
    pub pc_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairingQrInfo {
    pub uri: String,
    pub pair_code: String,
    pub endpoint_id: String,
    pub relay_url: String,
    pub expires_at: u64,
    pub lan_hint: Option<String>,
    pub pc_name: String,
}

pub struct P2pHost {
    endpoint: Endpoint,
    endpoint_id: String,
    relay_url: String,
    relay_source: &'static str,
    config: HostConfig,
    pairing: Arc<PairingSessionStore>,
    allowed: Arc<RwLock<HashSet<String>>>,
    active_peers: Arc<Mutex<HashMap<String, Vec<PeerHandle>>>>,
    accept_task: JoinHandle<()>,
}

impl P2pHost {
    pub async fn start(config: HostConfig) -> Result<Self, String> {
        let secret_key = load_or_create_secret_key(&config.data_dir)?;
        let endpoint_id = secret_key.public().to_string();
        let (relay_url, relay_source, endpoint) = if config.use_relay {
            let resolved = resolve_relay_config(&config.data_dir, &config.relay_override, None)
                .await
                .map_err(|err| err.to_string())?;
            let ep = Endpoint::builder(presets::Minimal)
                .secret_key(secret_key)
                .relay_mode(RelayMode::Custom(resolved.relay_map.clone()))
                .alpns(vec![ALPN.to_vec()])
                .bind()
                .await
                .map_err(|err| format!("failed to bind iroh host endpoint: {err}"))?;
            let _ = timeout(ONLINE_WAIT_TIMEOUT, ep.online()).await;
            (resolved.primary_url, resolved.source, ep)
        } else {
            let ep = Endpoint::builder(presets::Minimal)
                .secret_key(secret_key)
                .relay_mode(RelayMode::Disabled)
                .alpns(vec![ALPN.to_vec()])
                .bind()
                .await
                .map_err(|err| format!("failed to bind iroh host endpoint: {err}"))?;
            (super::DEFAULT_RELAY_URL.to_string(), "disabled", ep)
        };

        let mut initial_set: HashSet<String> = config
            .initial_allowed_endpoints
            .iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        if config.sync_with_python_bridge {
            if let Ok(bridge_ids) =
                fetch_bridge_active_endpoints(config.bridge_port, &config.bridge_token).await
            {
                initial_set.extend(bridge_ids);
            }
        }

        let allowed = Arc::new(RwLock::new(initial_set));
        let pairing = Arc::new(PairingSessionStore::new());
        let active_peers = Arc::new(Mutex::new(HashMap::new()));

        let accept_task = tokio::spawn(run_accept_loop(
            endpoint.clone(),
            config.clone(),
            Arc::clone(&pairing),
            Arc::clone(&allowed),
            Arc::clone(&active_peers),
        ));

        Ok(Self {
            endpoint,
            endpoint_id,
            relay_url,
            relay_source,
            config,
            pairing,
            allowed,
            active_peers,
            accept_task,
        })
    }

    #[cfg(test)]
    pub fn endpoint_addr(&self) -> iroh::EndpointAddr {
        self.endpoint.addr()
    }

    pub async fn status(&self) -> HostStatus {
        let connected_peers = self.active_peers.lock().await.len();
        let allowed_device_count = self.allowed.read().map(|g| g.len()).unwrap_or(0);
        HostStatus {
            running: true,
            endpoint_id: Some(self.endpoint_id.clone()),
            relay_url: Some(self.relay_url.clone()),
            relay_source: Some(self.relay_source.to_string()),
            connected_peers,
            allowed_device_count,
            pc_name: self.config.pc_name.clone(),
        }
    }

    pub fn create_pairing_qr(&self, ttl_secs: Option<u64>) -> Result<PairingQrInfo, String> {
        let ttl = ttl_secs.unwrap_or(DEFAULT_PAIR_CODE_TTL_SECS);
        let session = self.pairing.create(ttl)?;
        let lan_hint = detect_lan_ipv4().map(|ip| format!("{ip}:{}", self.config.bridge_port));
        let uri_obj = PairingUri {
            version: PROTOCOL_VERSION,
            endpoint_id: self.endpoint_id.clone(),
            relay_url: self.relay_url.clone(),
            pair_code: session.pair_code.clone(),
            expires_at: session.expires_at,
            lan_hint: lan_hint.clone(),
            pc_name: Some(self.config.pc_name.clone()),
        };
        let uri = uri_obj.to_uri_string()?;
        Ok(PairingQrInfo {
            uri,
            pair_code: session.pair_code,
            endpoint_id: self.endpoint_id.clone(),
            relay_url: self.relay_url.clone(),
            expires_at: session.expires_at,
            lan_hint,
            pc_name: self.config.pc_name.clone(),
        })
    }

    pub async fn revoke_device(&self, endpoint_id: &str, reason: Option<String>) {
        let eid = endpoint_id.trim().to_string();
        if let Ok(mut guard) = self.allowed.write() {
            guard.remove(&eid);
        }
        let handles = {
            let mut peers = self.active_peers.lock().await;
            peers.remove(&eid).unwrap_or_default()
        };
        let reason_text = reason.unwrap_or_else(|| "revoked_by_desktop".to_string());
        for handle in handles {
            let _ = handle.revoke_tx.send(reason_text.clone()).await;
            let conn = handle.conn;
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(120)).await;
                conn.close(VarInt::from_u32(4003), b"device_revoked");
            });
        }
    }

    #[allow(dead_code)]
    pub async fn sync_whitelist_from_bridge(&self) -> Result<(), String> {
        if !self.config.sync_with_python_bridge {
            return Ok(());
        }
        let active_vec =
            fetch_bridge_active_endpoints(self.config.bridge_port, &self.config.bridge_token)
                .await?;
        let new_set: HashSet<String> = active_vec.into_iter().collect();
        let removed: Vec<String> = {
            let Ok(mut guard) = self.allowed.write() else {
                return Err("allowed set lock poisoned".to_string());
            };
            let dropped: Vec<String> = guard
                .iter()
                .filter(|id| !new_set.contains(*id))
                .cloned()
                .collect();
            *guard = new_set;
            dropped
        };
        for id in removed {
            self.revoke_device(&id, Some("revoked_in_whitelist_sync".to_string()))
                .await;
        }
        Ok(())
    }

    pub async fn shutdown(self) {
        self.accept_task.abort();
        {
            let mut peers = self.active_peers.lock().await;
            for (_, list) in peers.drain() {
                for handle in list {
                    handle.conn.close(VarInt::from_u32(4000), b"host_shutdown");
                }
            }
        }
        self.endpoint.close().await;
    }
}
