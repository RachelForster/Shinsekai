//! Authorization classification and scoped plugin token registry for the mobile loopback proxy.

use std::collections::{HashMap, VecDeque};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use url::{form_urlencoded, Url};

use super::{
    http_codec::ParsedHttpHead,
    http_rewrite::{filter_cookie_header, retain_only_plugin_query_token, strip_token_from_target},
};

pub const P2P_AUTH_SCOPE_HEADER: &str = "X-Shinsekai-P2P-Auth-Scope";
pub const P2P_SCOPE_PLUGIN: &str = "plugin";
pub const P2P_SCOPE_PUBLIC: &str = "public";
pub const PLUGIN_AUTH_COOKIE: &str = "shinsekai_plugin_token";
pub const PLUGIN_TOKEN_PREFIX: &str = "shp1.";

const MAX_ISSUED_PLUGIN_TOKENS: usize = 512;
const MIN_PLUGIN_SIG_LEN: usize = 16;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LocalAuthKind {
    Master,
    Plugin { token: String, plugin_id: String },
    Public,
}

#[derive(Debug, Default)]
pub struct IssuedPluginTokenRegistry {
    by_token: HashMap<String, String>,
    latest_by_plugin: HashMap<String, String>,
    insertion_order: VecDeque<String>,
}

impl IssuedPluginTokenRegistry {
    /// Scans proxied JSON text from master-authorized responses for issued `shp1.*` tokens.
    pub fn record_from_text(&mut self, text: &str) {
        let mut cursor = 0usize;
        while let Some(rel) = text[cursor..].find(PLUGIN_TOKEN_PREFIX) {
            let start = cursor + rel;
            let rest = &text[start..];
            let end = rest
                .find(|c: char| !is_b64url_char(c) && c != '.')
                .unwrap_or(rest.len());
            let candidate = &rest[..end];
            if let Some(plugin_id) = parse_plugin_token_owner(candidate) {
                self.insert(candidate.to_string(), plugin_id);
            }
            cursor = start + PLUGIN_TOKEN_PREFIX.len();
        }
    }

    pub fn insert(&mut self, token: String, plugin_id: String) {
        if self.by_token.contains_key(&token) {
            self.latest_by_plugin.insert(plugin_id, token);
            return;
        }
        if self.insertion_order.len() >= MAX_ISSUED_PLUGIN_TOKENS {
            if let Some(oldest) = self.insertion_order.pop_front() {
                if let Some(old_plugin) = self.by_token.remove(&oldest) {
                    if self.latest_by_plugin.get(&old_plugin) == Some(&oldest) {
                        self.latest_by_plugin.remove(&old_plugin);
                    }
                }
            }
        }
        self.insertion_order.push_back(token.clone());
        self.latest_by_plugin
            .insert(plugin_id.clone(), token.clone());
        self.by_token.insert(token, plugin_id);
    }

    pub fn lookup_plugin_id(&self, token: &str) -> Option<String> {
        let trimmed = token.trim();
        if !is_well_formed_plugin_token(trimmed) {
            return None;
        }
        self.by_token.get(trimmed).cloned()
    }

    pub fn latest_token_for_plugin(&self, plugin_id: &str) -> Option<String> {
        self.latest_by_plugin.get(plugin_id).cloned()
    }
}

pub fn constant_time_str_eq(a: &str, b: &str) -> bool {
    let (ab, bb) = (a.as_bytes(), b.as_bytes());
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn is_b64url_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '-' || c == '_'
}

fn parse_plugin_token_owner(token: &str) -> Option<String> {
    let raw = token.trim();
    if !raw.starts_with(PLUGIN_TOKEN_PREFIX) || raw.chars().any(char::is_control) {
        return None;
    }
    let mut parts = raw.split('.');
    let prefix = parts.next()?;
    let payload_b64 = parts.next()?;
    let sig_b64 = parts.next()?;
    if parts.next().is_some()
        || prefix != "shp1"
        || payload_b64.is_empty()
        || sig_b64.len() < MIN_PLUGIN_SIG_LEN
    {
        return None;
    }
    if !payload_b64.chars().all(is_b64url_char) || !sig_b64.chars().all(is_b64url_char) {
        return None;
    }
    let decoded_bytes = URL_SAFE_NO_PAD.decode(payload_b64.as_bytes()).ok()?;
    let plugin_id = std::str::from_utf8(&decoded_bytes).ok()?.trim();
    if plugin_id.is_empty() || plugin_id.chars().any(char::is_control) {
        return None;
    }
    Some(plugin_id.to_string())
}

