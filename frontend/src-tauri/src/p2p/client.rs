//! Mobile P2P client: pairs with PC, authenticates, and manages local loopback proxy.

use std::{
    net::SocketAddr,
    path::PathBuf,
    str::FromStr,
    sync::{Arc, Mutex as StdMutex, RwLock as StdRwLock},
    time::Duration,
};

use iroh::{
    endpoint::{presets, VarInt},
    Endpoint, EndpointAddr, EndpointId, RelayMode, RelayUrl,
};
use tokio::{sync::Mutex as AsyncMutex, time::timeout};

use super::{
    bootstrap::{build_relay_map, resolve_relay_config, RelayEndpointEntry, RelayOverride},
    client_monitor::{inspect_connection_path, run_heartbeat_and_control, run_path_monitor},
    client_types::{
        normalize_device_name, parse_auth_response, ActiveSession, ClientInner,
        MobileConnectionStatus, MobileStateEmitter, P2pCommandError, SharedClientInner,
    },
    identity::load_or_create_secret_key,
    local_proxy::{LocalProxy, RemoteTarget},
    pairing::now_unix_secs,
    protocol::{
        read_control_frame, write_control_frame, ControlMessage, PairingUri, ERR_PAIR_CODE_EXPIRED,
        ERR_PAIR_CODE_INVALID, ERR_PEER_OFFLINE, ERR_RELAY_UNREACHABLE,
    },
    ALPN, PROTOCOL_VERSION, STREAM_TAG_CONTROL,
};

const ONLINE_WAIT_TIMEOUT: Duration = Duration::from_secs(15);
const DIAL_TIMEOUT: Duration = Duration::from_secs(12);
const CONTROL_HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);

pub struct P2pClient {
    data_dir: PathBuf,
    status: Arc<StdRwLock<MobileConnectionStatus>>,
    inner: SharedClientInner,
    op_lock: Arc<AsyncMutex<()>>,
    emitter: StdMutex<Option<MobileStateEmitter>>,
}

impl P2pClient {
    pub fn new(data_dir: PathBuf, emitter: Option<MobileStateEmitter>) -> Self {
        Self {
            data_dir,
            status: Arc::new(StdRwLock::new(MobileConnectionStatus::default())),
            inner: Arc::new(StdMutex::new(ClientInner::default())),
            op_lock: Arc::new(AsyncMutex::new(())),
            emitter: StdMutex::new(emitter),
        }
    }

    pub fn set_emitter(&self, emitter: MobileStateEmitter) {
        if let Ok(mut guard) = self.emitter.lock() {
            *guard = Some(emitter);
        }
    }

    pub fn status(&self) -> MobileConnectionStatus {
        self.status.read().map(|g| g.clone()).unwrap_or_default()
    }

    fn current_emitter(&self) -> Option<MobileStateEmitter> {
        self.emitter.lock().ok().and_then(|g| g.clone())
    }

    fn update_status(
        &self,
        mutator: impl FnOnce(&mut MobileConnectionStatus),
    ) -> MobileConnectionStatus {
        let next = if let Ok(mut guard) = self.status.write() {
            mutator(&mut guard);
            guard.clone()
        } else {
            MobileConnectionStatus::default()
        };
        if let Some(emit) = self.current_emitter() {
            emit(next.clone());
        }
        next
    }

    pub async fn disconnect(&self) -> MobileConnectionStatus {
        let _guard = self.op_lock.lock().await;
        let old = {
            let Ok(mut inner) = self.inner.lock() else {
                return self.status();
            };
            inner.generation = inner.generation.saturating_add(1);
            inner.session.take()
        };
        if let Some(session) = old {
            session.shutdown().await;
        }
        self.update_status(|s| {
            s.state = "idle".to_string();
            s.path_type = "unknown".to_string();
            s.rtt_ms = None;
            s.local_base_url = None;
            s.local_token = None;
            s.error_code = None;
            s.error_message = None;
        })
    }

    pub async fn pair(
        &self,
        uri_str: &str,
        device_name: &str,
        relay_override: RelayOverride,
    ) -> Result<MobileConnectionStatus, P2pCommandError> {
        self.pair_internal(uri_str, device_name, relay_override, &[], true)
            .await
    }

    pub async fn connect(
        &self,
        pc_endpoint_id: &str,
        relay_url: &str,
        device_name: &str,
        relay_override: RelayOverride,
    ) -> Result<MobileConnectionStatus, P2pCommandError> {
        self.connect_internal(
            pc_endpoint_id,
            relay_url,
            device_name,
            relay_override,
            &[],
            true,
        )
        .await
    }

