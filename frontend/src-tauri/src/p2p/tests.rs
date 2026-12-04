use std::{
    net::{IpAddr, Ipv4Addr, SocketAddr},
    str::FromStr,
    time::Duration,
};

use iroh::{endpoint::presets, Endpoint, EndpointAddr, RelayMode, RelayUrl, Watcher};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    time::timeout,
};

use super::{
    bootstrap::{resolve_relay_config, RelayOverride},
    client::P2pClient,
    host::{HostConfig, P2pHost},
    http_codec::{read_http_head, ParsedHttpHead},
    http_rewrite::{
        is_blocked_remote_route, replace_token_with_sentinel, rewrite_mobile_payload_text,
        rewrite_pc_inbound_http, PcInboundHttpResult,
    },
    identity::load_or_create_secret_key,
    pairing::{now_unix_secs, PairingSessionStore},
    protocol::{
        read_control_frame, write_control_frame, ControlMessage, PairingUri, ERR_DEVICE_REVOKED,
        ERR_PAIR_CODE_EXPIRED, ERR_PAIR_CODE_INVALID, ERR_PROTOCOL_MISMATCH,
    },
    ws_frame::{read_ws_frame, write_ws_frame, WsFrame},
    ALPN, DEFAULT_RELAY_URL, P2P_TOKEN_SENTINEL, PROTOCOL_VERSION, STREAM_TAG_CONTROL,
};

