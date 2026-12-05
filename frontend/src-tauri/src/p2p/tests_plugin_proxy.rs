use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};

use super::{
    http_codec::ParsedHttpHead,
    http_rewrite::{rewrite_pc_inbound_http, PcInboundHttpResult},
    local_proxy_auth::{
        extract_plugin_frontend_owner, is_public_sdk_or_health_route, IssuedPluginTokenRegistry,
        P2P_AUTH_SCOPE_HEADER, P2P_SCOPE_PLUGIN, P2P_SCOPE_PUBLIC,
    },
};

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
