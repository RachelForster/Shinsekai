//! HTTP/1.1 & WebSocket upgrade rewriting for bridge token isolation and local proxy mapping.

use std::collections::HashSet;

use url::{form_urlencoded, Url};

use super::{
    http_codec::{extract_request_target, ParsedHttpHead},
    local_proxy_auth::{
        constant_time_str_eq, extract_cookie_value, extract_query_token,
        is_public_sdk_or_health_route, is_well_formed_plugin_token, percent_decode_utf8,
        P2P_AUTH_SCOPE_HEADER, P2P_SCOPE_PLUGIN, P2P_SCOPE_PUBLIC, PLUGIN_AUTH_COOKIE,
        PLUGIN_TOKEN_PREFIX,
    },
    P2P_TOKEN_SENTINEL,
};

pub enum PcInboundHttpResult {
    Forward {
        head_bytes: Vec<u8>,
        is_head_method: bool,
    },
    BlockedRemoteRoute,
    BadRequest(String),
}

/// Checks if a normalized URL path points to `/api/remote` or `/api/remote/*`.
pub fn is_blocked_remote_route(target: &str) -> bool {
    let trimmed = target.trim();
    let raw_path = if let Ok(parsed) = Url::parse(trimmed) {
        parsed.path().to_string()
    } else if trimmed.starts_with("//") {
        let synthetic = format!("http:{trimmed}");
        Url::parse(&synthetic)
            .map(|parsed| parsed.path().to_string())
            .unwrap_or_else(|_| trimmed.split(['?', '#']).next().unwrap_or("").to_string())
    } else {
        trimmed.split(['?', '#']).next().unwrap_or("").to_string()
    };
    let decoded = percent_decode_utf8(&raw_path);
    let mut stack: Vec<String> = Vec::new();
    for seg in decoded.split(['/', '\\']) {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            let _ = stack.pop();
            continue;
        }
        stack.push(seg.to_ascii_lowercase());
    }
    stack.len() >= 2 && stack[0] == "api" && stack[1] == "remote"
}

pub fn validate_origin_form_target(target: &str) -> Result<(), String> {
    if target.is_empty()
        || !target.starts_with('/')
        || target.starts_with("//")
        || target.starts_with("/\\")
        || target.chars().any(char::is_control)
    {
        return Err("invalid HTTP request target".to_string());
    }
    Ok(())
}

pub fn strip_token_from_target(target: &str) -> String {
    let Some((path, query)) = target.split_once('?') else {
        return target.to_string();
    };
    let filtered: Vec<(String, String)> = form_urlencoded::parse(query.as_bytes())
        .filter(|(k, _)| {
            !k.eq_ignore_ascii_case("shinsekai_bridge_token") && !k.eq_ignore_ascii_case("token")
        })
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    if filtered.is_empty() {
        return path.to_string();
    }
    let mut ser = form_urlencoded::Serializer::new(String::new());
    for (k, v) in filtered {
        ser.append_pair(&k, &v);
    }
    format!("{path}?{}", ser.finish())
}

pub fn retain_only_plugin_query_token(target: &str, expected_plugin_token: &str) -> String {
    let Some((path, query)) = target.split_once('?') else {
        return target.to_string();
    };
    let mut saw_matching_token = false;
    let mut kept: Vec<(String, String)> = Vec::new();
    for (k, v) in form_urlencoded::parse(query.as_bytes()) {
        if k.eq_ignore_ascii_case("shinsekai_bridge_token") || k.eq_ignore_ascii_case("token") {
            if constant_time_str_eq(v.trim(), expected_plugin_token) {
                saw_matching_token = true;
            }
            continue;
        }
        kept.push((k.into_owned(), v.into_owned()));
    }
    if kept.is_empty() && !saw_matching_token {
        return path.to_string();
    }
    let mut ser = form_urlencoded::Serializer::new(String::new());
    for (k, v) in kept {
        ser.append_pair(&k, &v);
    }
    if saw_matching_token {
        ser.append_pair("shinsekai_bridge_token", expected_plugin_token);
    }
    format!("{path}?{}", ser.finish())
}

