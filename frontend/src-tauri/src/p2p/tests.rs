use std::{str::FromStr, time::Duration};

use iroh::{endpoint::presets, Endpoint, EndpointAddr, RelayMode, RelayUrl, Watcher};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    time::timeout,
};

use super::{
    bootstrap::{resolve_relay_config, RelayOverride},
    http_codec::ParsedHttpHead,
    http_rewrite::{
        is_blocked_remote_route, replace_token_with_sentinel, rewrite_mobile_payload_text,
        rewrite_pc_inbound_http, PcInboundHttpResult,
    },
    identity::load_or_create_secret_key,
    pairing::{now_unix_secs, PairingSessionStore},
    protocol::{
        read_control_frame, write_control_frame, ControlMessage, PairingUri, ERR_PAIR_CODE_EXPIRED,
        ERR_PAIR_CODE_INVALID, ERR_PROTOCOL_MISMATCH,
    },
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
        relay_quic_port: None,
        direct_addrs: Vec::new(),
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
