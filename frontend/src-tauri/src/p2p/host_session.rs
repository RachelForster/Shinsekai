//! Host-side peer connection accept loop, pairing/auth handshake, and control/data dispatching.

use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, RwLock},
    time::Duration,
};

use iroh::{
    endpoint::{Connection, RecvStream, SendStream, VarInt},
    Endpoint,
};
use tokio::{
    sync::{mpsc, Mutex},
    task::JoinSet,
    time::timeout,
};

use super::{
    host::HostConfig,
    host_bridge::{register_bridge_device, touch_bridge_device_seen},
    host_proxy::{handle_http_proxy_stream, handle_ws_proxy_stream},
    pairing::PairingSessionStore,
    protocol::{
        read_control_frame, write_control_frame, ControlMessage, ERR_BRIDGE_UNAVAILABLE,
        ERR_DEVICE_REVOKED, ERR_PAIR_CODE_INVALID, ERR_PROTOCOL_MISMATCH,
    },
    PROTOCOL_VERSION, STREAM_TAG_CONTROL, STREAM_TAG_HTTP, STREAM_TAG_WS,
};

const CONTROL_HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);

pub struct PeerHandle {
    pub conn: Connection,
    pub revoke_tx: mpsc::Sender<String>,
}

pub async fn run_accept_loop(
    endpoint: Endpoint,
    config: HostConfig,
    pairing: Arc<PairingSessionStore>,
    allowed: Arc<RwLock<HashSet<String>>>,
    active_peers: Arc<Mutex<HashMap<String, Vec<PeerHandle>>>>,
) {
    while let Some(incoming) = endpoint.accept().await {
        let cfg = config.clone();
        let pairing_ref = Arc::clone(&pairing);
        let allowed_ref = Arc::clone(&allowed);
        let peers_ref = Arc::clone(&active_peers);
        tokio::spawn(async move {
            let Ok(connecting) = incoming.accept() else {
                return;
            };
            let Ok(conn) = connecting.await else {
                return;
            };
            handle_peer_connection(conn, cfg, pairing_ref, allowed_ref, peers_ref).await;
        });
    }
}

async fn handle_peer_connection(
    conn: Connection,
    config: HostConfig,
    pairing: Arc<PairingSessionStore>,
    allowed: Arc<RwLock<HashSet<String>>>,
    active_peers: Arc<Mutex<HashMap<String, Vec<PeerHandle>>>>,
) {
    let peer_id = conn.remote_id().to_string();
    let Ok(Ok((mut ctrl_send, mut ctrl_recv))) =
        timeout(CONTROL_HANDSHAKE_TIMEOUT, conn.accept_bi()).await
    else {
        conn.close(VarInt::from_u32(4001), b"control_stream_timeout");
        return;
    };

    let Ok(Ok((tag, leftover))) =
        timeout(CONTROL_HANDSHAKE_TIMEOUT, read_stream_tag(&mut ctrl_recv)).await
    else {
        conn.close(VarInt::from_u32(4001), b"missing_control_tag");
        return;
    };
    if tag != STREAM_TAG_CONTROL {
        conn.close(VarInt::from_u32(4001), b"expected_control_stream");
        return;
    }
    let mut ctrl_recv = super::ws_frame::ChainReader::new(leftover, ctrl_recv);

    let Ok(Ok(first_msg)) = timeout(
        CONTROL_HANDSHAKE_TIMEOUT,
        read_control_frame(&mut ctrl_recv),
    )
    .await
    else {
        conn.close(VarInt::from_u32(4001), b"control_handshake_failed");
        return;
    };

    let authed = authenticate_first_message(
        first_msg,
        &peer_id,
        &config,
        &pairing,
        &allowed,
        &mut ctrl_send,
    )
    .await;

    if !authed {
        tokio::time::sleep(Duration::from_millis(80)).await;
        conn.close(VarInt::from_u32(4003), b"unauthorized");
        return;
    }

    let (revoke_tx, mut revoke_rx) = mpsc::channel::<String>(4);
    {
        let mut peers = active_peers.lock().await;
        peers.entry(peer_id.clone()).or_default().push(PeerHandle {
            conn: conn.clone(),
            revoke_tx,
        });
    }

    let mut data_tasks: JoinSet<()> = JoinSet::new();
    let ctrl_loop = async {
        loop {
            tokio::select! {
                incoming_msg = read_control_frame(&mut ctrl_recv) => {
                    match incoming_msg {
                        Ok(ControlMessage::Ping { ts_ms }) => {
                            if write_control_frame(&mut ctrl_send, &ControlMessage::Pong { ts_ms }).await.is_err() {
                                return false;
                            }
                        }
                        Ok(_) => {}
                        Err(_) => return false,
                    }
                }
                maybe_reason = revoke_rx.recv() => {
                    let reason = maybe_reason.unwrap_or_else(|| "revoked".to_string());
                    let _ = write_control_frame(&mut ctrl_send, &ControlMessage::AuthRevoked {
                        error_code: ERR_DEVICE_REVOKED.to_string(),
                        reason: Some(reason),
                    }).await;
                    let _ = ctrl_send.finish();
                    return true;
                }
            }
        }
    };

    let data_loop = async {
        loop {
            tokio::select! {
                accepted = conn.accept_bi() => {
                    while data_tasks.try_join_next().is_some() {}
                    let Ok((send, mut recv)) = accepted else {
                        break;
                    };
                    let bport = config.bridge_port;
                    let wport = config.ws_port;
                    let btok = config.bridge_token.clone();
                    data_tasks.spawn(async move {
                        let Ok((tag, leftover)) = read_stream_tag(&mut recv).await else {
                            return;
                        };
                        match tag {
                            STREAM_TAG_HTTP => {
                                handle_http_proxy_stream(send, recv, leftover, bport, wport, btok).await
                            }
                            STREAM_TAG_WS => {
                                handle_ws_proxy_stream(send, recv, leftover, bport, wport, btok).await
                            }
                            _ => {}
                        }
                    });
                }
                Some(_) = data_tasks.join_next(), if !data_tasks.is_empty() => {}
            }
        }
    };

    let revoked = tokio::select! {
        was_revoked = ctrl_loop => was_revoked,
        _ = data_loop => false,
    };

    data_tasks.abort_all();
    if revoked {
        let _ = timeout(Duration::from_millis(120), conn.closed()).await;
        conn.close(VarInt::from_u32(4003), b"device_revoked");
    } else {
        conn.close(VarInt::from_u32(4002), b"control_stream_closed");
    }
    while data_tasks.join_next().await.is_some() {}

    let mut peers = active_peers.lock().await;
    if let Some(list) = peers.get_mut(&peer_id) {
        let stable_id = conn.stable_id();
        list.retain(|entry| entry.conn.stable_id() != stable_id);
        if list.is_empty() {
            peers.remove(&peer_id);
        }
    }
}