pub fn append_query_token(target: &str, token: &str) -> String {
    let cleaned = strip_token_from_target(target);
    let mut ser = form_urlencoded::Serializer::new(String::new());
    ser.append_pair("shinsekai_bridge_token", token);
    let token_qs = ser.finish();
    if cleaned.contains('?') {
        format!("{cleaned}&{token_qs}")
    } else {
        format!("{cleaned}?{token_qs}")
    }
}

pub fn filter_cookie_header(value: &str) -> Option<String> {
    let kept: Vec<&str> = value
        .split(';')
        .map(str::trim)
        .filter(|part| {
            let name = part.split('=').next().unwrap_or("").trim();
            !name.eq_ignore_ascii_case("shinsekai_bridge_token")
        })
        .collect();
    (!kept.is_empty()).then(|| kept.join("; "))
}

pub fn should_strip_set_cookie(value: &str) -> bool {
    value
        .to_ascii_lowercase()
        .contains("shinsekai_bridge_token")
}

enum ResolvedInboundAuth {
    Master {
        target: String,
    },
    Plugin {
        target: String,
        plugin_token: String,
    },
    Public {
        target: String,
    },
}

fn resolve_inbound_auth(
    head: &ParsedHttpHead,
    method: &str,
    target: &str,
) -> Result<ResolvedInboundAuth, String> {
    let scope = head.header(P2P_AUTH_SCOPE_HEADER).map(str::trim);
    let header_token = head
        .header("x-shinsekai-bridge-token")
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_string);
    let query_token = extract_query_token(target);
    let cookie_token = extract_cookie_value(head, PLUGIN_AUTH_COOKIE).map(str::to_string);

    let is_plugin_scope = match scope {
        Some(s) if s.eq_ignore_ascii_case(P2P_SCOPE_PUBLIC) => {
            if !is_public_sdk_or_health_route(method, target) {
                return Err("invalid public auth scope route".to_string());
            }
            return Ok(ResolvedInboundAuth::Public {
                target: strip_token_from_target(target),
            });
        }
        Some(s) if s.eq_ignore_ascii_case(P2P_SCOPE_PLUGIN) => true,
        Some(s) if s.eq_ignore_ascii_case("master") => false,
        Some(_) => return Err("unknown p2p auth scope".to_string()),
        None => {
            header_token
                .as_deref()
                .is_some_and(|t| t.starts_with(PLUGIN_TOKEN_PREFIX))
                || query_token
                    .as_deref()
                    .is_some_and(|t| t.starts_with(PLUGIN_TOKEN_PREFIX))
                || cookie_token
                    .as_deref()
                    .is_some_and(|t| t.starts_with(PLUGIN_TOKEN_PREFIX))
        }
    };

    if !is_plugin_scope {
        return Ok(ResolvedInboundAuth::Master {
            target: strip_token_from_target(target),
        });
    }

    let plugin_token = header_token
        .or(query_token)
        .or(cookie_token)
        .ok_or_else(|| "missing plugin auth token".to_string())?;
    if !is_well_formed_plugin_token(&plugin_token) {
        return Err("invalid plugin auth token".to_string());
    }
    let cleaned_target = retain_only_plugin_query_token(target, &plugin_token);
    Ok(ResolvedInboundAuth::Plugin {
        target: cleaned_target,
        plugin_token,
    })
}