fn make_temp_dir(label: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "shinsekai-p2p-{label}-{}-{}",
        std::process::id(),
        now_unix_secs()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn identity_persists_across_reloads() {
    let dir = make_temp_dir("identity");
    let first = load_or_create_secret_key(&dir).unwrap();
    let second = load_or_create_secret_key(&dir).unwrap();
    assert_eq!(first.public(), second.public());
    assert_eq!(first.to_bytes(), second.to_bytes());
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn pairing_uri_roundtrip_and_validation() {
    let key = load_or_create_secret_key(&make_temp_dir("uri-key")).unwrap();
    let eid = key.public().to_string();
    let uri = PairingUri {
        version: PROTOCOL_VERSION,
        endpoint_id: eid.clone(),
        relay_url: DEFAULT_RELAY_URL.to_string(),
        pair_code: "AbCdEf123456".to_string(),
        expires_at: 1_900_000_000,
        lan_hint: Some("192.168.1.25:8787".to_string()),
        pc_name: Some("Studio PC".to_string()),
    };
    let encoded = uri.to_uri_string().unwrap();
    assert!(encoded.starts_with("shinsekai://pair?"));
    let parsed = PairingUri::parse(&encoded).unwrap();
    assert_eq!(parsed.endpoint_id, eid);
    assert_eq!(parsed.relay_url, DEFAULT_RELAY_URL);
    assert_eq!(parsed.pair_code, "AbCdEf123456");
    assert_eq!(parsed.expires_at, 1_900_000_000);
    assert_eq!(parsed.lan_hint.as_deref(), Some("192.168.1.25:8787"));
    assert_eq!(parsed.pc_name.as_deref(), Some("Studio PC"));

    let bad_scheme = PairingUri::parse("https://example.com/pair");
    assert_eq!(bad_scheme.unwrap_err().0, Some(ERR_PAIR_CODE_INVALID));

    let bad_ver = encoded.replace("v=1", "v=99");
    assert_eq!(
        PairingUri::parse(&bad_ver).unwrap_err().0,
        Some(ERR_PROTOCOL_MISMATCH)
    );
}

#[test]
fn pairing_session_single_use_and_expiry() {
    let store = PairingSessionStore::new();
    let session = store.create_at(1_000, 300).unwrap();
    assert_eq!(session.expires_at, 1_300);

    assert_eq!(
        store.consume_at("wrong-code", 1_100),
        Err(ERR_PAIR_CODE_INVALID)
    );
    assert_eq!(store.consume_at(&session.pair_code, 1_100), Ok(()));
    assert_eq!(
        store.consume_at(&session.pair_code, 1_105),
        Err(ERR_PAIR_CODE_INVALID)
    );

    let expired = store.create_at(1_000, 60).unwrap();
    assert_eq!(
        store.consume_at(&expired.pair_code, 1_061),
        Err(ERR_PAIR_CODE_EXPIRED)
    );
}

#[test]
fn http_rewrite_blocks_remote_routes_and_sanitizes_tokens() {
    assert!(is_blocked_remote_route("/api/remote"));
    assert!(is_blocked_remote_route("/api/remote/devices?x=1"));
    assert!(is_blocked_remote_route("/api/%72emote/config"));
    assert!(is_blocked_remote_route("/api/v1/../remote/pairing/qr"));
    assert!(!is_blocked_remote_route("/api/characters/list"));

    let blocked = ParsedHttpHead {
        first_line: "POST /api/remote/devices/revoke?foo=1 HTTP/1.1".to_string(),
        headers: vec![("X-Shinsekai-Bridge-Token".to_string(), "evil".to_string())],
    };
    assert!(matches!(
        rewrite_pc_inbound_http(&blocked, 8787, "pc_tok"),
        PcInboundHttpResult::BlockedRemoteRoute
    ));

    let allowed = ParsedHttpHead {
        first_line: "GET /api/chat/session?a=1&shinsekai_bridge_token=client_tok HTTP/1.1"
            .to_string(),
        headers: vec![
            ("Host".to_string(), "127.0.0.1:9999".to_string()),
            (
                "X-Shinsekai-Bridge-Token".to_string(),
                "client_tok".to_string(),
            ),
            (
                "Cookie".to_string(),
                "theme=dark; shinsekai_bridge_token=client_tok".to_string(),
            ),
        ],
    };
    let PcInboundHttpResult::Forward { head_bytes, .. } =
        rewrite_pc_inbound_http(&allowed, 8787, "pc_master_999")
    else {
        panic!("expected Forward");
    };
    let head_str = String::from_utf8(head_bytes).unwrap();
    assert!(head_str.contains("GET /api/chat/session?a=1 HTTP/1.1"));
    assert!(head_str.contains("X-Shinsekai-Bridge-Token: pc_master_999"));
    assert!(!head_str.contains("client_tok"));
    assert!(head_str.contains("Cookie: theme=dark"));

    let pc_json = r#"{"wsUrl":"ws://127.0.0.1:8788/ws?shinsekai_bridge_token=pc_master_999","media":"http://127.0.0.1:8787/api/media/a.png"}"#;
    let scrubbed = replace_token_with_sentinel(pc_json, "pc_master_999");
    assert!(!scrubbed.contains("pc_master_999"));
    assert!(scrubbed.contains(P2P_TOKEN_SENTINEL));

    let mobile_json = rewrite_mobile_payload_text(&scrubbed, 8787, 8788, 54321, "mob_local_123");
    assert!(mobile_json.contains("ws://127.0.0.1:54321/ws?shinsekai_bridge_token=mob_local_123"));
    assert!(mobile_json.contains("http://127.0.0.1:54321/api/media/a.png"));
    assert!(!mobile_json.contains(P2P_TOKEN_SENTINEL));
}

#[tokio::test]
async fn bootstrap_defaults_and_protocol_mismatch() {
    let dir = make_temp_dir("bootstrap");
    let resolved = resolve_relay_config(&dir, &RelayOverride::default(), None)
        .await
        .unwrap();
    assert_eq!(resolved.primary_url, DEFAULT_RELAY_URL);
    assert_eq!(resolved.source, "fallback");

    // Mock HTTP bootstrap server advertising minProtocolVersion = 99
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let srv = tokio::spawn(async move {
        if let Ok((mut sock, _)) = listener.accept().await {
            let mut tmp = [0u8; 1024];
            let _ = sock.read(&mut tmp).await;
            let body = r#"{"version":1,"minProtocolVersion":99,"relays":[{"url":"https://www.dreemurr.com.cn/shinsekai/service/","quicPort":7842}]}"#;
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = sock.write_all(resp.as_bytes()).await;
        }
    });

    let err = resolve_relay_config(
        &dir,
        &RelayOverride {
            bootstrap_url: format!("http://127.0.0.1:{port}/bootstrap.json"),
            ..Default::default()
        },
        None,
    )
    .await
    .unwrap_err();
    assert_eq!(err.error_code, ERR_PROTOCOL_MISMATCH);
    let _ = srv.await;
    let _ = std::fs::remove_dir_all(dir);
}

#[tokio::test]
async fn in_process_p2p_pair_http_ws_and_revoke_e2e() {
    let pc_dir = make_temp_dir("e2e-pc");
    let mob_dir = make_temp_dir("e2e-mob");
    let pc_token = "pc_secret_master_token_abc";

    // Mock local HTTP bridge
    let http_listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let http_port = http_listener.local_addr().unwrap().port();
    // Mock local WS chat stream
    let ws_listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let ws_port = ws_listener.local_addr().unwrap().port();

    let pc_tok_http = pc_token.to_string();
    let http_task = tokio::spawn(async move {
        loop {
            let Ok((mut sock, _)) = http_listener.accept().await else {
                break;
            };
            let tok = pc_tok_http.clone();
            tokio::spawn(async move {
                let Ok(Some((head, _))) = read_http_head(&mut sock).await else {
                    return;
                };
                if head.header("x-shinsekai-bridge-token") != Some(tok.as_str()) {
                    let body = r#"{"error":"unauthorized"}"#;
                    let r = format!(
                        "HTTP/1.1 401 Unauthorized\r\nContent-Length: {}\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = sock.write_all(r.as_bytes()).await;
                    return;
                }
                let json = format!(
                    r#"{{"ok":true,"wsUrl":"ws://127.0.0.1:{ws_port}/ws?shinsekai_bridge_token={tok}","mediaUrl":"http://127.0.0.1:{http_port}/api/media/a.png?shinsekai_bridge_token={tok}"}}"#
                );
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nSet-Cookie: shinsekai_bridge_token={tok}; Path=/\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    json.len(),
                    json
                );
                let _ = sock.write_all(resp.as_bytes()).await;
            });
        }
    });

    let pc_tok_ws = pc_token.to_string();
    let ws_task = tokio::spawn(async move {
        while let Ok((mut sock, _)) = ws_listener.accept().await {
            let tok = pc_tok_ws.clone();
            tokio::spawn(async move {
                let Ok(Some((head, _))) = read_http_head(&mut sock).await else {
                    return;
                };
                assert!(head
                    .first_line
                    .contains(&format!("shinsekai_bridge_token={tok}")));
                assert!(!head.first_line.contains("client_spoof"));
                let resp = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n\r\n";
                let _ = sock.write_all(resp.as_bytes()).await;
                let msg = format!(
                    r#"{{"type":"event","url":"http://127.0.0.1:{http_port}/img.png?shinsekai_bridge_token={tok}"}}"#
                );
                let frame = WsFrame {
                    fin: true,
                    rsv: 0,
                    opcode: 0x1,
                    masked: false,
                    mask_key: [0; 4],
                    payload: msg.into_bytes(),
                };
                let _ = write_ws_frame(&mut sock, &frame).await;
                tokio::time::sleep(Duration::from_millis(150)).await;
            });
        }
    });

    let host = P2pHost::start(HostConfig {
        data_dir: pc_dir.clone(),
        bridge_port: http_port,
        ws_port,
        bridge_token: pc_token.to_string(),
        pc_name: "Test PC".to_string(),
        relay_override: RelayOverride::default(),
        initial_allowed_endpoints: Vec::new(),
        sync_with_python_bridge: false,
        use_relay: false,
    })
    .await
    .unwrap();

    let qr = host.create_pairing_qr(Some(120)).unwrap();
    let direct_addrs: Vec<SocketAddr> = host
        .endpoint_addr()
        .ip_addrs()
        .map(|addr| {
            if addr.ip().is_unspecified() {
                SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), addr.port())
            } else {
                *addr
            }
        })
        .collect();
    assert!(!direct_addrs.is_empty());

    let client = P2pClient::new(mob_dir.clone(), None);
    let status = client
        .pair_internal(
            &qr.uri,
            "Pixel Phone",
            RelayOverride::default(),
            &direct_addrs,
            false,
        )
        .await
        .unwrap();
    assert_eq!(status.state, "connected");
    let local_base = status.local_base_url.unwrap();
    let local_tok = status.local_token.unwrap();
    let local_port: u16 = local_base.rsplit(':').next().unwrap().parse().unwrap();

    // 1. Authorized HTTP proxy call verifies token isolation & URL rewrite
    let http_client = reqwest::Client::new();
    let res = http_client
        .get(format!("{local_base}/api/chat/session"))
        .header("X-Shinsekai-Bridge-Token", &local_tok)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), reqwest::StatusCode::OK);
    assert!(res.headers().get("set-cookie").is_none());
    let text = res.text().await.unwrap();
    assert!(!text.contains(pc_token));
    assert!(!text.contains(P2P_TOKEN_SENTINEL));
    assert!(text.contains(&format!(
        "ws://127.0.0.1:{local_port}/ws?shinsekai_bridge_token={local_tok}"
    )));
    assert!(text.contains(&format!(
        "http://127.0.0.1:{local_port}/api/media/a.png?shinsekai_bridge_token={local_tok}"
    )));

    // 2. /api/remote/* blocked by PC host
    let blocked = http_client
        .post(format!("{local_base}/api/remote/devices/revoke"))
        .header("X-Shinsekai-Bridge-Token", &local_tok)
        .send()
        .await
        .unwrap();
    assert_eq!(blocked.status(), reqwest::StatusCode::FORBIDDEN);
    assert!(blocked
        .text()
        .await
        .unwrap()
        .contains("remote_desktop_only"));

    // 3. WebSocket proxy text frame sanitization
    let mut ws_sock = TcpStream::connect(("127.0.0.1", local_port)).await.unwrap();
    let ws_req = format!(
        "GET /ws?sessionId=s1&shinsekai_bridge_token={local_tok}&token=client_spoof HTTP/1.1\r\nHost: 127.0.0.1:{local_port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
    );
    ws_sock.write_all(ws_req.as_bytes()).await.unwrap();
    let (_ws_resp_head, leftover) = read_http_head(&mut ws_sock).await.unwrap().unwrap();
    let mut carry = leftover;
    let frame = read_ws_frame(&mut ws_sock, &mut carry)
        .await
        .unwrap()
        .unwrap();
    let ws_payload = String::from_utf8(frame.payload).unwrap();
    assert!(!ws_payload.contains(pc_token));
    assert!(ws_payload.contains(&format!(
        "http://127.0.0.1:{local_port}/img.png?shinsekai_bridge_token={local_tok}"
    )));
    drop(ws_sock);

    // 4. Revoke mobile device -> drops connection and rejects AuthHello with DEVICE_REVOKED
    let mob_eid = load_or_create_secret_key(&mob_dir)
        .unwrap()
        .public()
        .to_string();
    host.revoke_device(&mob_eid, Some("test revoke".to_string()))
        .await;
    tokio::time::sleep(Duration::from_millis(250)).await;
    assert_eq!(client.status().state, "auth_revoked");

    let reconnect_err = client
        .connect_internal(
            &qr.endpoint_id,
            &qr.relay_url,
            "Pixel Phone",
            RelayOverride::default(),
            &direct_addrs,
            false,
        )
        .await
        .unwrap_err();
    assert_eq!(reconnect_err.error_code, ERR_DEVICE_REVOKED);

    host.shutdown().await;
    http_task.abort();
    ws_task.abort();
    let _ = std::fs::remove_dir_all(pc_dir);
    let _ = std::fs::remove_dir_all(mob_dir);
}

