use std::{
    net::SocketAddr,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    },
    time::Duration,
};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use iroh::{endpoint::presets, Endpoint, EndpointAddr, EndpointId, RelayMode};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    time::timeout,
};

use super::{
    bootstrap::RelayOverride,
    host::{HostConfig, P2pHost},
    http_codec::{read_http_head, ParsedHttpHead},
    http_rewrite::{
        is_blocked_remote_route, rewrite_pc_inbound_http, rewrite_pc_inbound_ws_upgrade,
        PcInboundHttpResult,
    },
    identity::load_or_create_secret_key,
    local_proxy_auth::{
        P2P_AUTH_SCOPE_HEADER, P2P_SCOPE_PLUGIN, P2P_SCOPE_PUBLIC, PLUGIN_AUTH_COOKIE,
    },
    pairing::{now_unix_secs, PairingSessionStore},
    protocol::{
        read_control_frame, write_control_frame, ControlMessage, PairingUri,
        ERR_BRIDGE_UNAVAILABLE, ERR_PAIR_CODE_INVALID,
    },
    ws_frame::{write_ws_frame, WsFrame},
    ALPN, DEFAULT_RELAY_URL, PROTOCOL_VERSION, STREAM_TAG_CONTROL, STREAM_TAG_WS,
};

fn make_temp_dir(label: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "shinsekai-p2p-sec-{label}-{}-{}",
        std::process::id(),
        now_unix_secs()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn make_head(first_line: &str, headers: &[(&str, &str)]) -> ParsedHttpHead {
    ParsedHttpHead {
        first_line: first_line.to_string(),
        headers: headers
            .iter()
            .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
            .collect(),
    }
}

fn make_test_shp1_token(plugin_id: &str, sig: &str) -> String {
    let payload = URL_SAFE_NO_PAD.encode(plugin_id.as_bytes());
    format!("shp1.{payload}.{sig}")
}

#[test]
fn http_rewrite_blocks_absolute_and_scheme_relative_targets() {
    for remote_target in [
        "http://127.0.0.1:8787/api/remote/devices",
        "https://localhost:8787/api/remote/config?x=1",
        "//127.0.0.1:8787/api/remote/pairing/qr",
        "http://127.0.0.1:8787/api/v1/../%72emote/devices",
    ] {
        assert!(is_blocked_remote_route(remote_target));
        let head = make_head(&format!("GET {remote_target} HTTP/1.1"), &[]);
        assert!(matches!(
            rewrite_pc_inbound_http(&head, 8787, "pc_master_tok"),
            PcInboundHttpResult::BlockedRemoteRoute
        ));
    }

    for non_origin_target in [
        "http://127.0.0.1:8787/api/config",
        "//127.0.0.1:8787/api/config",
        "/\\api/config",
    ] {
        let head = make_head(&format!("GET {non_origin_target} HTTP/1.1"), &[]);
        assert!(matches!(
            rewrite_pc_inbound_http(&head, 8787, "pc_master_tok"),
            PcInboundHttpResult::BadRequest(_)
        ));
    }
}

#[test]
fn ws_upgrade_enforces_master_scope_and_origin_form() {
    let master_ws = make_head(
        "GET /ws?sessionId=s1 HTTP/1.1",
        &[
            (P2P_AUTH_SCOPE_HEADER, "master"),
            ("Upgrade", "websocket"),
            ("Connection", "Upgrade"),
        ],
    );
    let rewritten = rewrite_pc_inbound_ws_upgrade(&master_ws, 8787, 8788, "pc_master_99").unwrap();
    let rewritten_str = String::from_utf8(rewritten).unwrap();
    assert!(
        rewritten_str.contains("GET /ws?sessionId=s1&shinsekai_bridge_token=pc_master_99 HTTP/1.1")
    );
    assert!(!rewritten_str
        .to_ascii_lowercase()
        .contains("x-shinsekai-p2p-auth-scope"));

    let plugin_tok = make_test_shp1_token("com.shinsekai.werewolf", "sig_valid_0123456789");
    let ws_cases = [
        make_head(
            "GET /ws?sessionId=s1 HTTP/1.1",
            &[
                (P2P_AUTH_SCOPE_HEADER, P2P_SCOPE_PLUGIN),
                ("X-Shinsekai-Bridge-Token", &plugin_tok),
            ],
        ),
        make_head(
            &format!("GET /ws?sessionId=s1&shinsekai_bridge_token={plugin_tok} HTTP/1.1"),
            &[],
        ),
        make_head(
            "GET /ws?sessionId=s1 HTTP/1.1",
            &[("Cookie", &format!("{PLUGIN_AUTH_COOKIE}={plugin_tok}"))],
        ),
        make_head(
            "GET /api/health HTTP/1.1",
            &[(P2P_AUTH_SCOPE_HEADER, P2P_SCOPE_PUBLIC)],
        ),
        make_head(
            "GET /ws?sessionId=s1 HTTP/1.1",
            &[(P2P_AUTH_SCOPE_HEADER, "unknown")],
        ),
        make_head("GET http://127.0.0.1:8788/ws HTTP/1.1", &[]),
        make_head("GET http://127.0.0.1:8788/api/remote/ws HTTP/1.1", &[]),
    ];
    for case in &ws_cases {
        assert!(rewrite_pc_inbound_ws_upgrade(case, 8787, 8788, "pc_master_99").is_err());
    }
}

#[test]
fn pairing_uri_encodes_relay_quic_port_and_direct_addrs() {
    let eid = load_or_create_secret_key(&make_temp_dir("uri-addrs"))
        .unwrap()
        .public()
        .to_string();
    let custom_uri = PairingUri {
        version: PROTOCOL_VERSION,
        endpoint_id: eid.clone(),
        relay_url: DEFAULT_RELAY_URL.to_string(),
        relay_quic_port: Some(9443),
        direct_addrs: vec!["192.168.1.50:51234".parse().unwrap()],
        pair_code: "PairCode_123456".to_string(),
        expires_at: 1_900_000_000,
        lan_hint: Some("192.168.1.50:8787".to_string()),
        pc_name: Some("Desk PC".to_string()),
    };
    let encoded = custom_uri.to_uri_string().unwrap();
    let decoded = PairingUri::parse(&encoded).unwrap();
    assert_eq!(decoded.relay_quic_port, Some(9443));
    assert_eq!(decoded.direct_addrs, custom_uri.direct_addrs);

    let direct_only = PairingUri {
        version: PROTOCOL_VERSION,
        endpoint_id: eid.clone(),
        relay_url: String::new(),
        relay_quic_port: None,
        direct_addrs: vec!["192.168.1.50:51234".parse().unwrap()],
        pair_code: "PairCode_123456".to_string(),
        expires_at: 1_900_000_000,
        lan_hint: None,
        pc_name: None,
    };
    let encoded_direct = direct_only.to_uri_string().unwrap();
    let parsed_direct = PairingUri::parse(&encoded_direct).unwrap();
    assert!(parsed_direct.relay_url.is_empty());
    assert_eq!(parsed_direct.direct_addrs, direct_only.direct_addrs);

    assert_eq!(
        PairingUri::parse(&format!(
            "shinsekai://pair?v=1&eid={eid}&code=PairCode_123456&exp=1900000000"
        ))
        .unwrap_err()
        .0,
        Some(ERR_PAIR_CODE_INVALID)
    );
    assert_eq!(
        PairingUri::parse(&format!(
            "shinsekai://pair?v=1&eid={eid}&addr=192.168.1.50:51234&rqp=9443&code=PairCode_123456&exp=1900000000"
        ))
        .unwrap_err()
        .0,
        Some(ERR_PAIR_CODE_INVALID)
    );
    assert!(PairingUri::parse(&format!(
        "shinsekai://pair?v=1&eid={eid}&relay=https://example.com/&rqp=bad&code=PairCode_123456&exp=1900000000"
    ))
    .is_err());
}

#[test]
fn pairing_session_restore_allows_retry_without_clobbering_newer_session() {
    let store = PairingSessionStore::new();
    let first = store.create_at(1_000, 120).unwrap();
    let taken = store.take_if_valid_at(&first.pair_code, 1_010).unwrap();
    store.restore_if_empty_at(taken.clone(), 1_020);
    assert!(store.take_if_valid_at(&first.pair_code, 1_025).is_ok());

    let newer = store.create_at(1_030, 120).unwrap();
    store.restore_if_empty_at(taken, 1_035);
    assert!(store.take_if_valid_at(&newer.pair_code, 1_040).is_ok());
}

#[tokio::test]
async fn host_closes_conn_and_aborts_ws_stream_when_control_stream_closes() {
    let pc_dir = make_temp_dir("ctrl-close-pc");
    let ws_listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let ws_port = ws_listener.local_addr().unwrap().port();
    let ws_task = tokio::spawn(async move {
        if let Ok((mut sock, _)) = ws_listener.accept().await {
            let _ = read_http_head(&mut sock).await;
            let resp = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n\r\n";
            let _ = sock.write_all(resp.as_bytes()).await;
            let _ = write_ws_frame(
                &mut sock,
                &WsFrame {
                    fin: true,
                    rsv: 0,
                    opcode: 0x1,
                    masked: false,
                    mask_key: [0; 4],
                    payload: b"hello".to_vec(),
                },
            )
            .await;
            let mut sink = [0u8; 64];
            let _ = sock.read(&mut sink).await;
        }
    });

    let host = P2pHost::start(HostConfig {
        data_dir: pc_dir.clone(),
        bridge_port: 1,
        ws_port,
        bridge_token: "pc_secret".to_string(),
        pc_name: "Test PC".to_string(),
        relay_override: RelayOverride::default(),
        initial_allowed_endpoints: Vec::new(),
        sync_with_python_bridge: false,
        use_relay: false,
    })
    .await
    .unwrap();
    let qr = host.create_pairing_qr(Some(120)).unwrap();
    let uri = PairingUri::parse(&qr.uri).unwrap();
    let pc_eid: EndpointId = uri.endpoint_id.parse().unwrap();
    let mut addr = EndpointAddr::new(pc_eid);
    for a in uri.direct_addrs {
        addr = addr.with_ip_addr(a);
    }

    let client_ep = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Disabled)
        .bind()
        .await
        .unwrap();
    let conn = timeout(Duration::from_secs(5), client_ep.connect(addr, ALPN))
        .await
        .unwrap()
        .unwrap();
    let (mut ctrl_send, mut ctrl_recv) = conn.open_bi().await.unwrap();
    ctrl_send.write_all(&[STREAM_TAG_CONTROL]).await.unwrap();
    write_control_frame(
        &mut ctrl_send,
        &ControlMessage::PairRequest {
            pair_code: uri.pair_code,
            device_name: "Test Phone".to_string(),
            protocol_version: PROTOCOL_VERSION,
        },
    )
    .await
    .unwrap();
    let ControlMessage::PairResponse { ok: true, .. } =
        read_control_frame(&mut ctrl_recv).await.unwrap()
    else {
        panic!("expected PairResponse ok");
    };

    let (mut ws_send, mut ws_recv) = conn.open_bi().await.unwrap();
    ws_send.write_all(&[STREAM_TAG_WS]).await.unwrap();
    ws_send
        .write_all(b"GET /ws?sessionId=s1 HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n")
        .await
        .unwrap();
    let (ws_head, _) = read_http_head(&mut ws_recv).await.unwrap().unwrap();
    assert!(ws_head.first_line.starts_with("HTTP/1.1 101"));

    // Close only the control stream while the WS stream stays open.
    let _ = ctrl_send.finish();
    drop(ctrl_send);
    drop(ctrl_recv);

    assert!(timeout(Duration::from_secs(2), conn.closed()).await.is_ok());

    client_ep.close().await;
    host.shutdown().await;
    ws_task.abort();
    let _ = std::fs::remove_dir_all(pc_dir);
}

