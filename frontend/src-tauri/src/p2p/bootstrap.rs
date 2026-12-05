//! L1 Bootstrap manifest resolution, ETag/24h cache, BYO custom relay, and fallback relay.

use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::Path,
    str::FromStr,
    time::Duration,
};

use iroh::{RelayConfig, RelayMap, RelayUrl};
use iroh_relay::RelayQuicConfig;
use reqwest::header::{ETAG, IF_NONE_MATCH};
use serde::{Deserialize, Serialize};
use url::Url;

use super::{
    pairing::now_unix_secs,
    protocol::{ERR_PROTOCOL_MISMATCH, ERR_RELAY_UNREACHABLE},
    DEFAULT_RELAY_QUIC_PORT, DEFAULT_RELAY_URL, PROTOCOL_VERSION,
};

const BOOTSTRAP_CACHE_FILE: &str = "p2p_bootstrap_cache.json";
const BOOTSTRAP_TIMEOUT_SECS: u64 = 3;
const DEFAULT_CACHE_TTL_SECS: u64 = 86_400;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RelayOverride {
    #[serde(default)]
    pub custom_relay_enabled: bool,
    #[serde(default)]
    pub custom_relay_url: String,
    #[serde(default)]
    pub custom_relay_quic_port: Option<u16>,
    #[serde(default)]
    pub bootstrap_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RelayEndpointEntry {
    pub url: String,
    #[serde(default)]
    pub quic_port: Option<u16>,
    #[serde(default)]
    pub region: Option<String>,
    #[serde(default)]
    pub auth_mode: Option<String>,
    #[serde(default)]
    pub token_endpoint: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapManifest {
    pub version: u32,
    #[serde(default = "default_min_protocol_version")]
    pub min_protocol_version: u32,
    #[serde(default)]
    pub relays: Vec<RelayEndpointEntry>,
    #[serde(default)]
    pub ttl_seconds: Option<u64>,
}

fn default_min_protocol_version() -> u32 {
    PROTOCOL_VERSION
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BootstrapCacheRecord {
    bootstrap_url: String,
    etag: Option<String>,
    fetched_at_unix: u64,
    manifest: BootstrapManifest,
}

#[derive(Debug, Clone)]
pub struct ResolvedRelays {
    pub primary_url: String,
    pub primary_quic_port: Option<u16>,
    pub relay_map: RelayMap,
    pub source: &'static str,
}

#[derive(Debug, Clone)]
pub struct ResolveRelayError {
    pub error_code: &'static str,
    pub message: String,
}

impl std::fmt::Display for ResolveRelayError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "[{}] {}", self.error_code, self.message)
    }
}

/// Validates and normalizes a relay URL (`http://` or `https://`), guaranteeing a trailing `/`.
pub fn normalize_relay_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("relay URL cannot be empty".to_string());
    }
    let mut parsed =
        Url::parse(trimmed).map_err(|err| format!("invalid relay URL '{trimmed}': {err}"))?;
    match parsed.scheme() {
        "http" | "https" => {}
        other => {
            return Err(format!(
                "unsupported relay URL scheme '{other}' (expected http or https)"
            ));
        }
    }
    if parsed.host_str().is_none() {
        return Err(format!("relay URL '{trimmed}' missing host"));
    }
    if !parsed.path().ends_with('/') {
        let next = format!("{}/", parsed.path());
        parsed.set_path(&next);
    }
    Ok(parsed.to_string())
}

pub async fn resolve_relay_config(
    cache_dir: &Path,
    override_cfg: &RelayOverride,
    uri_relay_hint: Option<&str>,
) -> Result<ResolvedRelays, ResolveRelayError> {
    resolve_relay_config_with_quic_port(cache_dir, override_cfg, uri_relay_hint, None).await
}

