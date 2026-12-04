//! Mobile P2P client heartbeat keepalive (`15s` Ping, `35s`/2-miss timeout) and path monitor.

use std::{
    sync::{Arc, RwLock as StdRwLock},
    time::{Duration, Instant},
};

use iroh::endpoint::{Connection, RecvStream, SendStream, VarInt};

use super::{
    client_types::{MobileConnectionStatus, MobileStateEmitter, SharedClientInner},
    pairing::now_unix_ms,
    protocol::{
        read_control_frame, write_control_frame, ControlMessage, ERR_DEVICE_REVOKED,
        ERR_PEER_OFFLINE,
    },
};

const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(15);
const HEARTBEAT_SILENCE_LIMIT: Duration = Duration::from_secs(35);
const MAX_HEARTBEAT_MISSES: u8 = 2;
const PATH_MONITOR_INTERVAL: Duration = Duration::from_secs(3);

pub fn inspect_connection_path(conn: &Connection) -> (&'static str, Option<u32>) {
    let paths = conn.paths();
    let selected = paths
        .iter()
        .find(|p| p.is_selected())
        .or_else(|| paths.iter().next());
    let Some(path) = selected else {
        return ("unknown", None);
    };
    let kind = if path.is_ip() {
        "direct"
    } else if path.is_relay() {
        "relay"
    } else {
        "unknown"
    };
    let rtt = u32::try_from(path.rtt().as_millis()).ok();
    (kind, rtt)
}

pub async fn run_heartbeat_and_control(
    generation: u64,
    conn: Connection,
    mut ctrl_send: SendStream,
    mut ctrl_recv: RecvStream,
    inner_lock: SharedClientInner,
    status_lock: Arc<StdRwLock<MobileConnectionStatus>>,
    emitter: Option<MobileStateEmitter>,
) {
    let mut ticker = tokio::time::interval(HEARTBEAT_INTERVAL);
    ticker.tick().await;
    let mut last_pong = Instant::now();
    let mut misses: u8 = 0;
    let mut revoked_reason: Option<(String, String)> = None;

    loop {
        tokio::select! {
            _ = ticker.tick() => {
                if misses >= MAX_HEARTBEAT_MISSES || last_pong.elapsed() > HEARTBEAT_SILENCE_LIMIT {
                    break;
                }
                let ping = ControlMessage::Ping { ts_ms: now_unix_ms() };
                if write_control_frame(&mut ctrl_send, &ping).await.is_err() {
                    break;
                }
                misses = misses.saturating_add(1);
            }
            msg = read_control_frame(&mut ctrl_recv) => {
                match msg {
                    Ok(ControlMessage::Pong { .. }) => {
                        last_pong = Instant::now();
                        misses = 0;
                    }
                    Ok(ControlMessage::AuthRevoked { error_code, reason }) => {
                        let code = if error_code.trim().is_empty() {
                            ERR_DEVICE_REVOKED.to_string()
                        } else {
                            error_code
                        };
                        let text = reason.unwrap_or_else(|| "Device authorization revoked".to_string());
                        revoked_reason = Some((code, text));
                        break;
                    }
                    Ok(_) => {
                        last_pong = Instant::now();
                        misses = 0;
                    }
                    Err(_) => break,
                }
            }
        }
    }

    let taken = {
        let Ok(mut inner) = inner_lock.lock() else {
            return;
        };
        if inner.generation != generation {
            return;
        }
        inner.session.take()
    };

    if let Some(session) = taken {
        if let Some(t) = session.path_task {
            t.abort();
        }
        if let Some(p) = session.proxy {
            p.stop();
        }
        session
            .conn
            .close(VarInt::from_u32(4002), b"heartbeat_ended");
        session.endpoint.close().await;
    } else {
        conn.close(VarInt::from_u32(4002), b"heartbeat_ended");
    }

    let next_status = if let Ok(mut s) = status_lock.write() {
        s.local_base_url = None;
        s.local_token = None;
        s.rtt_ms = None;
        if let Some((code, msg)) = revoked_reason {
            s.state = "auth_revoked".to_string();
            s.error_code = Some(code);
            s.error_message = Some(msg);
        } else {
            s.state = "disconnected".to_string();
            s.error_code = Some(ERR_PEER_OFFLINE.to_string());
            s.error_message = Some("Keepalive timed out or connection closed".to_string());
        }
        s.clone()
    } else {
        return;
    };

    if let Some(emit) = emitter {
        emit(next_status);
    }
}

pub async fn run_path_monitor(
    generation: u64,
    conn: Connection,
    inner_lock: SharedClientInner,
    status_lock: Arc<StdRwLock<MobileConnectionStatus>>,
    emitter: Option<MobileStateEmitter>,
) {
    let mut ticker = tokio::time::interval(PATH_MONITOR_INTERVAL);
    ticker.tick().await;
    let mut last_path = String::new();
    let mut last_rtt: Option<u32> = None;

    loop {
        ticker.tick().await;
        let still_active = inner_lock
            .lock()
            .map(|g| g.generation == generation && g.session.is_some())
            .unwrap_or(false);
        if !still_active {
            break;
        }
        let (path_type, rtt_ms) = inspect_connection_path(&conn);
        if path_type != last_path || rtt_ms != last_rtt {
            last_path = path_type.to_string();
            last_rtt = rtt_ms;
            let snapshot = if let Ok(mut s) = status_lock.write() {
                if s.state != "connected" {
                    break;
                }
                s.path_type = path_type.to_string();
                s.rtt_ms = rtt_ms;
                s.clone()
            } else {
                break;
            };
            if let Some(emit) = &emitter {
                emit(snapshot);
            }
        }
    }
}