    pub(crate) async fn pair_internal(
        &self,
        uri_str: &str,
        device_name: &str,
        relay_override: RelayOverride,
        direct_addrs: &[SocketAddr],
        use_relay: bool,
    ) -> Result<MobileConnectionStatus, P2pCommandError> {
        let uri = PairingUri::parse(uri_str).map_err(|(code, msg)| {
            P2pCommandError::new(code.unwrap_or(ERR_PAIR_CODE_INVALID), msg)
        })?;
        if uri.expires_at > 0 && now_unix_secs() > uri.expires_at.saturating_add(5) {
            return Err(P2pCommandError::new(
                ERR_PAIR_CODE_EXPIRED,
                "Pairing QR code has expired",
            ));
        }
        let hello = ControlMessage::PairRequest {
            pair_code: uri.pair_code,
            device_name: normalize_device_name(device_name),
            protocol_version: PROTOCOL_VERSION,
        };
        self.establish(
            &uri.endpoint_id,
            &uri.relay_url,
            relay_override,
            hello,
            direct_addrs,
            use_relay,
        )
        .await
    }

    pub(crate) async fn connect_internal(
        &self,
        pc_endpoint_id: &str,
        relay_url: &str,
        device_name: &str,
        relay_override: RelayOverride,
        direct_addrs: &[SocketAddr],
        use_relay: bool,
    ) -> Result<MobileConnectionStatus, P2pCommandError> {
        let hello = ControlMessage::AuthHello {
            protocol_version: PROTOCOL_VERSION,
            device_name: normalize_device_name(device_name),
        };
        self.establish(
            pc_endpoint_id,
            relay_url,
            relay_override,
            hello,
            direct_addrs,
            use_relay,
        )
        .await
    }