pub async fn resolve_relay_config_with_quic_port(
    cache_dir: &Path,
    override_cfg: &RelayOverride,
    uri_relay_hint: Option<&str>,
    uri_relay_quic_port: Option<u16>,
) -> Result<ResolvedRelays, ResolveRelayError> {
    if override_cfg.custom_relay_enabled {
        let trimmed = override_cfg.custom_relay_url.trim();
        if !trimmed.is_empty() {
            let normalized = normalize_relay_url(trimmed).map_err(|msg| ResolveRelayError {
                error_code: ERR_RELAY_UNREACHABLE,
                message: msg,
            })?;
            let entry = RelayEndpointEntry {
                url: normalized.clone(),
                quic_port: override_cfg
                    .custom_relay_quic_port
                    .or(Some(DEFAULT_RELAY_QUIC_PORT)),
                region: None,
                auth_mode: None,
                token_endpoint: None,
            };
            let map = build_relay_map(std::slice::from_ref(&entry), None).await?;
            return Ok(ResolvedRelays {
                primary_url: normalized,
                primary_quic_port: entry.quic_port,
                relay_map: map,
                source: "custom",
            });
        }
    }

    let bootstrap_url = override_cfg.bootstrap_url.trim();
    if !bootstrap_url.is_empty() {
        if let Some(resolved) = resolve_from_bootstrap(cache_dir, bootstrap_url).await? {
            return Ok(resolved);
        }
    }

    let fallback_url = uri_relay_hint
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(normalize_relay_url)
        .transpose()
        .map_err(|msg| ResolveRelayError {
            error_code: ERR_RELAY_UNREACHABLE,
            message: msg,
        })?
        .unwrap_or_else(|| DEFAULT_RELAY_URL.to_string());

    let entry = RelayEndpointEntry {
        url: fallback_url.clone(),
        quic_port: uri_relay_quic_port.or(Some(DEFAULT_RELAY_QUIC_PORT)),
        region: None,
        auth_mode: None,
        token_endpoint: None,
    };
    let map = build_relay_map(std::slice::from_ref(&entry), None).await?;
    Ok(ResolvedRelays {
        primary_url: fallback_url,
        primary_quic_port: entry.quic_port,
        relay_map: map,
        source: if uri_relay_hint.is_some() {
            "pairing_uri"
        } else {
            "fallback"
        },
    })
}

async fn resolve_from_bootstrap(
    cache_dir: &Path,
    bootstrap_url: &str,
) -> Result<Option<ResolvedRelays>, ResolveRelayError> {
    let cache_path = cache_dir.join(BOOTSTRAP_CACHE_FILE);
    let existing = read_cache(&cache_path).filter(|c| c.bootstrap_url == bootstrap_url);
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(BOOTSTRAP_TIMEOUT_SECS))
        .build()
        .map_err(|err| ResolveRelayError {
            error_code: ERR_RELAY_UNREACHABLE,
            message: format!("failed to build HTTP client for bootstrap: {err}"),
        })?;

    let mut req = client.get(bootstrap_url);
    if let Some(cached) = &existing {
        if let Some(etag) = &cached.etag {
            req = req.header(IF_NONE_MATCH, etag.as_str());
        }
    }

    let now = now_unix_secs();
    let fetched: Option<BootstrapCacheRecord> = match req.send().await {
        Ok(resp) if resp.status() == reqwest::StatusCode::NOT_MODIFIED => existing.map(|mut c| {
            c.fetched_at_unix = now;
            let _ = write_cache(&cache_path, &c);
            c
        }),
        Ok(resp) if resp.status().is_success() => {
            let etag = resp
                .headers()
                .get(ETAG)
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string());
            match resp.json::<BootstrapManifest>().await {
                Ok(manifest) => {
                    check_protocol_version(&manifest)?;
                    let rec = BootstrapCacheRecord {
                        bootstrap_url: bootstrap_url.to_string(),
                        etag,
                        fetched_at_unix: now,
                        manifest,
                    };
                    let _ = write_cache(&cache_path, &rec);
                    Some(rec)
                }
                Err(_) => use_valid_cached(existing, now)?,
            }
        }
        _ => use_valid_cached(existing, now)?,
    };

    let Some(record) = fetched else {
        return Ok(None);
    };
    check_protocol_version(&record.manifest)?;
    if record.manifest.relays.is_empty() {
        return Ok(None);
    }

    let mut normalized_entries = Vec::with_capacity(record.manifest.relays.len());
    for mut item in record.manifest.relays {
        if let Ok(url) = normalize_relay_url(&item.url) {
            item.url = url;
            normalized_entries.push(item);
        }
    }
    if normalized_entries.is_empty() {
        return Ok(None);
    }
    let primary_url = normalized_entries[0].url.clone();
    let primary_quic_port = normalized_entries[0]
        .quic_port
        .or(Some(DEFAULT_RELAY_QUIC_PORT));
    let relay_map = build_relay_map(&normalized_entries, Some(&client)).await?;
    Ok(Some(ResolvedRelays {
        primary_url,
        primary_quic_port,
        relay_map,
        source: "bootstrap",
    }))
}