#[tokio::test]
async fn host_pairing_rolls_back_and_allows_retry_when_bridge_register_fails() {
    let pc_dir = make_temp_dir("pair-rollback-pc");
    let mob_dir = make_temp_dir("pair-rollback-mob");
    let register_attempts = Arc::new(AtomicUsize::new(0));
    let attempts_ref = Arc::clone(&register_attempts);

    let bridge_listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let bridge_port = bridge_listener.local_addr().unwrap().port();
    let bridge_task = tokio::spawn(async move {
        loop {
            let Ok((mut sock, _)) = bridge_listener.accept().await else {
                break;
            };
            let attempts = Arc::clone(&attempts_ref);
            tokio::spawn(async move {
                let Ok(Some((head, _))) = read_http_head(&mut sock).await else {
                    return;
                };
                let (status, body) = if head.first_line.starts_with("GET /api/remote/devices ") {
                    ("200 OK", r#"{"devices":[]}"#)
                } else if head
                    .first_line
                    .starts_with("POST /api/remote/devices/register ")
                {
                    let n = attempts.fetch_add(1, Ordering::SeqCst);
                    if n == 0 {
                        ("500 Internal Server Error", r#"{"error":"bridge failure"}"#)
                    } else {
                        ("200 OK", r#"{"device":{"endpointId":"ok"}}"#)
                    }
                } else {
                    ("404 Not Found", r#"{"error":"not found"}"#)
                };
                let resp = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = sock.write_all(resp.as_bytes()).await;
            });
        }
    });

    let host = P2pHost::start(HostConfig {
        data_dir: pc_dir.clone(),
        bridge_port,
        ws_port: bridge_port.saturating_add(1),
        bridge_token: "pc_secret".to_string(),
        pc_name: "Test PC".to_string(),
        relay_override: RelayOverride::default(),
        initial_allowed_endpoints: Vec::new(),
        sync_with_python_bridge: true,
        use_relay: false,
    })
    .await
    .unwrap();
    let qr = host.create_pairing_qr(Some(120)).unwrap();
    let uri = PairingUri::parse(&qr.uri).unwrap();
    let pc_eid: EndpointId = uri.endpoint_id.parse().unwrap();
    let mut addr = EndpointAddr::new(pc_eid);
    for a in uri.direct_addrs {
        addr = addr.with_ip_addr(a);
    }

    let mob_secret = load_or_create_secret_key(&mob_dir).unwrap();
    let client_ep = Endpoint::builder(presets::Minimal)
        .secret_key(mob_secret)
        .relay_mode(RelayMode::Disabled)
        .bind()
        .await
        .unwrap();

    // First attempt: bridge registration returns 500 -> PairResponse must fail and roll back.
    let conn1 = client_ep.connect(addr.clone(), ALPN).await.unwrap();
    let (mut send1, mut recv1) = conn1.open_bi().await.unwrap();
    send1.write_all(&[STREAM_TAG_CONTROL]).await.unwrap();
    write_control_frame(
        &mut send1,
        &ControlMessage::PairRequest {
            pair_code: qr.pair_code.clone(),
            device_name: "Phone 1".to_string(),
            protocol_version: PROTOCOL_VERSION,
        },
    )
    .await
    .unwrap();
    let ControlMessage::PairResponse { ok, error_code, .. } =
        read_control_frame(&mut recv1).await.unwrap()
    else {
        panic!("expected PairResponse");
    };
    assert!(!ok);
    assert_eq!(error_code.as_deref(), Some(ERR_BRIDGE_UNAVAILABLE));
    assert_eq!(host.status().await.allowed_device_count, 0);
    drop(conn1);

    // Second attempt: bridge succeeds -> same pair_code can be retried and commits.
    let conn2 = client_ep.connect(addr, ALPN).await.unwrap();
    let (mut send2, mut recv2) = conn2.open_bi().await.unwrap();
    send2.write_all(&[STREAM_TAG_CONTROL]).await.unwrap();
    write_control_frame(
        &mut send2,
        &ControlMessage::PairRequest {
            pair_code: qr.pair_code,
            device_name: "Phone 1".to_string(),
            protocol_version: PROTOCOL_VERSION,
        },
    )
    .await
    .unwrap();
    let ControlMessage::PairResponse { ok: ok2, .. } =
        read_control_frame(&mut recv2).await.unwrap()
    else {
        panic!("expected PairResponse");
    };
    assert!(ok2);
    assert_eq!(host.status().await.allowed_device_count, 1);

    client_ep.close().await;
    host.shutdown().await;
    bridge_task.abort();
    let _ = std::fs::remove_dir_all(pc_dir);
    let _ = std::fs::remove_dir_all(mob_dir);
}

#[tokio::test]
async fn host_relay_disabled_qr_omits_fake_relay_and_carries_direct_addrs() {
    let pc_dir = make_temp_dir("relay-disabled-qr");
    let host = P2pHost::start(HostConfig {
        data_dir: pc_dir.clone(),
        bridge_port: 18787,
        ws_port: 18788,
        bridge_token: "pc_secret".to_string(),
        pc_name: "LAN PC".to_string(),
        relay_override: RelayOverride::default(),
        initial_allowed_endpoints: Vec::new(),
        sync_with_python_bridge: false,
        use_relay: false,
    })
    .await
    .unwrap();

    let status = host.status().await;
    assert!(status.relay_url.is_none());
    assert_eq!(status.relay_source.as_deref(), Some("disabled"));

    let qr = host.create_pairing_qr(Some(120)).unwrap();
    assert!(qr.relay_url.is_empty());
    assert!(qr.relay_quic_port.is_none());
    assert!(!qr.direct_addrs.is_empty());

    let parsed = PairingUri::parse(&qr.uri).unwrap();
    assert!(parsed.relay_url.is_empty());
    assert!(!parsed.direct_addrs.is_empty());
    let bound_ports: Vec<u16> = host
        .endpoint_addr()
        .ip_addrs()
        .map(SocketAddr::port)
        .collect();
    assert!(parsed
        .direct_addrs
        .iter()
        .all(|a| a.port() != 18787 && bound_ports.contains(&a.port())));

    host.shutdown().await;
    let _ = std::fs::remove_dir_all(pc_dir);
}