pub fn is_well_formed_plugin_token(token: &str) -> bool {
    parse_plugin_token_owner(token).is_some()
}

pub fn percent_decode_utf8(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn has_dot_traversal_or_backslash(raw_path: &str) -> bool {
    if raw_path.contains('\\') || raw_path.contains('\0') {
        return true;
    }
    for seg in raw_path.split('/') {
        if seg == "." || seg == ".." {
            return true;
        }
        let decoded = percent_decode_utf8(seg);
        if decoded == "."
            || decoded == ".."
            || decoded.contains('\\')
            || decoded.contains('\0')
            || decoded.starts_with("../")
            || decoded.contains("/../")
            || decoded.ends_with("/..")
        {
            return true;
        }
    }
    false
}

pub fn is_public_sdk_or_health_route(method: &str, target: &str) -> bool {
    if !method.eq_ignore_ascii_case("GET") && !method.eq_ignore_ascii_case("HEAD") {
        return false;
    }
    let raw_path = target.split(['?', '#']).next().unwrap_or("").trim();
    if has_dot_traversal_or_backslash(raw_path) {
        return false;
    }
    let decoded = percent_decode_utf8(raw_path);
    matches!(
        decoded.as_str(),
        "/api/health"
            | "/api/plugins/sdk/theme.css"
            | "/api/plugins/sdk/ui.css"
            | "/api/plugins/sdk/host-bridge.js"
    )
}

pub fn extract_query_token_from_query(query: &str) -> Option<String> {
    let mut fallback_token: Option<String> = None;
    for (k, v) in form_urlencoded::parse(query.as_bytes()) {
        let trimmed = v.trim();
        if trimmed.is_empty() {
            continue;
        }
        if k.eq_ignore_ascii_case("shinsekai_bridge_token") {
            return Some(trimmed.to_string());
        }
        if k.eq_ignore_ascii_case("token") && fallback_token.is_none() {
            fallback_token = Some(trimmed.to_string());
        }
    }
    fallback_token
}

pub fn extract_query_token(target: &str) -> Option<String> {
    let no_frag = target.split('#').next().unwrap_or(target);
    let (_, query) = no_frag.split_once('?')?;
    extract_query_token_from_query(query)
}

pub fn extract_cookie_value<'a>(head: &'a ParsedHttpHead, cookie_name: &str) -> Option<&'a str> {
    for (name, value) in &head.headers {
        if !name.eq_ignore_ascii_case("cookie") {
            continue;
        }
        for part in value.split(';') {
            let Some((k, v)) = part.trim().split_once('=') else {
                continue;
            };
            if k.trim().eq_ignore_ascii_case(cookie_name) {
                let cleaned = v.trim().trim_matches('"');
                if !cleaned.is_empty() {
                    return Some(cleaned);
                }
            }
        }
    }
    None
}

pub fn extract_plugin_frontend_owner(target: &str) -> Option<String> {
    let raw_path = target.split(['?', '#']).next().unwrap_or("");
    if has_dot_traversal_or_backslash(raw_path) {
        return None;
    }
    let rest = raw_path.strip_prefix("/api/plugins/")?;
    let (raw_seg, after_seg) = rest.split_once('/')?;
    if raw_seg.is_empty() || (after_seg != "frontend" && !after_seg.starts_with("frontend/")) {
        return None;
    }
    let decoded = percent_decode_utf8(raw_seg);
    let owner = decoded.trim();
    if owner.is_empty() || owner == "." || owner == ".." || owner.chars().any(char::is_control) {
        return None;
    }
    Some(owner.to_string())
}

fn parse_same_local_referer(referer: &str, local_port: u16) -> Option<Url> {
    let url = Url::parse(referer.trim()).ok()?;
    if url.scheme() != "http" || url.port_or_known_default() != Some(local_port) {
        return None;
    }
    match url.host_str()? {
        "127.0.0.1" | "localhost" => Some(url),
        _ => None,
    }
}

fn classify_explicit_token(
    supplied: &str,
    local_token: &str,
    registry: &IssuedPluginTokenRegistry,
) -> Option<LocalAuthKind> {
    let trimmed = supplied.trim();
    if constant_time_str_eq(trimmed, local_token) {
        return Some(LocalAuthKind::Master);
    }
    registry
        .lookup_plugin_id(trimmed)
        .map(|plugin_id| LocalAuthKind::Plugin {
            token: trimmed.to_string(),
            plugin_id,
        })
}

