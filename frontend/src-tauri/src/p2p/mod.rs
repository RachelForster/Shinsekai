//! Peer-to-peer connectivity layer powered by `iroh` (QUIC + HTTP/WS loopback proxy).

pub mod bootstrap;
pub mod client;
pub mod client_monitor;
pub mod client_types;
pub mod commands;
#[cfg(any(desktop, test))]
pub mod host;
#[cfg(any(desktop, test))]
pub mod host_bridge;
#[cfg(any(desktop, test))]
pub mod host_proxy;
#[cfg(any(desktop, test))]
pub mod host_session;
pub mod http_codec;
pub mod http_rewrite;
pub mod identity;
pub mod local_proxy;
pub mod local_proxy_auth;
pub mod pairing;
pub mod protocol;
pub mod ws_frame;

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_commands;
#[cfg(test)]
mod tests_host_security;
#[cfg(test)]
mod tests_plugin_proxy;

use std::{
    path::PathBuf,
    sync::{Arc, Mutex as StdMutex},
};

#[cfg(any(desktop, test))]
use tokio::sync::Mutex;

use client::P2pClient;
use client_types::{MobileStateEmitter, P2pCommandError};
use protocol::ERR_PEER_OFFLINE;

/// QUIC ALPN protocol identifier advertised by both desktop host and mobile client.
pub const ALPN: &[u8] = b"/shinsekai/p2p/1";

/// Application-layer framing and handshake protocol version.
pub const PROTOCOL_VERSION: u32 = 1;

/// Built-in fallback relay deployed by the Shinsekai contributor team.
pub const DEFAULT_RELAY_URL: &str = "https://www.dreemurr.com.cn/shinsekai/service/";

/// Default UDP/QUIC address discovery port on the relay host.
pub const DEFAULT_RELAY_QUIC_PORT: u16 = 7842;

/// First byte on each `iroh` bidirectional stream identifying its purpose.
pub const STREAM_TAG_CONTROL: u8 = 0x01;
pub const STREAM_TAG_HTTP: u8 = 0x02;
pub const STREAM_TAG_WS: u8 = 0x03;

/// Placeholder replacing the desktop bridge token inside proxied JSON/WS payloads.
pub const P2P_TOKEN_SENTINEL: &str = "__SHINSEKAI_P2P_TOKEN__";

/// Shared Tauri-managed state coordinating desktop host and mobile client lifecycles.
pub struct P2pManager {
    data_dir: StdMutex<Option<PathBuf>>,
    #[cfg(any(desktop, test))]
    host: Arc<Mutex<Option<host::P2pHost>>>,
    client: StdMutex<Option<Arc<P2pClient>>>,
}

impl Default for P2pManager {
    fn default() -> Self {
        Self::new()
    }
}

impl P2pManager {
    pub fn new() -> Self {
        Self {
            data_dir: StdMutex::new(None),
            #[cfg(any(desktop, test))]
            host: Arc::new(Mutex::new(None)),
            client: StdMutex::new(None),
        }
    }

    pub fn set_data_dir(&self, path: PathBuf) {
        if let Ok(mut guard) = self.data_dir.lock() {
            *guard = Some(path);
        }
    }

    pub fn data_dir(&self) -> Result<PathBuf, String> {
        self.data_dir
            .lock()
            .map_err(|_| "p2p data directory lock poisoned".to_string())?
            .clone()
            .ok_or_else(|| "p2p data directory is not initialized".to_string())
    }

    #[cfg(any(desktop, test))]
    pub fn host_handle(&self) -> Arc<Mutex<Option<host::P2pHost>>> {
        Arc::clone(&self.host)
    }

    pub fn client_if_initialized(&self) -> Option<Arc<P2pClient>> {
        self.client.lock().ok().and_then(|g| g.clone())
    }

    pub fn get_or_init_client(
        &self,
        fallback_data_dir: Option<PathBuf>,
        emitter: MobileStateEmitter,
    ) -> Result<Arc<P2pClient>, P2pCommandError> {
        let dir = match self.data_dir() {
            Ok(d) => d,
            Err(err) => {
                let Some(fb) = fallback_data_dir else {
                    return Err(P2pCommandError::new(ERR_PEER_OFFLINE, err));
                };
                self.set_data_dir(fb.clone());
                fb
            }
        };
        let mut guard = self
            .client
            .lock()
            .map_err(|_| P2pCommandError::new(ERR_PEER_OFFLINE, "client lock poisoned"))?;
        if let Some(existing) = guard.as_ref() {
            existing.set_emitter(emitter);
            return Ok(Arc::clone(existing));
        }
        let created = Arc::new(P2pClient::new(dir, Some(emitter)));
        *guard = Some(Arc::clone(&created));
        Ok(created)
    }

    #[cfg(desktop)]
    pub fn stop_host_blocking(&self) {
        let host_arc = Arc::clone(&self.host);
        let Ok(handle) = tokio::runtime::Handle::try_current() else {
            tauri::async_runtime::block_on(async move {
                let host = host_arc.lock().await.take();
                if let Some(host) = host {
                    host.shutdown().await;
                }
            });
            return;
        };
        let _ = std::thread::spawn(move || {
            handle.block_on(async move {
                let host = host_arc.lock().await.take();
                if let Some(host) = host {
                    host.shutdown().await;
                }
            });
        })
        .join();
    }
}