/// Validates and rewrites an inbound HTTP request on the PC side before forwarding to `127.0.0.1:<bridge_port>`.
pub fn rewrite_pc_inbound_http(
    head: &ParsedHttpHead,
    pc_bridge_port: u16,
    pc_token: &str,
) -> PcInboundHttpResult {
    let Some((method, target, version)) = extract_request_target(&head.first_line) else {
        return PcInboundHttpResult::BadRequest("invalid HTTP request line".to_string());
    };
    if is_blocked_remote_route(target) {
        return PcInboundHttpResult::BlockedRemoteRoute;
    }
    if let Err(msg) = validate_origin_form_target(target) {
        return PcInboundHttpResult::BadRequest(msg);
    }

    let resolved = match resolve_inbound_auth(head, method, target) {
        Ok(val) => val,
        Err(msg) => return PcInboundHttpResult::BadRequest(msg),
    };
    let (rewritten_target, strip_all_cookies, outbound_token) = match resolved {
        ResolvedInboundAuth::Master { target } => (target, false, Some(pc_token.to_string())),
        ResolvedInboundAuth::Plugin {
            target,
            plugin_token,
        } => (target, false, Some(plugin_token)),
        ResolvedInboundAuth::Public { target } => (target, true, None),
    };

    let mut out = format!("{method} {rewritten_target} {version}\r\n");

    let strip_names: HashSet<&str> = [
        "host",
        "origin",
        "connection",
        "keep-alive",
        "proxy-connection",
        "accept-encoding",
        "x-shinsekai-bridge-token",
        "x-shinsekai-p2p-auth-scope",
        "authorization",
        "cookie",
    ]
    .into_iter()
    .collect();

    for (name, value) in &head.headers {
        let lower = name.to_ascii_lowercase();
        if lower == "cookie" {
            if !strip_all_cookies {
                if let Some(filtered) = filter_cookie_header(value) {
                    out.push_str(&format!("Cookie: {filtered}\r\n"));
                }
            }
            continue;
        }
        if strip_names.contains(lower.as_str()) {
            continue;
        }
        out.push_str(&format!("{name}: {value}\r\n"));
    }

    out.push_str(&format!("Host: 127.0.0.1:{pc_bridge_port}\r\n"));
    out.push_str(&format!("Origin: http://127.0.0.1:{pc_bridge_port}\r\n"));
    if let Some(tok) = outbound_token {
        out.push_str(&format!("X-Shinsekai-Bridge-Token: {tok}\r\n"));
    }
    out.push_str("Connection: close\r\n\r\n");

    PcInboundHttpResult::Forward {
        head_bytes: out.into_bytes(),
        is_head_method: method.eq_ignore_ascii_case("HEAD"),
    }
}

/// Rewrites a WebSocket upgrade HTTP request on the PC side before dialing `127.0.0.1:<ws_port>`.
pub fn rewrite_pc_inbound_ws_upgrade(
    head: &ParsedHttpHead,
    pc_bridge_port: u16,
    pc_ws_port: u16,
    pc_token: &str,
) -> Result<Vec<u8>, String> {
    let (method, target, version) = extract_request_target(&head.first_line)
        .ok_or_else(|| "invalid WebSocket request line".to_string())?;
    if !method.eq_ignore_ascii_case("GET") {
        return Err("WebSocket upgrade must use GET".to_string());
    }
    if is_blocked_remote_route(target) {
        return Err("blocked route".to_string());
    }
    validate_origin_form_target(target)?;

    let cleaned_target = match resolve_inbound_auth(head, method, target)? {
        ResolvedInboundAuth::Master { target } => target,
        ResolvedInboundAuth::Plugin { .. } | ResolvedInboundAuth::Public { .. } => {
            return Err("WebSocket upgrade requires master scope".to_string());
        }
    };

    let authed_target = append_query_token(&cleaned_target, pc_token);
    let mut out = format!("{method} {authed_target} {version}\r\n");
    for (name, value) in &head.headers {
        let lower = name.to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "host"
                | "origin"
                | "cookie"
                | "x-shinsekai-bridge-token"
                | "x-shinsekai-p2p-auth-scope"
                | "authorization"
                | "sec-websocket-extensions"
        ) {
            continue;
        }
        out.push_str(&format!("{name}: {value}\r\n"));
    }
    out.push_str(&format!("Host: 127.0.0.1:{pc_ws_port}\r\n"));
    out.push_str(&format!("Origin: http://127.0.0.1:{pc_bridge_port}\r\n"));
    out.push_str("\r\n");
    Ok(out.into_bytes())
}