async fn authenticate_first_message(
    msg: ControlMessage,
    peer_id: &str,
    config: &HostConfig,
    pairing: &Arc<PairingSessionStore>,
    allowed: &Arc<RwLock<HashSet<String>>>,
    ctrl_send: &mut SendStream,
) -> bool {
    match msg {
        ControlMessage::PairRequest {
            pair_code,
            device_name,
            protocol_version,
        } => {
            if protocol_version != PROTOCOL_VERSION {
                let _ = write_control_frame(
                    ctrl_send,
                    &pair_err(ERR_PROTOCOL_MISMATCH, "Unsupported protocol version"),
                )
                .await;
                return false;
            }
            let consumed_session = match pairing.take_if_valid(&pair_code) {
                Ok(session) => session,
                Err(code) => {
                    let _ = write_control_frame(
                        ctrl_send,
                        &pair_err(code, "Invalid or expired pairing code"),
                    )
                    .await;
                    return false;
                }
            };
            if config.sync_with_python_bridge {
                if let Err(err) = register_bridge_device(
                    config.bridge_port,
                    &config.bridge_token,
                    peer_id,
                    &device_name,
                )
                .await
                {
                    pairing.restore_if_empty(consumed_session);
                    let _ = write_control_frame(
                        ctrl_send,
                        &pair_err(
                            ERR_BRIDGE_UNAVAILABLE,
                            &format!("Failed to persist paired device: {err}"),
                        ),
                    )
                    .await;
                    return false;
                }
            }
            if let Ok(mut guard) = allowed.write() {
                guard.insert(peer_id.to_string());
            }
            write_control_frame(
                ctrl_send,
                &ControlMessage::PairResponse {
                    ok: true,
                    pc_name: Some(config.pc_name.clone()),
                    bridge_port: Some(config.bridge_port),
                    ws_port: Some(config.ws_port),
                    error_code: None,
                    message: None,
                },
            )
            .await
            .is_ok()
        }
        ControlMessage::AuthHello {
            protocol_version,
            device_name: _,
        } => {
            if protocol_version != PROTOCOL_VERSION {
                let _ = write_control_frame(
                    ctrl_send,
                    &ControlMessage::AuthRevoked {
                        error_code: ERR_PROTOCOL_MISMATCH.to_string(),
                        reason: Some("Unsupported protocol version".to_string()),
                    },
                )
                .await;
                return false;
            }
            let is_allowed = allowed.read().map(|g| g.contains(peer_id)).unwrap_or(false);
            if !is_allowed {
                let _ = write_control_frame(
                    ctrl_send,
                    &ControlMessage::AuthRevoked {
                        error_code: ERR_DEVICE_REVOKED.to_string(),
                        reason: Some("Device is not authorized".to_string()),
                    },
                )
                .await;
                return false;
            }
            if config.sync_with_python_bridge {
                let bport = config.bridge_port;
                let btok = config.bridge_token.clone();
                let pid = peer_id.to_string();
                tokio::spawn(async move {
                    let _ = touch_bridge_device_seen(bport, &btok, &pid).await;
                });
            }
            write_control_frame(
                ctrl_send,
                &ControlMessage::AuthOk {
                    pc_name: config.pc_name.clone(),
                    bridge_port: config.bridge_port,
                    ws_port: config.ws_port,
                },
            )
            .await
            .is_ok()
        }
        _ => {
            let _ = write_control_frame(
                ctrl_send,
                &pair_err(ERR_PAIR_CODE_INVALID, "Unexpected initial control message"),
            )
            .await;
            false
        }
    }
}

fn pair_err(code: &str, msg: &str) -> ControlMessage {
    ControlMessage::PairResponse {
        ok: false,
        pc_name: None,
        bridge_port: None,
        ws_port: None,
        error_code: Some(code.to_string()),
        message: Some(msg.to_string()),
    }
}

async fn read_stream_tag(recv: &mut RecvStream) -> Result<(u8, Vec<u8>), String> {
    let mut tag = [0u8; 1];
    recv.read_exact(&mut tag)
        .await
        .map_err(|e| format!("stream read_exact error: {e}"))?;
    Ok((tag[0], Vec::new()))
}