pub fn classify_local_request(
    head: &ParsedHttpHead,
    method: &str,
    target: &str,
    local_port: u16,
    local_token: &str,
    registry: &IssuedPluginTokenRegistry,
) -> Option<LocalAuthKind> {
    if let Some(hdr) = head
        .header("x-shinsekai-bridge-token")
        .map(str::trim)
        .filter(|v| !v.is_empty())
    {
        return classify_explicit_token(hdr, local_token, registry);
    }

    if let Some(auth) = head.header("authorization") {
        if let Some(bearer) = auth.trim().strip_prefix("Bearer ") {
            let trimmed = bearer.trim();
            if !trimmed.is_empty() {
                return classify_explicit_token(trimmed, local_token, registry);
            }
        }
    }

    if let Some(q_tok) = extract_query_token(target) {
        return classify_explicit_token(&q_tok, local_token, registry);
    }

    if let Some(cookie_tok) = extract_cookie_value(head, PLUGIN_AUTH_COOKIE) {
        if let Some(plugin_id) = registry.lookup_plugin_id(cookie_tok) {
            return Some(LocalAuthKind::Plugin {
                token: cookie_tok.to_string(),
                plugin_id,
            });
        }
    }

    if is_public_sdk_or_health_route(method, target) {
        return Some(LocalAuthKind::Public);
    }

    if method.eq_ignore_ascii_case("GET") || method.eq_ignore_ascii_case("HEAD") {
        if let Some(ref_url) = head
            .header("referer")
            .and_then(|r| parse_same_local_referer(r, local_port))
        {
            if let Some(ref_tok) = ref_url.query().and_then(extract_query_token_from_query) {
                if let Some(plugin_id) = registry.lookup_plugin_id(&ref_tok) {
                    return Some(LocalAuthKind::Plugin {
                        token: ref_tok,
                        plugin_id,
                    });
                }
            }
            if let (Some(target_owner), Some(ref_owner)) = (
                extract_plugin_frontend_owner(target),
                extract_plugin_frontend_owner(ref_url.path()),
            ) {
                if target_owner == ref_owner {
                    if let Some(token) = registry.latest_token_for_plugin(&target_owner) {
                        return Some(LocalAuthKind::Plugin {
                            token,
                            plugin_id: target_owner,
                        });
                    }
                }
            }
        }
    }

    None
}

pub fn build_outbound_request_head(
    head: &ParsedHttpHead,
    method: &str,
    target: &str,
    version: &str,
    is_ws_upgrade: bool,
    auth: &LocalAuthKind,
) -> Vec<u8> {
    let cleaned_target = match auth {
        LocalAuthKind::Plugin { token, .. } => retain_only_plugin_query_token(target, token),
        LocalAuthKind::Master | LocalAuthKind::Public => strip_token_from_target(target),
    };
    let strip_all_cookies = matches!(auth, LocalAuthKind::Public);
    let mut out = format!("{method} {cleaned_target} {version}\r\n");
    for (name, value) in &head.headers {
        let lower = name.to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "x-shinsekai-bridge-token"
                | "x-shinsekai-p2p-auth-scope"
                | "authorization"
                | "accept-encoding"
        ) {
            continue;
        }
        if !is_ws_upgrade
            && matches!(
                lower.as_str(),
                "connection" | "keep-alive" | "proxy-connection"
            )
        {
            continue;
        }
        if is_ws_upgrade && lower == "sec-websocket-extensions" {
            continue;
        }
        if lower == "cookie" {
            if !strip_all_cookies {
                if let Some(filtered) = filter_cookie_header(value) {
                    out.push_str(&format!("Cookie: {filtered}\r\n"));
                }
            }
            continue;
        }
        out.push_str(&format!("{name}: {value}\r\n"));
    }
    match auth {
        LocalAuthKind::Master => {}
        LocalAuthKind::Plugin { token, .. } => {
            out.push_str(&format!("{P2P_AUTH_SCOPE_HEADER}: {P2P_SCOPE_PLUGIN}\r\n"));
            out.push_str(&format!("X-Shinsekai-Bridge-Token: {token}\r\n"));
        }
        LocalAuthKind::Public => {
            out.push_str(&format!("{P2P_AUTH_SCOPE_HEADER}: {P2P_SCOPE_PUBLIC}\r\n"));
        }
    }
    if !is_ws_upgrade {
        out.push_str("Connection: close\r\n");
    }
    out.push_str("\r\n");
    out.into_bytes()
}