#[tokio::test]
#[ignore = "hits live contributor relay at dreemurr.com.cn"]
async fn live_contributor_relay_smoke() {
    let dir_a = make_temp_dir("relay-a");
    let dir_b = make_temp_dir("relay-b");
    let resolved = resolve_relay_config(&dir_a, &RelayOverride::default(), None)
        .await
        .unwrap();
    let relay_url = RelayUrl::from_str(&resolved.primary_url).unwrap();

    let ep_a = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Custom(resolved.relay_map.clone()))
        .bind()
        .await
        .unwrap();
    let ep_b = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Custom(resolved.relay_map))
        .alpns(vec![ALPN.to_vec()])
        .bind()
        .await
        .unwrap();

    if timeout(Duration::from_secs(12), ep_a.online())
        .await
        .is_err()
    {
        let statuses = ep_a.home_relay_status().get();
        panic!("ep_a.online() timed out; home_relay_status = {statuses:#?}");
    }
    if timeout(Duration::from_secs(12), ep_b.online())
        .await
        .is_err()
    {
        let statuses = ep_b.home_relay_status().get();
        panic!("ep_b.online() timed out; home_relay_status = {statuses:#?}");
    }

    let b_id = ep_b.id();
    let srv = tokio::spawn(async move {
        let incoming = ep_b.accept().await.unwrap();
        let conn = incoming.accept().unwrap().await.unwrap();
        let (mut send, mut recv) = conn.accept_bi().await.unwrap();
        let mut tag = [0u8; 1];
        let _ = recv.read_exact(&mut tag).await.unwrap();
        assert_eq!(tag[0], STREAM_TAG_CONTROL);
        let msg = read_control_frame(&mut recv).await.unwrap();
        if let ControlMessage::Ping { ts_ms } = msg {
            write_control_frame(&mut send, &ControlMessage::Pong { ts_ms })
                .await
                .unwrap();
        } else {
            panic!("expected ping");
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
        ep_b.close().await;
    });

    let target = EndpointAddr::new(b_id).with_relay_url(relay_url);
    let conn = timeout(Duration::from_secs(15), ep_a.connect(target, ALPN))
        .await
        .unwrap()
        .unwrap();
    let (mut send, mut recv) = conn.open_bi().await.unwrap();
    send.write_all(&[STREAM_TAG_CONTROL]).await.unwrap();
    write_control_frame(&mut send, &ControlMessage::Ping { ts_ms: 42 })
        .await
        .unwrap();
    let pong = read_control_frame(&mut recv).await.unwrap();
    assert_eq!(pong, ControlMessage::Pong { ts_ms: 42 });

    ep_a.close().await;
    srv.await.unwrap();
    let _ = std::fs::remove_dir_all(dir_a);
    let _ = std::fs::remove_dir_all(dir_b);
}
