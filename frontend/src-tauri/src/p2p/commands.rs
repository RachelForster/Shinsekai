//! Tauri IPC commands for desktop P2P host and mobile P2P client control.

use std::{path::PathBuf, sync::Arc};

use tauri::{AppHandle, Emitter, Manager, State};

use super::{
    bootstrap::RelayOverride,
    client_types::{MobileConnectionStatus, MobileStateEmitter, P2pCommandError},
    identity::load_or_create_endpoint_id,
    protocol::ERR_PEER_OFFLINE,
    P2pManager,
};

#[cfg(desktop)]
use super::{
    host::{HostConfig, HostStatus, P2pHost, PairingQrInfo},
    host_bridge::{fetch_bridge_remote_config, revoke_bridge_device},
};

const MOBILE_STATE_EVENT: &str = "p2p:mobile-state";

#[cfg(desktop)]
async fn start_or_restart_host_inner(
    app: &AppHandle,
    replace_existing: bool,
) -> Result<HostStatus, String> {
    let state = app.state::<crate::DesktopState>();
    let p2p = app.state::<P2pManager>();
    if !state.has_bridge() {
        return Err("Python bridge is not running".to_string());
    }

    let remote_cfg =
        fetch_bridge_remote_config(state.bridge_port, &state.bridge_auth_token).await?;
    let (enabled, pc_name, relay_override) = remote_cfg.into_relay_override();

    let host_arc = p2p.host_handle();
    if replace_existing {
        let old = host_arc.lock().await.take();
        if let Some(h) = old {
            h.shutdown().await;
        }
    }

    if !enabled {
        let eid = load_or_create_endpoint_id(&p2p.data_dir()?)
            .ok()
            .map(|id| id.to_string());
        return Ok(HostStatus {
            running: false,
            endpoint_id: eid,
            relay_url: None,
            relay_source: None,
            connected_peers: 0,
            allowed_device_count: 0,
            pc_name,
        });
    }

    {
        let guard = host_arc.lock().await;
        if let Some(existing) = guard.as_ref() {
            return Ok(existing.status().await);
        }
    }

    let data_dir = p2p.data_dir()?;
    let config = HostConfig {
        data_dir,
        bridge_port: state.bridge_port,
        ws_port: state.bridge_port.saturating_add(1),
        bridge_token: state.bridge_auth_token.clone(),
        pc_name,
        relay_override,
        initial_allowed_endpoints: Vec::new(),
        sync_with_python_bridge: true,
        use_relay: true,
    };

    let started = P2pHost::start(config).await?;
    let status = started.status().await;

    let mut guard = host_arc.lock().await;
    if guard.is_some() {
        drop(guard);
        started.shutdown().await;
    } else {
        *guard = Some(started);
    }
    Ok(status)
}

#[cfg(desktop)]
pub async fn auto_start_host_if_enabled(app: AppHandle) {
    match start_or_restart_host_inner(&app, false).await {
        Ok(status) => {
            crate::restart_debug_log(format!(
                "p2p host auto-start complete running={} endpoint_id={}",
                status.running,
                status.endpoint_id.as_deref().unwrap_or("")
            ));
        }
        Err(error) => {
            crate::restart_debug_log(format!("p2p host auto-start skipped/failed: {error}"));
        }
    }
}

#[cfg(desktop)]
#[tauri::command]
pub async fn p2p_host_start(app: AppHandle) -> Result<HostStatus, String> {
    start_or_restart_host_inner(&app, false).await
}

#[cfg(desktop)]
#[tauri::command]
pub async fn p2p_host_stop(p2p: State<'_, P2pManager>) -> Result<HostStatus, String> {
    let old = p2p.host_handle().lock().await.take();
    if let Some(h) = old {
        h.shutdown().await;
    }
    let eid = p2p
        .data_dir()
        .ok()
        .and_then(|d| load_or_create_endpoint_id(&d).ok())
        .map(|id| id.to_string());
    Ok(HostStatus {
        running: false,
        endpoint_id: eid,
        relay_url: None,
        relay_source: None,
        connected_peers: 0,
        allowed_device_count: 0,
        pc_name: String::new(),
    })
}

#[cfg(desktop)]
#[tauri::command]
pub async fn p2p_host_status(p2p: State<'_, P2pManager>) -> Result<HostStatus, String> {
    let host_arc = p2p.host_handle();
    let guard = host_arc.lock().await;
    if let Some(host) = guard.as_ref() {
        return Ok(host.status().await);
    }
    let eid = p2p
        .data_dir()
        .ok()
        .and_then(|d| load_or_create_endpoint_id(&d).ok())
        .map(|id| id.to_string());
    Ok(HostStatus {
        running: false,
        endpoint_id: eid,
        relay_url: None,
        relay_source: None,
        connected_peers: 0,
        allowed_device_count: 0,
        pc_name: String::new(),
    })
}