fn check_protocol_version(manifest: &BootstrapManifest) -> Result<(), ResolveRelayError> {
    if manifest.min_protocol_version > PROTOCOL_VERSION {
        return Err(ResolveRelayError {
            error_code: ERR_PROTOCOL_MISMATCH,
            message: format!(
                "bootstrap requires protocol version {}, current client supports {}",
                manifest.min_protocol_version, PROTOCOL_VERSION
            ),
        });
    }
    Ok(())
}

fn use_valid_cached(
    existing: Option<BootstrapCacheRecord>,
    now: u64,
) -> Result<Option<BootstrapCacheRecord>, ResolveRelayError> {
    let Some(cached) = existing else {
        return Ok(None);
    };
    check_protocol_version(&cached.manifest)?;
    let ttl = cached
        .manifest
        .ttl_seconds
        .unwrap_or(DEFAULT_CACHE_TTL_SECS);
    if now.saturating_sub(cached.fetched_at_unix) <= ttl {
        Ok(Some(cached))
    } else {
        Ok(None)
    }
}

pub async fn build_relay_map(
    relays: &[RelayEndpointEntry],
    http_client: Option<&reqwest::Client>,
) -> Result<RelayMap, ResolveRelayError> {
    let mut configs = Vec::with_capacity(relays.len());
    for entry in relays {
        let normalized = normalize_relay_url(&entry.url).map_err(|msg| ResolveRelayError {
            error_code: ERR_RELAY_UNREACHABLE,
            message: msg,
        })?;
        let relay_url = RelayUrl::from_str(&normalized).map_err(|err| ResolveRelayError {
            error_code: ERR_RELAY_UNREACHABLE,
            message: format!("invalid relay URL '{normalized}': {err}"),
        })?;
        let quic = entry.quic_port.filter(|&p| p > 0).map(RelayQuicConfig::new);
        let mut cfg = RelayConfig::new(relay_url, quic);
        if entry.auth_mode.as_deref() == Some("token") {
            if let (Some(token_ep), Some(client)) = (entry.token_endpoint.as_deref(), http_client) {
                if let Some(ticket) = fetch_relay_auth_ticket(client, token_ep).await {
                    cfg = cfg.with_auth_token(ticket);
                }
            }
        }
        configs.push(cfg);
    }
    Ok(RelayMap::from_iter(configs))
}

#[derive(Deserialize)]
struct TicketResponse {
    token: Option<String>,
}

async fn fetch_relay_auth_ticket(client: &reqwest::Client, endpoint: &str) -> Option<String> {
    let resp = client.post(endpoint).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body = resp.json::<TicketResponse>().await.ok()?;
    body.token
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn read_cache(path: &Path) -> Option<BootstrapCacheRecord> {
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn write_cache(path: &Path, record: &BootstrapCacheRecord) -> Result<(), String> {
    let Some(parent) = path.parent() else {
        return Err("bootstrap cache path missing parent".to_string());
    };
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let json = serde_json::to_vec_pretty(record).map_err(|e| e.to_string())?;
    let tmp = parent.join(format!("{BOOTSTRAP_CACHE_FILE}.tmp.{}", std::process::id()));
    let mut file = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&tmp)
        .map_err(|e| e.to_string())?;
    file.write_all(&json).map_err(|e| e.to_string())?;
    file.sync_all().map_err(|e| e.to_string())?;
    drop(file);
    crate::atomic_file::commit(&tmp, path).map_err(|e| e.to_string())
}