    async fn establish(
        &self,
        pc_endpoint_id: &str,
        relay_hint: &str,
        relay_override: RelayOverride,
        hello: ControlMessage,
        direct_addrs: &[SocketAddr],
        use_relay: bool,
    ) -> Result<MobileConnectionStatus, P2pCommandError> {
        let _op = self.op_lock.lock().await;
        let pc_eid = EndpointId::from_str(pc_endpoint_id.trim()).map_err(|err| {
            P2pCommandError::new(ERR_PAIR_CODE_INVALID, format!("invalid endpoint id: {err}"))
        })?;

        let prev = {
            let Ok(mut inner) = self.inner.lock() else {
                return Err(P2pCommandError::new(
                    ERR_PEER_OFFLINE,
                    "client lock poisoned",
                ));
            };
            inner.generation = inner.generation.saturating_add(1);
            inner.session.take()
        };
        if let Some(s) = prev {
            s.shutdown().await;
        }

        self.update_status(|s| {
            s.state = "connecting".to_string();
            s.pc_endpoint_id = Some(pc_eid.to_string());
            s.local_base_url = None;
            s.local_token = None;
            s.error_code = None;
            s.error_message = None;
        });

        let (endpoint, target_addr, effective_relay_url) = match self
            .bind_and_build_addr(pc_eid, relay_hint, &relay_override, direct_addrs, use_relay)
            .await
        {
            Ok(v) => v,
            Err(e) => {
                self.mark_error(&e);
                return Err(e);
            }
        };

        let conn = match timeout(DIAL_TIMEOUT, endpoint.connect(target_addr, ALPN)).await {
            Ok(Ok(conn)) => conn,
            Ok(Err(err)) => {
                endpoint.close().await;
                let e = P2pCommandError::new(
                    ERR_PEER_OFFLINE,
                    format!("failed to dial PC endpoint: {err}"),
                );
                self.mark_error(&e);
                return Err(e);
            }
            Err(_) => {
                endpoint.close().await;
                let e = P2pCommandError::new(ERR_PEER_OFFLINE, "Timed out dialing PC endpoint");
                self.mark_error(&e);
                return Err(e);
            }
        };

        self.update_status(|s| s.state = "authenticating".to_string());

        let (mut ctrl_send, mut ctrl_recv) =
            match timeout(CONTROL_HANDSHAKE_TIMEOUT, conn.open_bi()).await {
                Ok(Ok(streams)) => streams,
                _ => {
                    conn.close(VarInt::from_u32(4001), b"open_control_failed");
                    endpoint.close().await;
                    let e = P2pCommandError::new(ERR_PEER_OFFLINE, "Failed opening control stream");
                    self.mark_error(&e);
                    return Err(e);
                }
            };

        if ctrl_send.write_all(&[STREAM_TAG_CONTROL]).await.is_err()
            || write_control_frame(&mut ctrl_send, &hello).await.is_err()
        {
            conn.close(VarInt::from_u32(4001), b"send_handshake_failed");
            endpoint.close().await;
            let e = P2pCommandError::new(ERR_PEER_OFFLINE, "Failed writing handshake");
            self.mark_error(&e);
            return Err(e);
        }

        let response = match timeout(
            CONTROL_HANDSHAKE_TIMEOUT,
            read_control_frame(&mut ctrl_recv),
        )
        .await
        {
            Ok(Ok(msg)) => msg,
            _ => {
                conn.close(VarInt::from_u32(4001), b"recv_handshake_failed");
                endpoint.close().await;
                let e = P2pCommandError::new(ERR_PEER_OFFLINE, "Control handshake timed out");
                self.mark_error(&e);
                return Err(e);
            }
        };

        let (pc_name, pc_bridge_port, pc_ws_port) = match parse_auth_response(response) {
            Ok(v) => v,
            Err((state_str, err)) => {
                conn.close(VarInt::from_u32(4003), b"auth_rejected");
                endpoint.close().await;
                self.update_status(|s| {
                    s.state = state_str.to_string();
                    s.error_code = Some(err.error_code.clone());
                    s.error_message = Some(err.message.clone());
                });
                return Err(err);
            }
        };

        let proxy = LocalProxy::start(RemoteTarget {
            conn: conn.clone(),
            pc_bridge_port,
            pc_ws_port,
        })
        .await
        .map_err(|msg| P2pCommandError::new(ERR_PEER_OFFLINE, msg))?;

        let local_base_url = proxy.base_url();
        let local_token = proxy.token.clone();
        let (path_type, rtt_ms) = inspect_connection_path(&conn);

        let generation = {
            let Ok(mut inner) = self.inner.lock() else {
                proxy.stop();
                endpoint.close().await;
                return Err(P2pCommandError::new(
                    ERR_PEER_OFFLINE,
                    "client lock poisoned",
                ));
            };
            inner.generation = inner.generation.saturating_add(1);
            let gen = inner.generation;
            inner.session = Some(ActiveSession {
                endpoint: endpoint.clone(),
                conn: conn.clone(),
                proxy: Some(proxy),
                control_task: None,
                path_task: None,
            });
            gen
        };

        let connected_status = self.update_status(|s| {
            s.state = "connected".to_string();
            s.path_type = path_type.to_string();
            s.rtt_ms = rtt_ms;
            s.local_base_url = Some(local_base_url);
            s.local_token = Some(local_token);
            s.pc_endpoint_id = Some(pc_eid.to_string());
            s.pc_name = Some(pc_name);
            s.relay_url = effective_relay_url;
            s.error_code = None;
            s.error_message = None;
        });

        let control_task = tokio::spawn(run_heartbeat_and_control(
            generation,
            conn.clone(),
            ctrl_send,
            ctrl_recv,
            Arc::clone(&self.inner),
            Arc::clone(&self.status),
            self.current_emitter(),
        ));
        let path_task = tokio::spawn(run_path_monitor(
            generation,
            conn,
            Arc::clone(&self.inner),
            Arc::clone(&self.status),
            self.current_emitter(),
        ));

        if let Ok(mut inner) = self.inner.lock() {
            if inner.generation == generation {
                if let Some(session) = inner.session.as_mut() {
                    session.control_task = Some(control_task);
                    session.path_task = Some(path_task);
                }
            }
        }

        Ok(connected_status)
    }

    async fn bind_and_build_addr(
        &self,
        pc_eid: EndpointId,
        relay_hint: &str,
        relay_override: &RelayOverride,
        direct_addrs: &[SocketAddr],
        use_relay: bool,
    ) -> Result<(Endpoint, EndpointAddr, Option<String>), P2pCommandError> {
        let secret = load_or_create_secret_key(&self.data_dir)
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

        let resolved = resolve_relay_config(
            &self.data_dir,
            relay_override,
            (!relay_hint.trim().is_empty()).then_some(relay_hint),
        )
        .await
        .map_err(|err| P2pCommandError::new(err.error_code, err.message))?;

        let relay_map = resolved.relay_map.clone();
        if !relay_override.custom_relay_enabled && !relay_hint.trim().is_empty() {
            if let Ok(parsed_hint) = RelayUrl::from_str(relay_hint.trim()) {
                if !relay_map.contains(&parsed_hint) {
                    let extra = [RelayEndpointEntry {
                        url: parsed_hint.to_string(),
                        quic_port: resolved.primary_quic_port,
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

    fn mark_error(&self, err: &P2pCommandError) {
        self.update_status(|s| {
            s.state = "disconnected".to_string();
            s.local_base_url = None;
            s.local_token = None;
            s.error_code = Some(err.error_code.clone());
            s.error_message = Some(err.message.clone());
        });
    }
}