#[cfg(desktop)]
#[tauri::command]
pub async fn p2p_host_create_pairing_qr(
    p2p: State<'_, P2pManager>,
    ttl_seconds: Option<u64>,
) -> Result<PairingQrInfo, String> {
    let host_arc = p2p.host_handle();
    let guard = host_arc.lock().await;
    let host = guard
        .as_ref()
        .ok_or_else(|| "P2P host is not running".to_string())?;
    host.create_pairing_qr(ttl_seconds)
}

#[cfg(desktop)]
#[tauri::command]
pub async fn p2p_host_revoke_device(
    state: State<'_, crate::DesktopState>,
    p2p: State<'_, P2pManager>,
    endpoint_id: String,
) -> Result<(), String> {
    revoke_bridge_device(state.bridge_port, &state.bridge_auth_token, &endpoint_id).await?;
    let host_arc = p2p.host_handle();
    let guard = host_arc.lock().await;
    if let Some(host) = guard.as_ref() {
        host.revoke_device(&endpoint_id, Some("revoked_by_user".to_string()))
            .await;
    }
    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
pub async fn p2p_host_sync_config(app: AppHandle) -> Result<HostStatus, String> {
    start_or_restart_host_inner(&app, true).await
}

fn mobile_emitter(app: &AppHandle) -> MobileStateEmitter {
    let handle = app.clone();
    Arc::new(move |status: MobileConnectionStatus| {
        let _ = handle.emit(MOBILE_STATE_EVENT, status);
    })
}

fn resolve_mobile_data_dir(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|p| p.join("p2p"))
}

fn make_relay_override(
    custom_relay_enabled: Option<bool>,
    custom_relay_url: Option<String>,
    custom_relay_quic_port: Option<u16>,
    bootstrap_url: Option<String>,
) -> RelayOverride {
    RelayOverride {
        custom_relay_enabled: custom_relay_enabled.unwrap_or(false),
        custom_relay_url: custom_relay_url.unwrap_or_default(),
        custom_relay_quic_port,
        bootstrap_url: bootstrap_url.unwrap_or_default(),
    }
}

#[tauri::command]
pub async fn p2p_mobile_pair(
    app: AppHandle,
    p2p: State<'_, P2pManager>,
    uri: String,
    device_name: String,
    custom_relay_enabled: Option<bool>,
    custom_relay_url: Option<String>,
    custom_relay_quic_port: Option<u16>,
    bootstrap_url: Option<String>,
) -> Result<MobileConnectionStatus, P2pCommandError> {
    let client = p2p.get_or_init_client(resolve_mobile_data_dir(&app), mobile_emitter(&app))?;
    let ov = make_relay_override(
        custom_relay_enabled,
        custom_relay_url,
        custom_relay_quic_port,
        bootstrap_url,
    );
    client.pair(&uri, &device_name, ov).await
}

#[tauri::command]
pub async fn p2p_mobile_connect(
    app: AppHandle,
    p2p: State<'_, P2pManager>,
    pc_endpoint_id: String,
    relay_url: String,
    device_name: String,
    custom_relay_enabled: Option<bool>,
    custom_relay_url: Option<String>,
    custom_relay_quic_port: Option<u16>,
    bootstrap_url: Option<String>,
) -> Result<MobileConnectionStatus, P2pCommandError> {
    let client = p2p.get_or_init_client(resolve_mobile_data_dir(&app), mobile_emitter(&app))?;
    let ov = make_relay_override(
        custom_relay_enabled,
        custom_relay_url,
        custom_relay_quic_port,
        bootstrap_url,
    );
    client
        .connect(&pc_endpoint_id, &relay_url, &device_name, ov)
        .await
}

#[tauri::command]
pub async fn p2p_mobile_disconnect(
    p2p: State<'_, P2pManager>,
) -> Result<MobileConnectionStatus, P2pCommandError> {
    let Some(client) = p2p.client_if_initialized() else {
        return Ok(MobileConnectionStatus::default());
    };
    Ok(client.disconnect().await)
}

#[tauri::command]
pub async fn p2p_mobile_status(
    p2p: State<'_, P2pManager>,
) -> Result<MobileConnectionStatus, String> {
    Ok(p2p
        .client_if_initialized()
        .map(|c| c.status())
        .unwrap_or_default())
}

#[tauri::command]
pub async fn p2p_mobile_identity(
    app: AppHandle,
    p2p: State<'_, P2pManager>,
) -> Result<String, P2pCommandError> {
    let dir = match p2p.data_dir() {
        Ok(d) => d,
        Err(err) => {
            let fb = resolve_mobile_data_dir(&app)
                .ok_or_else(|| P2pCommandError::new(ERR_PEER_OFFLINE, err))?;
            p2p.set_data_dir(fb.clone());
            fb
        }
    };
    let eid = load_or_create_endpoint_id(&dir)
        .map_err(|msg| P2pCommandError::new(ERR_PEER_OFFLINE, msg))?;
    Ok(eid.to_string())
}
