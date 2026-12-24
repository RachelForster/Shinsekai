use std::{
    net::{IpAddr, Ipv4Addr, SocketAddr},
    sync::{Arc, Mutex},
};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use tokio::{
    io::AsyncWriteExt,
    net::{TcpListener, TcpStream},
};

use super::{
    bootstrap::RelayOverride,
    client::P2pClient,
    host::{HostConfig, P2pHost},
    http_codec::{extract_request_target, read_http_body, read_http_head, ParsedHttpHead},
    http_rewrite::{rewrite_pc_inbound_http, PcInboundHttpResult},
    local_proxy_auth::{
        extract_plugin_frontend_owner, is_public_sdk_or_health_route, IssuedPluginTokenRegistry,
        P2P_AUTH_SCOPE_HEADER, P2P_SCOPE_PLUGIN, P2P_SCOPE_PUBLIC,
    },
    pairing::now_unix_secs,
    P2P_TOKEN_SENTINEL,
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

fn make_test_shp1_token(plugin_id: &str, sig: &str) -> String {
    let payload = URL_SAFE_NO_PAD.encode(plugin_id.as_bytes());
    format!("shp1.{payload}.{sig}")
}

#[test]
fn registry_records_valid_tokens_and_ignores_malformed() {
    let valid_ww = make_test_shp1_token("com.shinsekai.werewolf", "sig_werewolf_0123456789");
    let valid_probe = make_test_shp1_token("local.probe", "sig_probe_0123456789");
    let json = format!(
        r#"{{"pages":[{{"frontendUrl":"/api/plugins/com.shinsekai.werewolf/frontend/?shinsekai_bridge_token={valid_ww}"}},{{"frontendUrl":"/api/plugins/local.probe/frontend/?shinsekai_bridge_token={valid_probe}"}}],"bad":["shp1.notbase64!.1234567890abcdef","shp1..1234567890abcdef","shp1.Zm9v.short","shp1.Zm9v.1234567890abcdef.extra"]}}"#
    );

    let mut reg = IssuedPluginTokenRegistry::default();
    reg.record_from_text(&json);

    assert_eq!(
        reg.lookup_plugin_id(&valid_ww).as_deref(),
        Some("com.shinsekai.werewolf")
    );
    assert_eq!(
        reg.lookup_plugin_id(&valid_probe).as_deref(),
        Some("local.probe")
    );
    assert_eq!(
        reg.latest_token_for_plugin("com.shinsekai.werewolf")
            .as_deref(),
        Some(valid_ww.as_str())
    );
    assert!(reg.lookup_plugin_id("shp1.Zm9v.short").is_none());
    assert!(reg
        .lookup_plugin_id("shp1.Zm9v.1234567890abcdef.extra")
        .is_none());
}

#[test]
fn public_sdk_and_frontend_owner_path_checks() {
    for (m, p) in [
        ("GET", "/api/health"),
        ("HEAD", "/api/plugins/sdk/theme.css"),
        ("GET", "/api/plugins/sdk/ui.css?v=1"),
        ("GET", "/api/plugins/sdk/host-bridge.js"),
    ] {
        assert!(is_public_sdk_or_health_route(m, p));
    }
    for (m, p) in [
        ("POST", "/api/health"),
        ("GET", "/api/plugins/sdk/../config"),
        ("GET", "/api/plugins/sdk/%2e%2e/health"),
    ] {
        assert!(!is_public_sdk_or_health_route(m, p));
    }
    for (p, expected) in [
        (
            "/api/plugins/com.shinsekai.werewolf/frontend/board/",
            Some("com.shinsekai.werewolf"),
        ),
        (
            "/api/plugins/local%2emy_plugin/frontend/app.js?v=2",
            Some("local.my_plugin"),
        ),
        ("/api/plugins/sdk/host-bridge.js", None),
        ("/api/plugins/com.shinsekai.werewolf/ui", None),
        (
            "/api/plugins/com.shinsekai.werewolf/frontend/%2e%2e/ui",
            None,
        ),
    ] {
        assert_eq!(extract_plugin_frontend_owner(p).as_deref(), expected);
    }
}

fn make_head(first_line: impl Into<String>, headers: &[(&str, &str)]) -> ParsedHttpHead {
    ParsedHttpHead {
        first_line: first_line.into(),
        headers: headers
            .iter()
            .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
            .collect(),
    }
}

#[test]
fn rewrite_pc_inbound_http_enforces_plugin_and_public_scopes() {
    let plugin_tok = make_test_shp1_token("com.shinsekai.werewolf", "sig_valid_0123456789");
    let cookie_val = format!("shinsekai_bridge_token=evil; shinsekai_plugin_token={plugin_tok}");

    let plugin_head = make_head(
        format!("GET /api/plugins/com.shinsekai.werewolf/frontend/board/?shinsekai_bridge_token={plugin_tok}&token=bad&lang=zh_CN HTTP/1.1"),
        &[
            (P2P_AUTH_SCOPE_HEADER, P2P_SCOPE_PLUGIN),
            ("X-Shinsekai-Bridge-Token", &plugin_tok),
            ("Cookie", &cookie_val),
        ],
    );
    let PcInboundHttpResult::Forward { head_bytes, .. } =
        rewrite_pc_inbound_http(&plugin_head, 8787, "pc_master_secret")
    else {
        panic!("expected plugin Forward");
    };
    let out = String::from_utf8(head_bytes).unwrap();
    assert!(!out.contains("pc_master_secret") && !out.contains("token=bad"));
    assert!(out.contains(&format!("X-Shinsekai-Bridge-Token: {plugin_tok}")));
    assert!(out.contains(&format!("shinsekai_bridge_token={plugin_tok}")));
    assert!(out.contains(&format!("Cookie: shinsekai_plugin_token={plugin_tok}")));

    let remote_from_plugin = make_head(
        "GET /api/remote/status HTTP/1.1",
        &[
            (P2P_AUTH_SCOPE_HEADER, P2P_SCOPE_PLUGIN),
            ("X-Shinsekai-Bridge-Token", &plugin_tok),
        ],
    );
    assert!(matches!(
        rewrite_pc_inbound_http(&remote_from_plugin, 8787, "pc_master_secret"),
        PcInboundHttpResult::BlockedRemoteRoute
    ));

    let bad_plugin = make_head(
        "GET /api/plugins/demo/frontend/ HTTP/1.1",
        &[
            (P2P_AUTH_SCOPE_HEADER, P2P_SCOPE_PLUGIN),
            ("X-Shinsekai-Bridge-Token", "not_a_shp1_token"),
        ],
    );
    assert!(matches!(
        rewrite_pc_inbound_http(&bad_plugin, 8787, "pc_master_secret"),
        PcInboundHttpResult::BadRequest(_)
    ));

    let sdk_head = make_head(
        "GET /api/plugins/sdk/host-bridge.js HTTP/1.1",
        &[
            (P2P_AUTH_SCOPE_HEADER, P2P_SCOPE_PUBLIC),
            ("Cookie", "shinsekai_bridge_token=x"),
        ],
    );
    let PcInboundHttpResult::Forward { head_bytes, .. } =
        rewrite_pc_inbound_http(&sdk_head, 8787, "pc_master_secret")
    else {
        panic!("expected public Forward");
    };
    let sdk_out = String::from_utf8(head_bytes).unwrap();
    assert!(!sdk_out.contains("X-Shinsekai-Bridge-Token") && !sdk_out.contains("Cookie:"));

    let bad_public = make_head(
        "GET /api/config HTTP/1.1",
        &[(P2P_AUTH_SCOPE_HEADER, P2P_SCOPE_PUBLIC)],
    );
    assert!(matches!(
        rewrite_pc_inbound_http(&bad_public, 8787, "pc_master_secret"),
        PcInboundHttpResult::BadRequest(_)
    ));

    let unknown_scope = make_head(
        "GET /api/health HTTP/1.1",
        &[(P2P_AUTH_SCOPE_HEADER, "admin")],
    );
    assert!(matches!(
        rewrite_pc_inbound_http(&unknown_scope, 8787, "pc_master_secret"),
        PcInboundHttpResult::BadRequest(_)
    ));
}

fn build_mock_plugin_reply(
    path: &str,
    hdr_tok: Option<&str>,
    master: &str,
    ptok: &str,
    http_port: u16,
) -> (&'static str, &'static str, String, String) {
    let err = |status, msg: &str| {
        (
            status,
            "application/json",
            String::new(),
            format!(r#"{{"error":"{msg}"}}"#),
        )
    };
    let ok_json = |body: String| ("200 OK", "application/json", String::new(), body);
    match path {
        "/api/plugins/com.shinsekai.werewolf/ui" if hdr_tok == Some(master) => ok_json(format!(
            r#"{{"pages":[{{"id":"trial","frontendUrl":"/api/plugins/com.shinsekai.werewolf/frontend/board/?shinsekai_bridge_token={ptok}"}}]}}"#
        )),
        "/api/plugins/com.shinsekai.werewolf/frontend/board/" if hdr_tok == Some(ptok) => (
            "200 OK",
            "text/html; charset=utf-8",
            format!(
                "Set-Cookie: shinsekai_plugin_token={ptok}; Path=/api/plugins/com.shinsekai.werewolf/; HttpOnly; SameSite=Strict\r\n"
            ),
            "<html><body>ok</body></html>".to_string(),
        ),
        "/api/plugins/sdk/host-bridge.js"
        | "/api/plugins/sdk/theme.css"
        | "/api/plugins/sdk/ui.css" => {
            if hdr_tok.is_none() {
                ("200 OK", "application/javascript", String::new(), "/* sdk */".to_string())
            } else {
                err("500 Internal Server Error", "unexpected auth token on SDK asset")
            }
        }
        "/api/plugins/com.shinsekai.werewolf/frontend/board/styles/courtroom.css"
        | "/api/plugins/com.shinsekai.werewolf/frontend/board/img/bg.png"
            if hdr_tok == Some(ptok) =>
        {
            ("200 OK", "text/css", String::new(), "body{}".to_string())
        }
        "/api/plugins/com.shinsekai.werewolf/ui/settings/actions/start"
            if hdr_tok == Some(ptok) =>
        {
            ok_json(format!(
                r#"{{"probe":"{P2P_TOKEN_SENTINEL}","url":"http://127.0.0.1:{http_port}/x"}}"#
            ))
        }
        "/api/config" if hdr_tok == Some(master) => ok_json(r#"{"ok":true}"#.to_string()),
        "/api/plugins/com.shinsekai.werewolf/ui" | "/api/config" => {
            err("403 Forbidden", "master token required")
        }
        p if p.starts_with("/api/plugins/com.shinsekai.werewolf/") => {
            err("403 Forbidden", "expected plugin token")
        }
        _ => err("404 Not Found", "not found"),
    }
}

async fn get_status(
    cli: &reqwest::Client,
    url: String,
    hdr: Option<(&str, &str)>,
) -> reqwest::StatusCode {
    let mut builder = cli.get(url);
    if let Some((k, v)) = hdr {
        builder = builder.header(k, v);
    }
    builder.send().await.unwrap().status()
}

#[tokio::test]
async fn e2e_plugin_iframe_proxy_and_least_privilege_isolation() {
    let pc_dir = make_temp_dir("plugin-e2e-pc");
    let mob_dir = make_temp_dir("plugin-e2e-mob");
    let pc_master = "pc_secret_master_token_xyz";
    let plugin_tok = make_test_shp1_token("com.shinsekai.werewolf", "sig_werewolf_live_12345678");

    let http_listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let http_port = http_listener.local_addr().unwrap().port();
    let recorded: Arc<Mutex<Vec<(String, Option<String>)>>> = Arc::new(Mutex::new(Vec::new()));

    let pc_master_clone = pc_master.to_string();
    let plugin_tok_clone = plugin_tok.clone();
    let recorded_clone = Arc::clone(&recorded);
    let http_task = tokio::spawn(async move {
        loop {
            let Ok((mut sock, _)) = http_listener.accept().await else {
                break;
            };
            let (master, ptok, log) = (
                pc_master_clone.clone(),
                plugin_tok_clone.clone(),
                Arc::clone(&recorded_clone),
            );
            tokio::spawn(async move {
                let Ok(Some((head, leftover))) = read_http_head(&mut sock).await else {
                    return;
                };
                if head.content_length().is_some() || head.is_chunked() {
                    let _ = read_http_body(&mut sock, &head, leftover, 1024 * 1024).await;
                }
                let Some((method, target, _)) = extract_request_target(&head.first_line) else {
                    return;
                };
                let hdr_tok = head.header("x-shinsekai-bridge-token").map(str::to_string);
                log.lock()
                    .unwrap()
                    .push((format!("{method} {target}"), hdr_tok.clone()));
                let path = target.split('?').next().unwrap_or("");
                let (status, ctype, extra_hdr, body) =
                    build_mock_plugin_reply(path, hdr_tok.as_deref(), &master, &ptok, http_port);
                let resp = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\n{extra_hdr}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = sock.write_all(resp.as_bytes()).await;
            });
        }
    });

    let host = P2pHost::start(HostConfig {
        data_dir: pc_dir.clone(),
        bridge_port: http_port,
        ws_port: http_port + 1,
        bridge_token: pc_master.to_string(),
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
    let local_base = status.local_base_url.unwrap();
    let local_tok = status.local_token.unwrap();
    let local_port: u16 = local_base.rsplit(':').next().unwrap().parse().unwrap();
    let http_client = reqwest::Client::new();

    let plugin_ref = format!("{local_base}/api/plugins/com.shinsekai.werewolf/frontend/board/?shinsekai_bridge_token={plugin_tok}");
    let css_url = format!(
        "{local_base}/api/plugins/com.shinsekai.werewolf/frontend/board/styles/courtroom.css"
    );
    let forged = make_test_shp1_token("com.shinsekai.werewolf", "forged_signature_1234567890");

    // 1-2. Master /ui teaches shp1 token; iframe HTML succeeds & preserves Set-Cookie.
    assert_eq!(
        get_status(
            &http_client,
            format!("{local_base}/api/plugins/com.shinsekai.werewolf/ui"),
            Some(("X-Shinsekai-Bridge-Token", &local_tok))
        )
        .await,
        reqwest::StatusCode::OK
    );
    let html_res = http_client
        .get(format!("{plugin_ref}&lang=zh_CN"))
        .send()
        .await
        .unwrap();
    assert_eq!(html_res.status(), reqwest::StatusCode::OK);
    let set_cookie = html_res
        .headers()
        .get("set-cookie")
        .unwrap()
        .to_str()
        .unwrap();
    assert!(set_cookie.contains(&format!("shinsekai_plugin_token={plugin_tok}")));

    // 3-5. Public SDK assets + subresources via Referer & CSS chained Referer succeed.
    for sdk_path in [
        "/api/plugins/sdk/host-bridge.js",
        "/api/plugins/sdk/theme.css",
        "/api/plugins/sdk/ui.css",
    ] {
        assert_eq!(
            get_status(&http_client, format!("{local_base}{sdk_path}"), None).await,
            reqwest::StatusCode::OK
        );
    }
    assert_eq!(
        get_status(
            &http_client,
            css_url.clone(),
            Some(("Referer", &plugin_ref))
        )
        .await,
        reqwest::StatusCode::OK
    );
    assert_eq!(
        get_status(
            &http_client,
            format!("{local_base}/api/plugins/com.shinsekai.werewolf/frontend/board/img/bg.png"),
            Some(("Referer", &css_url))
        )
        .await,
        reqwest::StatusCode::OK
    );

    // 6. Plugin POST JSON rewrites URLs but NEVER expands P2P_TOKEN_SENTINEL to local_tok.
    let act_res = http_client
        .post(format!(
            "{local_base}/api/plugins/com.shinsekai.werewolf/ui/settings/actions/start"
        ))
        .header("X-Shinsekai-Bridge-Token", &plugin_tok)
        .json(&serde_json::json!({"values": {}}))
        .send()
        .await
        .unwrap();
    assert_eq!(act_res.status(), reqwest::StatusCode::OK);
    let act_body = act_res.text().await.unwrap();
    assert!(!act_body.contains(&local_tok) && act_body.contains(P2P_TOKEN_SENTINEL));
    assert!(act_body.contains(&format!("http://127.0.0.1:{local_port}/x")));

    // 7-9, 11. Least-privilege, /api/remote/* block, forged token, and Referer spoof rejection.
    assert_eq!(
        get_status(
            &http_client,
            format!("{local_base}/api/config"),
            Some(("X-Shinsekai-Bridge-Token", &plugin_tok))
        )
        .await,
        reqwest::StatusCode::FORBIDDEN
    );
    assert_eq!(
        get_status(
            &http_client,
            format!("{local_base}/api/remote/status"),
            Some(("X-Shinsekai-Bridge-Token", &plugin_tok))
        )
        .await,
        reqwest::StatusCode::FORBIDDEN
    );
    assert_eq!(
        get_status(
            &http_client,
            format!("{local_base}/api/plugins/com.shinsekai.werewolf/frontend/board/?shinsekai_bridge_token={forged}"),
            None
        )
        .await,
        reqwest::StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        get_status(
            &http_client,
            format!("{local_base}/api/characters"),
            Some(("Referer", &css_url))
        )
        .await,
        reqwest::StatusCode::UNAUTHORIZED
    );

    // 10. Plugin token cannot upgrade WebSocket stream -> 401 unauthorized.
    let mut ws_sock = TcpStream::connect(("127.0.0.1", local_port)).await.unwrap();
    let ws_req = format!("GET /ws?shinsekai_bridge_token={plugin_tok} HTTP/1.1\r\nHost: 127.0.0.1:{local_port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n");
    ws_sock.write_all(ws_req.as_bytes()).await.unwrap();
    let (ws_head, _) = read_http_head(&mut ws_sock).await.unwrap().unwrap();
    assert!(ws_head.first_line.starts_with("HTTP/1.1 401"));
    drop(ws_sock);

    // Confirm PC mock bridge never saw pc_master on any plugin/SDK call.
    let calls = recorded.lock().unwrap().clone();
    assert!(calls.iter().any(|(req, tok)| {
        req.starts_with("GET /api/plugins/com.shinsekai.werewolf/frontend/board/")
            && tok.as_deref() == Some(plugin_tok.as_str())
    }));

    client.disconnect().await;
    host.shutdown().await;
    http_task.abort();
    let _ = std::fs::remove_dir_all(pc_dir);
    let _ = std::fs::remove_dir_all(mob_dir);
}