pub fn replace_token_with_sentinel(text: &str, pc_token: &str) -> String {
    if pc_token.is_empty() {
        return text.to_string();
    }
    text.replace(pc_token, P2P_TOKEN_SENTINEL)
}

pub fn rewrite_mobile_payload_urls_only(
    text: &str,
    pc_bridge_port: u16,
    pc_ws_port: u16,
    local_port: u16,
) -> String {
    text.replace(
        &format!("http://127.0.0.1:{pc_bridge_port}"),
        &format!("http://127.0.0.1:{local_port}"),
    )
    .replace(
        &format!("http://localhost:{pc_bridge_port}"),
        &format!("http://127.0.0.1:{local_port}"),
    )
    .replace(
        &format!("ws://127.0.0.1:{pc_ws_port}"),
        &format!("ws://127.0.0.1:{local_port}"),
    )
    .replace(
        &format!("ws://localhost:{pc_ws_port}"),
        &format!("ws://127.0.0.1:{local_port}"),
    )
}

pub fn rewrite_mobile_payload_text(
    text: &str,
    pc_bridge_port: u16,
    pc_ws_port: u16,
    local_port: u16,
    local_token: &str,
) -> String {
    rewrite_mobile_payload_urls_only(text, pc_bridge_port, pc_ws_port, local_port)
        .replace(P2P_TOKEN_SENTINEL, local_token)
}

/// Builds a sanitized HTTP response header block, optionally overriding `Content-Length`
/// and adding CORS headers (used on Mobile loopback proxy).
pub fn serialize_sanitized_response_head(
    head: &ParsedHttpHead,
    override_content_length: Option<usize>,
    cors_origin: Option<&str>,
) -> Vec<u8> {
    let mut out = format!("{}\r\n", head.first_line);
    for (name, value) in &head.headers {
        let lower = name.to_ascii_lowercase();
        if lower == "set-cookie" && should_strip_set_cookie(value) {
            continue;
        }
        if matches!(lower.as_str(), "connection" | "keep-alive") {
            continue;
        }
        if override_content_length.is_some()
            && matches!(lower.as_str(), "content-length" | "transfer-encoding")
        {
            continue;
        }
        if cors_origin.is_some()
            && matches!(
                lower.as_str(),
                "access-control-allow-origin"
                    | "access-control-allow-credentials"
                    | "access-control-allow-headers"
                    | "access-control-allow-methods"
                    | "access-control-expose-headers"
            )
        {
            continue;
        }
        out.push_str(&format!("{name}: {value}\r\n"));
    }
    if let Some(len) = override_content_length {
        out.push_str(&format!("Content-Length: {len}\r\n"));
    }
    if let Some(origin) = cors_origin {
        let allow_origin = if origin.trim().is_empty() {
            "*"
        } else {
            origin.trim()
        };
        out.push_str(&format!("Access-Control-Allow-Origin: {allow_origin}\r\n"));
        if allow_origin != "*" {
            out.push_str("Access-Control-Allow-Credentials: true\r\n");
            out.push_str("Vary: Origin\r\n");
        }
        out.push_str(
            "Access-Control-Allow-Headers: Content-Type, Range, X-Task-Id, X-Shinsekai-Bridge-Token, Authorization\r\n",
        );
        out.push_str(
            "Access-Control-Expose-Headers: Accept-Ranges, Content-Length, Content-Range\r\n",
        );
        out.push_str("Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS\r\n");
    }
    out.push_str("Connection: close\r\n\r\n");
    out.into_bytes()
}

/// Preserves WebSocket upgrade headers on `101 Switching Protocols` while stripping `Set-Cookie`.
pub fn serialize_ws_handshake_response(head: &ParsedHttpHead) -> Vec<u8> {
    let mut out = format!("{}\r\n", head.first_line);
    for (name, value) in &head.headers {
        if name.eq_ignore_ascii_case("set-cookie") && should_strip_set_cookie(value) {
            continue;
        }
        out.push_str(&format!("{name}: {value}\r\n"));
    }
    out.push_str("\r\n");
    out.into_bytes()
}
